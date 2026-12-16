import { withTransaction, type Database, type Tx } from '@crm/db'
import { formatDecimal, parseDecimal } from '../ai/decimal.ts'
import type { PasswordConfirmed } from '../auth.ts'
import { seal, unseal } from '../crypto.ts'
import { researchProviders, type ResearchChoice, type ResearchProvider } from '../writing/research.ts'
import { UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { assertAdmin, lockSection, writeSection } from './store.ts'
import { deletionBlock } from '../jobs/deletion.ts'

/**
 * Cài đặt → Vận hành và Lưu trữ dữ liệu. Lưu chung một dòng settings (section runtime).
 * Giá trị thiếu hoặc sai khi đọc thì dùng mặc định, để worker không dừng vì một ô cài đặt.
 */

interface IntegerField { min: number, max: number, fallback: number, label: string }

const operationFields = {
  writerConcurrency: { min: 1, max: 50, fallback: 4, label: 'Số luồng viết' },
  deliveryConcurrency: { min: 1, max: 20, fallback: 4, label: 'Số luồng giao' },
  writerMaxAttempts: { min: 1, max: 5, fallback: 3, label: 'Số lần thử viết' },
  webhookRetryMinutes: { min: 1, max: 1440, fallback: 5, label: 'Khoảng chờ gửi lại (phút)' },
  queuePollSeconds: { min: 1, max: 60, fallback: 2, label: 'Chu kỳ kiểm tra hàng đợi (giây)' },
  aiTimeoutSeconds: { min: 60, max: 1800, fallback: 600, label: 'Thời gian chờ AI viết bài (giây)' },
  outlineTimeoutSeconds: { min: 30, max: 1800, fallback: 180, label: 'Thời gian chờ lập dàn ý (giây)' },
  seoRepairTimeoutSeconds: { min: 30, max: 1800, fallback: 300, label: 'Thời gian chờ chỉnh SEO (giây)' },
  // Lệnh gửi giữ quyền xử lý 60 giây, nên thời gian chờ website không được dài hơn.
  webhookTimeoutSeconds: { min: 5, max: 45, fallback: 15, label: 'Thời gian chờ giao bài (giây)' },
  researchTimeoutSeconds: { min: 2, max: 30, fallback: 8, label: 'Thời gian chờ nghiên cứu (giây)' },
  researchMaxResults: { min: 1, max: 8, fallback: 5, label: 'Số kết quả nghiên cứu' },
} as const satisfies Record<string, IntegerField>

const retentionFields = {
  articleRetentionDays: { min: 0, max: 3650, fallback: 0, label: 'Số ngày lưu bài viết' },
  deliveryRetentionDays: { min: 0, max: 3650, fallback: 0, label: 'Số ngày lưu lịch sử giao' },
  cleanupIntervalMinutes: { min: 5, max: 1440, fallback: 60, label: 'Chu kỳ dọn (phút)' },
} as const satisfies Record<string, IntegerField>

type OperationKey = keyof typeof operationFields
type RetentionKey = keyof typeof retentionFields

export type Operations = { [K in OperationKey]: number } & {
  /** Tìm trên web trước khi lập dàn ý. Bài vẫn có thể tự tắt nghiên cứu. */
  researchEnabled: boolean
  /** Công cụ tìm kiếm chính. Công cụ có API key còn lại dùng dự phòng khi công cụ chính lỗi. */
  researchProvider: ResearchProvider
}
/** 0 ngày là không tự xóa. */
export type Retention = { [K in RetentionKey]: number }

export interface RuntimeSettings extends Operations, Retention {
  /** Tỷ giá USD → VND (chỉ chế độ company). null: chưa nhập. */
  usdToVnd: string | null
  /** Tên các công cụ tìm kiếm đã lưu API key (khóa nằm riêng, đã mã hóa). */
  researchKeyNames: ApiProvider[]
}

export type ApiProvider = Exclude<ResearchProvider, 'duckduckgo'>
export const apiProviders: ApiProvider[] = ['tavily', 'brave']
export type StoredKeys = Partial<Record<ApiProvider, string>>

const rateScale = 6
/** Dòng maintenance_locks giữ lịch dọn dữ liệu. */
export const retentionLock = 'retention'

export function defaultOperations(): Operations {
  return {
    ...Object.fromEntries(Object.entries(operationFields).map(([key, field]) => [key, field.fallback])) as { [K in OperationKey]: number },
    researchEnabled: true,
    researchProvider: 'tavily',
  }
}

export function defaultRetention(): Retention {
  return Object.fromEntries(Object.entries(retentionFields).map(([key, field]) => [key, field.fallback])) as Retention
}

function lenientInteger(raw: unknown, field: IntegerField): number {
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= field.min && raw <= field.max ? raw : field.fallback
}

function lenientRate(raw: unknown): string | null {
  const parsed = typeof raw === 'string' || typeof raw === 'number' ? parseDecimal(raw, rateScale) : null
  return parsed && parsed > 0n ? formatDecimal(parsed, rateScale) : null
}

/** Đọc giá trị đã lưu, ô nào thiếu hoặc sai thì lấy mặc định. */
export function parseRuntime(value: unknown): RuntimeSettings {
  const raw = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
  const integers = (fields: Record<string, IntegerField>) =>
    Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, lenientInteger(raw[key], field)]))
  return {
    ...integers(operationFields) as { [K in OperationKey]: number },
    researchEnabled: typeof raw.researchEnabled === 'boolean' ? raw.researchEnabled : true,
    researchProvider: researchProviders.includes(raw.researchProvider as ResearchProvider) ? raw.researchProvider as ResearchProvider : 'tavily',
    ...integers(retentionFields) as Retention,
    usdToVnd: lenientRate(raw.usdToVnd),
    researchKeyNames: Array.isArray(raw.researchKeyNames) ? apiProviders.filter(name => (raw.researchKeyNames as unknown[]).includes(name)) : [],
  }
}

