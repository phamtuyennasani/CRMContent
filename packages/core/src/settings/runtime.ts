import { withTransaction, type Database, type Tx } from '@crm/db'
import { formatDecimal, parseDecimal } from '../ai/decimal.ts'
import type { PasswordConfirmed } from '../auth.ts'
import { UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { assertAdmin, lockSection, writeSection } from './store.ts'

/**
 * Cài đặt → Vận hành và Lưu trữ dữ liệu. Lưu chung một dòng settings (section runtime).
 * Giá trị thiếu hoặc sai khi đọc thì dùng mặc định, để worker không dừng vì một ô cài đặt.
 */

interface IntegerField { min: number, max: number, fallback: number, label: string }

const operationFields = {
  writerConcurrency: { min: 1, max: 50, fallback: 4, label: 'Số luồng viết' },
  deliveryConcurrency: { min: 1, max: 20, fallback: 4, label: 'Số luồng giao' },
  writerMaxAttempts: { min: 1, max: 5, fallback: 3, label: 'Số lần thử viết' },
  webhookFailedMaxAttempts: { min: 1, max: 20, fallback: 5, label: 'Số lần báo lỗi' },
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
}
/** 0 ngày là không tự xóa. */
export type Retention = { [K in RetentionKey]: number }

export interface RuntimeSettings extends Operations, Retention {
  /** Tỷ giá USD → VND (chỉ chế độ company). null: chưa nhập. */
  usdToVnd: string | null
}

const rateScale = 6
/** Dòng maintenance_locks giữ lịch dọn dữ liệu. */
export const retentionLock = 'retention'

export function defaultOperations(): Operations {
  return {
    ...Object.fromEntries(Object.entries(operationFields).map(([key, field]) => [key, field.fallback])) as { [K in OperationKey]: number },
    researchEnabled: true,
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
    ...integers(retentionFields) as Retention,
    usdToVnd: lenientRate(raw.usdToVnd),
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
}

const limits = Object.fromEntries([...Object.entries(operationFields), ...Object.entries(retentionFields)]
  .map(([key, field]) => [key, { min: field.min, max: field.max }])) as RuntimeView['limits']

/** Chế độ single không có tỷ giá ở bất kỳ đâu. */
export async function readRuntimeSettings(db: Database, mode: CrmMode): Promise<RuntimeView> {
  const row = await db.selectFrom('settings').select(['revision', 'settings', 'policy_at', 'updated_at']).where('section', '=', 'runtime').executeTakeFirst()
  const { usdToVnd, ...values } = parseRuntime(row?.settings)
  const pick = <K extends string>(keys: readonly K[]) => Object.fromEntries(keys.map(key => [key, values[key as keyof typeof values]]))
  return {
    operations: { ...pick([...Object.keys(operationFields), 'researchEnabled']) as Operations, ...(mode === 'company' ? { usdToVnd } : {}) },
    retention: pick(Object.keys(retentionFields)) as Retention,
    defaults: { operations: defaultOperations(), retention: defaultRetention() },
    limits,
    revision: row?.revision ?? 0,
    updatedAt: row?.updated_at ?? null,
    retentionChangedAt: row?.policy_at ?? null,
  }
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
  values: Record<OperationKey, number | string> & { researchEnabled: boolean, usdToVnd?: string | number | null }
}

/** Lưu tab Vận hành. Phải xác nhận mật khẩu trước. */
export async function saveOperations(db: Database, mode: CrmMode, confirmed: PasswordConfirmed, input: OperationsInput): Promise<RuntimeView> {
  assertAdmin(confirmed)
  const values = strictFields(input.values, operationFields)
  if (typeof input.values.researchEnabled !== 'boolean') throw new UserError('invalid_input', 'Chọn bật hoặc tắt nghiên cứu.')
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
    await writeSection(tx, 'runtime', row, {
      settings: { ...current, ...values, researchEnabled: input.values.researchEnabled, usdToVnd: rate === undefined ? current.usdToVnd : rate },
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
  const count = async (query: Promise<{ n: number | string | bigint } | undefined>) => Number((await query)?.n ?? 0)
  const [articles, deliveries] = await Promise.all([
    retention.articleRetentionDays
      ? count(db.selectFrom('jobs').select(eb => eb.fn.countAll<number>().as('n')).where('status', 'in', ['ready', 'failed', 'canceled'])
          .where('completed_at', '<', new Date(now.getTime() - retention.articleRetentionDays * dayMs)).executeTakeFirst())
      : 0,
    retention.deliveryRetentionDays
      ? count(db.selectFrom('deliveries').select(eb => eb.fn.countAll<number>().as('n')).where('status', 'in', ['delivered', 'failed'])
          .where('updated_at', '<', new Date(now.getTime() - retention.deliveryRetentionDays * dayMs)).executeTakeFirst())
      : 0,
  ])
  return { articles, deliveries }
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
        `Rút ngắn thời gian lưu sẽ xóa vĩnh viễn ${impact.articles.toLocaleString('vi-VN')} bài viết và lịch sử của ${impact.deliveries.toLocaleString('vi-VN')} lượt giao ở lần dọn tới. Hạn mức, Credit và chi phí AI đã ghi không bị ảnh hưởng. Xác nhận để lưu.`,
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
