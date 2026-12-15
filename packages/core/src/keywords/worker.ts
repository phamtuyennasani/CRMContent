import { randomUUID } from 'node:crypto'
import { withTransaction, type Database, type Tx } from '@crm/db'
import type { AiContext } from '../ai/providers.ts'
import { UserError } from '../errors.ts'
import { keywordApiKey, readKeywordSettings } from '../settings/keywords.ts'
import type { KeywordRequest, KeywordResult, KeywordTopic } from './contracts.ts'
import { settleKeywordQuota } from './service.ts'
import { fetchKeywords } from './source.ts'
import { groupTopics } from './topics.ts'

type Context = AiContext & { sourceFetcher?: typeof fetch }
const leaseMs = 180_000

/** Không gọi lại AI sau khi mất tiến trình vì yêu cầu đầu có thể đã tính phí. */
export async function recoverKeywordAnalyses(db: Database, now = new Date()) {
  return withTransaction(db, async tx => {
    const rows = await tx.selectFrom('keyword_analyses').select(['id', 'result']).where('status', '=', 'running')
      .where('lease_expires_at', '<=', now).limit(50).forUpdate().skipLocked().execute()
    for (const row of rows) {
      const useful = Boolean((row.result as unknown as KeywordResult | null)?.candidates.length)
      await tx.updateTable('keyword_analyses').set({
        status: useful ? 'partial' : 'failed', stage: 'done', lease_token: null, lease_expires_at: null, completed_at: now,
        error_message: 'Worker đã gián đoạn. Hệ thống không tự gửi lại yêu cầu để tránh tính phí hai lần.',
      }).where('id', '=', row.id).execute()
      await settleKeywordQuota(tx, row.id, useful)
    }
    const cutoff = new Date(now.getTime() - leaseMs)
    await tx.updateTable('ai_calls').set({ status: 'abandoned', finished_at: now, cost_source: 'pending' })
      .where('stage', '=', 'keyword').where('status', '=', 'running').where('requested_at', '<', cutoff).execute()
    return rows.length
  })
}

async function claim(tx: Tx) {
  const now = new Date()
  const row = await tx.selectFrom('keyword_analyses').select(['id', 'input', 'result', 'customer_id', 'source_cost'])
    .where('status', '=', 'queued').where('available_at', '<=', now).orderBy('available_at').orderBy('id')
    .limit(1).forUpdate().skipLocked().executeTakeFirst()
  if (!row) return null
  const token = randomUUID()
  await tx.updateTable('keyword_analyses').set({ status: 'running', lease_token: token,
    lease_expires_at: new Date(now.getTime() + leaseMs) }).where('id', '=', row.id).execute()
  return { id: row.id, token, source: row.source_cost, customerId: row.customer_id,
    input: row.input as unknown as KeywordRequest, result: row.result as unknown as KeywordResult | null }
}

export async function runKeywordOnce(ctx: Context): Promise<boolean> {
  const { db } = ctx
  const job = await withTransaction(db, claim)
  if (!job) return false
  const { id, token, input, customerId } = job
  let result = job.result
  let topics: KeywordTopic[] = []
  let note: string | null = null
  let error: string | null = null
  const controller = new AbortController()
  const owned = (db: Database | Tx) => db.updateTable('keyword_analyses')
    .where('id', '=', id).where('lease_token', '=', token).where('status', '=', 'running')
  async function renew() {
    const row = await owned(db).set({ lease_expires_at: new Date(Date.now() + leaseMs) }).executeTakeFirst()
    if (!row.numUpdatedRows) controller.abort()
  }
  const timer = setInterval(() => { renew().catch(() => controller.abort()) }, 3000)
  timer.unref()
  try {
    const settings = await readKeywordSettings(db)
    if (!settings.values.enabled || (!result && settings.values.source !== job.source)) {
      throw new UserError('not_available', 'Tính năng đã tắt hoặc nguồn dữ liệu vừa thay đổi. Hãy kiểm tra Cài đặt.')
    }
    if (!result) {
      const apiKey = job.source === 'subscription' ? await keywordApiKey(db, ctx.encryptionKey) : undefined
      result = await fetchKeywords(db, input, { apiKey, signal: controller.signal, fetcher: ctx.sourceFetcher })
      const saved = await owned(db).set({
        result: JSON.stringify(result), stage: input.model && result.candidates.length ? 'ai' : 'done',
      }).executeTakeFirst()
      if (!saved.numUpdatedRows) return true
    }
    if (input.model && result.candidates.length) {
      const grouped = await groupTopics(ctx, { id, token, input, customerId, result }, controller.signal)
      if (grouped === 'busy') {
        // Chỉ xếp lại bước AI, không tốn thêm lượt lấy dữ liệu nguồn.
        await owned(db).set({ status: 'queued', available_at: new Date(Date.now() + 5000), lease_token: null, lease_expires_at: null }).execute()
        return true
      }
      topics = grouped
    }
  } catch (cause) {
    if (result?.candidates.length) note = cause instanceof UserError ? cause.message : 'Chưa thể phân nhóm bằng AI. Đã giữ lại gợi ý từ nguồn.'
    else error = cause instanceof UserError ? cause.message : 'Không kết nối được Keyword Tool. Vui lòng thử lại sau.'
  } finally { clearInterval(timer) }

  await withTransaction(db, async tx => {
    const updated = await owned(tx).set({
      status: error ? 'failed' : note || result?.warnings.length ? 'partial' : 'ready', stage: 'done',
      suggestions: JSON.stringify(topics), ai_note: note, error_message: error, completed_at: new Date(),
      lease_token: null, lease_expires_at: null,
    }).executeTakeFirst()
    if (updated.numUpdatedRows) await settleKeywordQuota(tx, id, Boolean(result?.candidates.length))
  })
  return true
}
