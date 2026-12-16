import { UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'

/**
 * Gói của khách hàng (chế độ company). Bốn lựa chọn trên form:
 *   own        Chỉ dùng API key riêng: không hạn mức, không giá.
 *   articles   Theo số bài: số bài/ngày, /tháng, model được phép.
 *   credits    Theo Credit: Credit/ngày, /tháng, số đồng cho 1 Credit; model phải có giá.
 *   unlimited  Dùng key của hệ thống, không trừ hạn mức, vẫn ghi chi phí AI.
 */
export type Plan =
  | { kind: 'own' }
  | ({ kind: 'articles', dailyLimit: number, monthlyLimit: number, models: string[] } & PlanTerms)
  | ({ kind: 'credits', dailyLimit: number, monthlyLimit: number, creditValueVnd: number } & PlanTerms)
  | ({ kind: 'unlimited' } & PlanTerms)

export interface PlanTerms {
  /** Số từ tối đa mỗi bài, 600–2.500. null: không giới hạn thêm. */
  maxLength: number | null
  startsAt: Date | null
  endsAt: Date | null
}

export const articleLength = { min: 600, max: 2500 } as const

export interface PlanColumns {
  key_mode: 'own' | 'service'
  quota_mode: 'articles' | 'credits' | 'unlimited'
  daily_limit: number | null
  monthly_limit: number | null
  credit_value_vnd: number | null
  max_length: number | null
  starts_at: Date | null
  ends_at: Date | null
}

function integer(value: unknown, label: string, max: number, min = 1): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new UserError('invalid_input', `${label} phải là số nguyên từ ${min.toLocaleString('vi-VN')} đến ${max.toLocaleString('vi-VN')}.`)
  }
  return value
}

function terms(input: PlanTerms): PlanTerms {
  const maxLength = input.maxLength == null ? null : integer(input.maxLength, 'Độ dài tối đa', articleLength.max, articleLength.min)
  const valid = (value: Date | null) => value === null || (value instanceof Date && !Number.isNaN(value.getTime()))
  if (!valid(input.startsAt) || !valid(input.endsAt)) throw new UserError('invalid_input', 'Ngày hiệu lực không hợp lệ.')
  if (input.startsAt && input.endsAt && input.startsAt >= input.endsAt) throw new UserError('invalid_input', 'Ngày hết hạn phải sau ngày bắt đầu gói.')
  return { maxLength, startsAt: input.startsAt ?? null, endsAt: input.endsAt ?? null }
}

/** Kiểm tra gói và đổi thành cột của bảng customers. Model được phép trả riêng. */
export function planColumns(plan: Plan): { columns: PlanColumns, models: string[] } {
  const none = { daily_limit: null, monthly_limit: null, credit_value_vnd: null }
  switch (plan.kind) {
    case 'own':
      return { columns: { key_mode: 'own', quota_mode: 'articles', ...none, max_length: null, starts_at: null, ends_at: null }, models: [] }
    case 'unlimited': {
      const t = terms(plan)
      return { columns: { key_mode: 'service', quota_mode: 'unlimited', ...none, max_length: t.maxLength, starts_at: t.startsAt, ends_at: t.endsAt }, models: [] }
    }
    case 'articles': {
      const t = terms(plan)
      const monthly = integer(plan.monthlyLimit, 'Số bài mỗi tháng', 1_000_000)
      const daily = integer(plan.dailyLimit, 'Số bài mỗi ngày', monthly)
      const models = [...new Set(plan.models.map(model => model.trim()).filter(Boolean))]
      if (!models.length) throw new UserError('invalid_input', 'Chọn ít nhất một model cho gói theo số bài.')
      if (models.length > 100) throw new UserError('invalid_input', 'Tối đa 100 model.')
      return {
        columns: { key_mode: 'service', quota_mode: 'articles', daily_limit: daily, monthly_limit: monthly, credit_value_vnd: null,
          max_length: t.maxLength, starts_at: t.startsAt, ends_at: t.endsAt },
        models,
      }
    }
    case 'credits': {
      const t = terms(plan)
      const monthly = integer(plan.monthlyLimit, 'Credit mỗi tháng', 1_000_000_000)
      const daily = integer(plan.dailyLimit, 'Credit mỗi ngày', monthly)
      const value = integer(plan.creditValueVnd, 'Giá trị 1 Credit (đồng)', 1_000_000)
      return {
        columns: { key_mode: 'service', quota_mode: 'credits', daily_limit: daily, monthly_limit: monthly, credit_value_vnd: value,
          max_length: t.maxLength, starts_at: t.startsAt, ends_at: t.endsAt },
        models: [],
      }
    }
    default:
      throw new UserError('invalid_input', 'Chọn gói.')
  }
}

export function planOf(row: PlanColumns, models: string[], mode: CrmMode = 'company'): Plan {
  // Chủ website luôn dùng gói không giới hạn. Giữ nguyên cấu hình trong DB khi chuyển lại company.
  if (mode === 'single') return { kind: 'unlimited', maxLength: null, startsAt: null, endsAt: null }
  const t = { maxLength: row.max_length, startsAt: row.starts_at, endsAt: row.ends_at }
  if (row.key_mode === 'own') return { kind: 'own' }
  if (row.quota_mode === 'unlimited') return { kind: 'unlimited', ...t }
  if (row.quota_mode === 'credits') {
    return { kind: 'credits', dailyLimit: row.daily_limit ?? 0, monthlyLimit: row.monthly_limit ?? 0, creditValueVnd: row.credit_value_vnd ?? 1, ...t }
  }
  return { kind: 'articles', dailyLimit: row.daily_limit ?? 0, monthlyLimit: row.monthly_limit ?? 0, models, ...t }
}

/** Gói còn hiệu lực tại thời điểm viết (giờ hẹn). Gói chỉ dùng key riêng luôn hiệu lực. */
export function planActive(plan: Plan, at: Date): boolean {
  if (plan.kind === 'own') return true
  return (!plan.startsAt || at >= plan.startsAt) && (!plan.endsAt || at < plan.endsAt)
}

export const planLabel: Record<Plan['kind'], string> = {
  own: 'Chỉ dùng API key riêng',
  articles: 'Theo số bài',
  credits: 'Theo Credit',
  unlimited: 'Không giới hạn',
}
