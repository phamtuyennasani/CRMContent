import { randomUUID } from 'node:crypto'
import { withTransaction, type Database, type Tx } from '@crm/db'
import { digest } from '../crypto.ts'
import { dateValue, vietnamDay } from '../customers/period.ts'
import { notFound, UserError } from '../errors.ts'
import { canUse, type CrmMode, type Role } from '../mode.ts'
import { keywordFees, keywordUsage, readKeywordSettings } from '../settings/keywords.ts'
import { keywordInput, type KeywordInput, type KeywordRequest, type KeywordResult, type KeywordTopic } from './contracts.ts'

type Actor = { mode: CrmMode, role: Role }

function checkAccess(actor: Actor) {
  if (!canUse(actor.mode, actor.role, 'keywords')) throw new UserError('not_allowed', 'Chỉ quản trị công ty được phân tích từ khóa.')
}

export async function createKeywordAnalysis(db: Database, actor: Actor, data: KeywordInput, now = new Date()) {
  checkAccess(actor)
  const parsed = keywordInput.safeParse(data)
  if (!parsed.success) throw new UserError('invalid_input', 'Chọn website, nhập chủ đề tối đa 80 ký tự và chọn ít nhất một dạng gợi ý. Kiểm tra lại các trường còn lại.')
  const { requestId, ...fields } = parsed.data
  const requestHash = digest(JSON.stringify(fields))
  return withTransaction(db, async tx => {
    // Các website của cùng khách khóa chung dòng khách hàng trước khi đếm và giữ lượt.
    const site = await tx.selectFrom('sites as s').innerJoin('customers as c', 'c.id', 's.customer_id')
      .select(['s.id', 'c.id as customerId']).where('s.id', '=', fields.siteId).forUpdate().executeTakeFirst()
    if (!site) throw notFound('website')
    const prior = await tx.selectFrom('keyword_requests').select(['analysis_id', 'request_hash'])
      .where('site_id', '=', site.id).where('client_request_id', '=', requestId).executeTakeFirst()
    if (prior) {
      if (prior.request_hash !== requestHash) throw new UserError('conflict', 'Mã yêu cầu đã được dùng cho nội dung khác.')
      return { id: prior.analysis_id, reused: true }
    }
    const remember = (id: string) => tx.insertInto('keyword_requests').values({
      site_id: site.id, client_request_id: requestId, request_hash: requestHash, analysis_id: id,
    }).execute()
    const { values, keySet } = await readKeywordSettings(tx)
    if (!values.enabled) throw new UserError('not_available', 'Phân tích từ khóa đang tắt trong Cài đặt.')
    if (values.source === 'subscription' && !keySet) throw new UserError('not_available', 'Chưa có API key Keyword Tool Pro.')
    const normalized = { ...fields, seed: fields.seed.toLocaleLowerCase(fields.locale) }
    const cacheKey = digest(JSON.stringify([site.customerId, normalized, values.source, fields.model ? values.maxAiCostVnd : null]))
    const after = new Date(now.getTime() - values.cacheDays * 86_400_000)
    const cached = await tx.selectFrom('keyword_analyses').select('id').where('cache_key', '=', cacheKey)
      .where(eb => eb.or([eb('status', 'in', ['queued', 'running']),
        eb.and([eb('status', '=', 'ready'), eb('completed_at', '>', after)])]))
      .orderBy('created_at', 'desc').executeTakeFirst()
    if (cached) {
      await remember(cached.id)
      return { id: cached.id, reused: true }
    }
    if (fields.model) {
      const model = await tx.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
        .select('m.code').where('m.code', '=', fields.model).where('m.enabled', '=', 1).where('p.enabled', '=', 1)
        .where('m.purpose', '=', 'text').executeTakeFirst()
      if (!model) throw new UserError('not_available', 'Chọn model viết bài đang bật để phân nhóm từ khóa.')
    }
    const usage = await keywordUsage(tx, now, site.customerId)
    if (usage.today >= values.dailyLimit || usage.month >= values.monthlyLimit) {
      throw new UserError('quota_exhausted', 'Khách hàng đã hết lượt phân tích từ khóa trong ' +
        (usage.month >= values.monthlyLimit ? 'tháng.' : 'ngày.'))
    }
    const id = randomUUID()
    const input: KeywordRequest = { ...parsed.data, maxAiCostVnd: values.maxAiCostVnd }
    await tx.insertInto('keyword_analyses').values({
      id, customer_id: site.customerId, site_id: site.id, client_request_id: requestId, seed: fields.seed,
      input: JSON.stringify(input), request_hash: requestHash, cache_key: cacheKey, source_cost: values.source,
      available_at: now, created_at: now,
    }).execute()
    await remember(id)
    await tx.insertInto('keyword_quota').values({ analysis_id: id, customer_id: site.customerId, quota_day: dateValue(vietnamDay(now)) }).execute()
    return { id, reused: false }
  })
}

