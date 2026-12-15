import { z } from 'zod'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import type { PasswordConfirmed } from '../auth.ts'
import type { CrmMode } from '../mode.ts'
import { seal, unseal } from '../crypto.ts'
import { dateValue, periodsOf, startOfVietnamDay } from '../customers/period.ts'
import { requireCompany, UserError } from '../errors.ts'
import { assertAdmin, lockSection, writeSection } from './store.ts'

const valuesSchema = z.object({
  enabled: z.boolean(),
  source: z.enum(['free', 'subscription']),
  dailyLimit: z.int().min(1).max(1000),
  monthlyLimit: z.int().min(1).max(25000),
  cacheDays: z.int().min(1).max(30),
  maxAiCostVnd: z.int().min(1).max(10000000),
}).strict()

export type KeywordSettings = z.infer<typeof valuesSchema>
export const keywordDefaults: KeywordSettings = {
  enabled: true, source: 'free', dailyLimit: 10, monthlyLimit: 100, cacheDays: 1, maxAiCostVnd: 2000,
}
export interface KeywordSettingsInput {
  revision: number
  values: KeywordSettings
  apiKey?: string
  clearKey?: boolean
}

export async function readKeywordSettings(db: Database | Tx) {
  const row = await db.selectFrom('settings').select(['revision', 'settings', 'secret_encrypted'])
    .where('section', '=', 'keywords').executeTakeFirst()
  const parsed = valuesSchema.safeParse(row?.settings ?? keywordDefaults)
  return {
    revision: row?.revision ?? 0, keySet: Boolean(row?.secret_encrypted), invalid: !parsed.success,
    values: parsed.success ? parsed.data : { ...keywordDefaults, enabled: false },
  }
}

export async function saveKeywordSettings(db: Database, mode: CrmMode, key: Buffer, confirmed: PasswordConfirmed, input: KeywordSettingsInput) {
  requireCompany(mode, 'Phân tích từ khóa')
  assertAdmin(confirmed)
  const parsed = valuesSchema.safeParse(input?.values)
  if (!parsed.success) throw new UserError('invalid_input', 'Kiểm tra lại nguồn dữ liệu, hạn mức, thời gian dùng lại và trần phí AI.')
  const apiKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  if (apiKey && (!/^[!-~]{1,1000}$/.test(apiKey) || input.clearKey)) {
    throw new UserError('invalid_input', 'API key không hợp lệ. Kiểm tra lại khóa của Keyword Tool.')
  }
  await withTransaction(db, async tx => {
    const prev = await lockSection(tx, 'keywords', input.revision)
    const secret = input.clearKey ? null : apiKey ? seal(apiKey, key) : prev?.secret_encrypted ?? null
    if (parsed.data.enabled && parsed.data.source === 'subscription' && !secret) {
      throw new UserError('invalid_input', 'Nhập API key Keyword Tool Pro hoặc chọn nguồn miễn phí.')
    }
    await writeSection(tx, 'keywords', prev, { settings: parsed.data, secret })
  })
}

/** Chỉ worker đọc khóa rõ. */
export async function keywordApiKey(db: Database, key: Buffer) {
  const row = await db.selectFrom('settings').select('secret_encrypted').where('section', '=', 'keywords').executeTakeFirst()
  if (row?.secret_encrypted) {
    try { return unseal(row.secret_encrypted, key) } catch { /* Yêu cầu nhập lại khóa. */ }
  }
  throw new UserError('not_available', 'Hãy lưu lại API key Keyword Tool Pro trong Cài đặt.')
}

export async function keywordUsage(db: Database | Tx, now: Date, customerId?: string) {
  const { monthStart, nextMonthStart, day } = periodsOf(now)
  let quota = db.selectFrom('keyword_quota').where('status', 'in', ['reserved', 'used'])
    .where('quota_day', '>=', dateValue(monthStart)).where('quota_day', '<', dateValue(nextMonthStart))
  if (customerId) quota = quota.where('customer_id', '=', customerId)
  const row = await quota.select([sql<number>`count(if(quota_day = ${dateValue(day)}, 1, null))`.as('today'),
    sql<number>`count(*)`.as('month')]).executeTakeFirstOrThrow()
  return { today: Number(row.today), month: Number(row.month) }
}

export async function keywordFees(db: Database, filter: { analysisId: string } | { month: Date, customerId?: string }) {
  let query = db.selectFrom('ai_calls').where('stage', '=', 'keyword')
  if ('analysisId' in filter) query = query.where('analysis_id', '=', filter.analysisId)
  else {
    const { monthStart, nextMonthStart } = periodsOf(filter.month)
    query = query.where('requested_at', '>=', startOfVietnamDay(monthStart)).where('requested_at', '<', startOfVietnamDay(nextMonthStart))
    if (filter.customerId) query = query.where('customer_id', '=', filter.customerId)
  }
  const row = await query.select([
    sql<string>`sum(cast(json_unquote(json_extract(pricing_snapshot, '$.vndExact')) as decimal(36,12)))`.as('total'),
    sql<number>`count(if(cost_source = 'provider', null, 1))`.as('pending'),
  ]).executeTakeFirstOrThrow()
  const total = Number(row.total)
  return { total: total > 0 && total < 1 ? total : Math.round(total), pending: Number(row.pending) }
}