/** Cài đặt đang dùng. Worker gọi mỗi lần nhận việc. */
export async function runtimeSettings(db: Database | Tx): Promise<RuntimeSettings> {
  const row = await db.selectFrom('settings').select('settings').where('section', '=', 'runtime').executeTakeFirst()
  return parseRuntime(row?.settings)
}

export interface RuntimeView {
  operations: Operations & { usdToVnd?: string | null }
  retention: Retention
  /** Cho nút "Điền mặc định". Không có tỷ giá: tỷ giá không có giá trị mặc định. */
  defaults: { operations: Operations, retention: Retention }
  limits: Record<OperationKey | RetentionKey, { min: number, max: number }>
  revision: number
  updatedAt: Date | null
  /** Lần đổi thời gian lưu dữ liệu gần nhất. */
  retentionChangedAt: Date | null
  /** Đã lưu API key của công cụ tìm kiếm nào. Không bao giờ trả khóa về giao diện. */
  researchKeys: Record<ApiProvider, boolean>
}

/** API key Tavily/Brave nằm chung một chuỗi mã hóa ở cột secret_encrypted của dòng runtime. */
export function openKeys(secret: string | null | undefined, key: Buffer | undefined): StoredKeys | null {
  if (!secret) return {}
  if (!key) return null
  try {
    const parsed = JSON.parse(unseal(secret, key)) as Record<string, unknown>
    return Object.fromEntries(apiProviders.filter(name => typeof parsed[name] === 'string' && parsed[name]).map(name => [name, parsed[name]]))
  } catch { return null }
}

const limits = Object.fromEntries([...Object.entries(operationFields), ...Object.entries(retentionFields)]
  .map(([key, field]) => [key, { min: field.min, max: field.max }])) as RuntimeView['limits']

/** Chế độ single không có tỷ giá ở bất kỳ đâu. */
export async function readRuntimeSettings(db: Database, mode: CrmMode): Promise<RuntimeView> {
  const row = await db.selectFrom('settings').select(['revision', 'settings', 'secret_encrypted', 'policy_at', 'updated_at']).where('section', '=', 'runtime').executeTakeFirst()
  const { usdToVnd, researchKeyNames: names, ...values } = parseRuntime(row?.settings)
  const pick = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map(key => [key, values[key as keyof typeof values]]))
  return {
    operations: { ...pick([...Object.keys(operationFields), 'researchEnabled', 'researchProvider']) as Operations, ...(mode === 'company' ? { usdToVnd } : {}) },
    retention: pick(Object.keys(retentionFields)) as Retention,
    defaults: { operations: defaultOperations(), retention: defaultRetention() },
    limits,
    revision: row?.revision ?? 0,
    updatedAt: row?.updated_at ?? null,
    retentionChangedAt: row?.policy_at ?? null,
    researchKeys: row?.secret_encrypted ? { tavily: names.includes('tavily'), brave: names.includes('brave') } : { tavily: false, brave: false },
  }
}

/** Chỉ worker đọc khóa rõ. Khóa không giải mã được thì coi như chưa lưu (bài viết tiếp không có nguồn). */
export async function researchKeys(db: Database | Tx, encryptionKey: Buffer): Promise<StoredKeys> {
  const row = await db.selectFrom('settings').select('secret_encrypted').where('section', '=', 'runtime').executeTakeFirst()
  return openKeys(row?.secret_encrypted, encryptionKey) ?? {}
}