export async function settleKeywordQuota(tx: Tx, id: string, useful: boolean) {
  await tx.updateTable('keyword_quota').set({ status: useful ? 'used' : 'released' })
    .where('analysis_id', '=', id).where('status', '=', 'reserved').execute()
}

export async function cancelKeywordAnalysis(db: Database, actor: Actor, id: string) {
  checkAccess(actor)
  await withTransaction(db, async tx => {
    const row = await tx.selectFrom('keyword_analyses').select(['status', 'result', 'ai_called'])
      .where('id', '=', id).forUpdate().executeTakeFirst()
    if (!row) throw notFound('lượt phân tích')
    if (row.status === 'canceled') return
    if (row.status !== 'queued' && row.status !== 'running') throw new UserError('conflict', 'Lượt phân tích đã kết thúc.')
    const useful = Boolean((row.result as unknown as KeywordResult | null)?.candidates.length)
    await tx.updateTable('keyword_analyses').set({
      status: 'canceled', stage: 'done', completed_at: new Date(), lease_token: null, lease_expires_at: null,
      ai_note: row.ai_called ? 'Yêu cầu AI đã gửi có thể phát sinh chi phí.' : null,
    }).where('id', '=', id).execute()
    await settleKeywordQuota(tx, id, useful)
  })
}

export async function getKeywordAnalysis(db: Database, actor: Actor, id: string) {
  checkAccess(actor)
  const row = await db.selectFrom('keyword_analyses as k').innerJoin('sites as s', 's.id', 'k.site_id')
    .select(['k.id', 'k.input', 'k.status', 'k.stage', 'k.result', 'k.suggestions', 'k.ai_called', 'k.ai_note', 'k.error_message',
      'k.source_cost', 'k.created_at', 'k.completed_at', 'k.customer_id', 's.domain'])
    .where('k.id', '=', id).executeTakeFirst()
  if (!row) return null
  return {
    ...row, input: row.input as unknown as KeywordRequest, result: row.result as unknown as KeywordResult | null,
    topics: (row.suggestions ?? []) as unknown as KeywordTopic[],
    fees: row.ai_called ? await keywordFees(db, { analysisId: id }) : null,
  }
}

export type KeywordAnalysis = NonNullable<Awaited<ReturnType<typeof getKeywordAnalysis>>>

/** Chỉ lấy dữ liệu đã lưu của đúng website, không tin nội dung đề xuất từ trình duyệt. */
export async function keywordBrief(tx: Tx, actor: Actor, id: string, siteId: string, keyword: string, locale: string) {
  checkAccess(actor)
  const row = await tx.selectFrom('keyword_analyses').select(['input', 'result', 'suggestions'])
    .where('id', '=', id).where('site_id', '=', siteId).where('status', 'in', ['ready', 'partial']).executeTakeFirst()
  const input = row?.input as unknown as KeywordRequest | undefined
  const result = row?.result as unknown as KeywordResult | null
  if (input?.locale !== locale || !result?.candidates.some(c => c.keyword === keyword)) {
    throw new UserError('conflict', 'Đề xuất không còn khớp với website, từ khóa hoặc ngôn ngữ. Chọn lại đề xuất hoặc bỏ liên kết.')
  }
  const topic = (row?.suggestions as unknown as KeywordTopic[] | null)?.find(t => t.keyword === keyword)
  return { analysisId: id, country: input.country, keyword, locale, business: input.business, audience: input.audience,
    title: topic?.title, intent: topic?.intent, angle: topic?.angle, related: topic?.related ?? [] }
}