/**
 * Thứ tự thử công cụ: công cụ chính (nếu có key), rồi công cụ có key còn lại.
 * Chưa có key nào thì dùng DuckDuckGo (miễn phí nhưng có thể bị chặn).
 */
export function researchOrder(provider: ResearchProvider, keys: StoredKeys): ResearchChoice[] {
  const withKey = (name: ApiProvider): ResearchChoice[] => keys[name] ? [{ provider: name, apiKey: keys[name] }] : []
  if (provider === 'duckduckgo') return [{ provider: 'duckduckgo' }]
  const choices = [...withKey(provider), ...withKey(provider === 'tavily' ? 'brave' : 'tavily')]
  return choices.length ? choices : [{ provider: 'duckduckgo' }]
}

/** Ô nhập trên form có thể là chuỗi. Sai thì báo đúng tên ô và khoảng cho phép. */
function strictInteger(raw: unknown, field: IntegerField): number {
  const value = typeof raw === 'string' && /^\s*\d+\s*$/.test(raw) ? Number(raw) : raw
  if (typeof value !== 'number' || !Number.isInteger(value) || value < field.min || value > field.max) {
    throw new UserError('invalid_input', `${field.label} phải là số nguyên từ ${field.min.toLocaleString('vi-VN')} đến ${field.max.toLocaleString('vi-VN')}.`)
  }
  return value
}

function strictFields<K extends string>(input: Record<string, unknown>, fields: Record<K, IntegerField>): Record<K, number> {
  return Object.fromEntries(Object.entries<IntegerField>(fields).map(([key, field]) => [key, strictInteger(input[key], field)])) as Record<K, number>
}

export interface OperationsInput {
  revision: number
  values: Record<OperationKey, number | string> & { researchEnabled: boolean, researchProvider?: string, usdToVnd?: string | number | null }
  /** Khóa mới của công cụ tìm kiếm (để trống là giữ khóa cũ) và các khóa cần xóa. */
  researchKeys?: Partial<Record<ApiProvider, string>> & { clear?: ApiProvider[] }
}

/** Lưu tab Vận hành. Phải xác nhận mật khẩu trước. */
export async function saveOperations(db: Database, mode: CrmMode, confirmed: PasswordConfirmed, input: OperationsInput, encryptionKey?: Buffer): Promise<RuntimeView> {
  assertAdmin(confirmed)
  const values = strictFields(input.values, operationFields)
  if (typeof input.values.researchEnabled !== 'boolean') throw new UserError('invalid_input', 'Chọn bật hoặc tắt nghiên cứu.')
  const provider = input.values.researchProvider
  if (provider !== undefined && !researchProviders.includes(provider as ResearchProvider)) throw new UserError('invalid_input', 'Chọn công cụ tìm kiếm.')
  const incoming = Object.fromEntries(apiProviders.map(name => [name, typeof input.researchKeys?.[name] === 'string' ? input.researchKeys[name]!.trim() : '']))
  const clear = Array.isArray(input.researchKeys?.clear) ? input.researchKeys.clear.filter(name => apiProviders.includes(name)) : []
  for (const name of apiProviders) {
    if (incoming[name] && !/^[!-~]{8,500}$/.test(incoming[name]!)) {
      throw new UserError('invalid_input', `API key ${name === 'tavily' ? 'Tavily' : 'Brave Search'} không hợp lệ. Dán lại đúng khóa, không có khoảng trắng.`)
    }
  }
  const touchesKeys = apiProviders.some(name => incoming[name]) || clear.length > 0
  if (touchesKeys && !encryptionKey) throw new UserError('not_available', 'Không lưu được API key: thiếu khóa mã hóa.')
  let rate: string | null | undefined
  if (input.values.usdToVnd !== undefined) {
    if (mode !== 'company') throw new UserError('not_available', 'Tỷ giá chỉ có ở chế độ công ty.')
    const raw = input.values.usdToVnd
    if (raw === null || String(raw).trim() === '') rate = null
    else {
      const parsed = parseDecimal(raw, rateScale, 9)
      if (!parsed || parsed <= 0n) throw new UserError('invalid_input', 'Tỷ giá USD sang VND phải là số dương, tối đa 6 chữ số sau dấu phẩy.')
      rate = formatDecimal(parsed, rateScale)
    }
  }
  await withTransaction(db, async tx => {
    const row = await lockSection(tx, 'runtime', input.revision)
    const current = parseRuntime(row?.settings)
    let secret: string | null | undefined
    let names = current.researchKeyNames
    if (touchesKeys) {
      const keys = openKeys(row?.secret_encrypted, encryptionKey) ?? {}
      for (const name of clear) delete keys[name]
      for (const name of apiProviders) if (incoming[name]) keys[name] = incoming[name]
      names = apiProviders.filter(name => keys[name])
      secret = names.length ? seal(JSON.stringify(keys), encryptionKey!) : null
    }
    await writeSection(tx, 'runtime', row, {
      settings: {
        ...current, ...values, researchEnabled: input.values.researchEnabled, researchProvider: provider ?? current.researchProvider,
        usdToVnd: rate === undefined ? current.usdToVnd : rate, researchKeyNames: names,
      },
      ...(secret !== undefined ? { secret } : {}),
    })
  })
  return readRuntimeSettings(db, mode)
}

export interface RetentionInput {
  revision: number
  values: Record<RetentionKey, number | string>
  /** Người dùng đã đồng ý xóa vĩnh viễn khi rút ngắn thời gian lưu. */
  confirmDeletion?: boolean
}

export interface RetentionImpact {
  /** Bài đã kết thúc sẽ bị xóa ở lượt dọn đầu tiên. */
  articles: number
  /** Lượt giao đã xong sẽ bị xóa lịch sử. */
  deliveries: number
}

const dayMs = 86_400_000
const shorter = (next: number, previous: number) => next > 0 && (previous === 0 || next < previous)

/** Số dòng sẽ bị xóa nếu áp dụng thời gian lưu mới ngay bây giờ. */
export async function retentionImpact(db: Database | Tx, retention: Pick<Retention, 'articleRetentionDays' | 'deliveryRetentionDays'>, now = new Date()): Promise<RetentionImpact> {
  const cutoff = (days: number) => new Date(now.getTime() - days * dayMs)
  const expired = retention.articleRetentionDays ? db.selectFrom('jobs as j')
    .where('j.status', 'in', ['ready', 'failed', 'canceled'])
    .where('j.completed_at', '<', cutoff(retention.articleRetentionDays)).where(deletionBlock, 'is', null) : null
  // Một lượt giao có thể bị xóa do hết hạn hoặc do xóa bài. Chỉ đếm một lần.
  const [articles, deliveries] = await Promise.all([
    expired?.select(eb => eb.fn.countAll().as('n')).executeTakeFirst(),
    db.selectFrom('deliveries').select(eb => eb.fn.countAll().as('n'))
      .where('status', 'in', ['delivered', 'failed']).where(eb => eb.or([
        ...(retention.deliveryRetentionDays ? [eb('updated_at', '<', cutoff(retention.deliveryRetentionDays))] : []),
        ...(expired ? [eb('job_id', 'in', expired.select('j.id'))] : []),
      ])).executeTakeFirst(),
  ])
  return { articles: Number(articles?.n ?? 0), deliveries: Number(deliveries?.n ?? 0) }
}

/**
 * Lưu tab Lưu trữ dữ liệu. Rút ngắn thời gian lưu là xóa vĩnh viễn, nên phải xác nhận riêng
 * (lỗi confirm_required kèm số bài và lượt giao sẽ mất). Lượt dọn đầu tiên chạy sau một chu kỳ,
 * để kịp đổi lại nếu nhập nhầm.
 */
export async function saveRetention(db: Database, mode: CrmMode, confirmed: PasswordConfirmed, input: RetentionInput, now = new Date()): Promise<RuntimeView> {
  assertAdmin(confirmed)
  const values = strictFields(input.values, retentionFields) as Retention
  await withTransaction(db, async tx => {
    const row = await lockSection(tx, 'runtime', input.revision)
    const current = parseRuntime(row?.settings)
    if (!input.confirmDeletion && (shorter(values.articleRetentionDays, current.articleRetentionDays) || shorter(values.deliveryRetentionDays, current.deliveryRetentionDays))) {
      const impact = await retentionImpact(tx, values, now)
      throw new UserError('confirm_required',
        `Hiện có ${impact.articles.toLocaleString('vi-VN')} bài viết và lịch sử của ${impact.deliveries.toLocaleString('vi-VN')} lượt giao đủ điều kiện xóa vĩnh viễn, kể cả lịch sử xóa theo bài. CRM xóa theo lô và giữ nguyên hạn mức, Credit và chi phí AI đã ghi. Xác nhận để lưu.`,
        undefined, impact)
    }
    const changed = (Object.keys(retentionFields) as RetentionKey[]).some(key => values[key] !== current[key])
    await writeSection(tx, 'runtime', row, { settings: { ...current, ...values }, ...(changed ? { policyAt: now } : {}) })
    if (changed) {
      const nextRun = new Date(now.getTime() + values.cleanupIntervalMinutes * 60_000)
      await tx.insertInto('maintenance_locks').values({ name: retentionLock, lease_token: null, lease_expires_at: null, next_run_at: nextRun })
        .onDuplicateKeyUpdate({ next_run_at: nextRun }).execute()
    }
  })
  return readRuntimeSettings(db, mode)
}
