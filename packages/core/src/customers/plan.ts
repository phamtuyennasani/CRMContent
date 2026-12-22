import { UserError } from '../errors.ts'

/**
 * Cách khách hàng được viết bài (chế độ company):
 *   subscription  Theo gói dịch vụ công ty đăng ký cho khách: có số ngày dùng và số bài hoặc số Credit riêng (subscriptions.ts).
 *   own           Chỉ dùng API key riêng: không hạn mức, không giá.
 *   unlimited     Dùng key của hệ thống, không trừ hạn mức, vẫn ghi chi phí AI.
 */
export type Access = { kind: 'subscription' } | { kind: 'own' } | ({ kind: 'unlimited' } & PlanTerms)

export interface PlanTerms {
  /** Số từ tối đa mỗi bài, 600–2.500. null: không giới hạn thêm. */
  maxLength: number | null
  startsAt: Date | null
  endsAt: Date | null
}

interface PackageTerms {
  name: string
  /** Số ngày dùng, tính đủ 24 giờ mỗi ngày từ lúc đăng ký. */
  days: number
  /** Số bài hoặc số Credit của cả gói. */
  quantity: number
  /** null: không giới hạn theo ngày. */
  dailyLimit: number | null
  maxLength: number | null
  /** Giá bán cả gói (đồng). 0: miễn phí. null: chưa đặt giá, không theo dõi thanh toán. */
  priceVnd: number | null
}

/**
 * Nội dung một gói dịch vụ:
 *   articles  Số bài và số ảnh riêng, chỉ dùng được model viết bài và model tạo ảnh đã chọn.
 *   credits   Số Credit, dùng được mọi model có giá Credit. Giá bán 1 Credit chỉ để khách tham khảo.
 */
export type PackageContent = PackageTerms & (
  | { kind: 'articles', /** 0: không tạo ảnh. null: không giới hạn. */ imageLimit: number | null, models: string[], imageModels: string[] }
  | { kind: 'credits', creditValueVnd: number }
)

/** Quyền dùng của khách tại một thời điểm. none: dùng gói dịch vụ nhưng chưa đăng ký gói nào. */
export type Plan =
  | { kind: 'own' }
  | ({ kind: 'unlimited' } & PlanTerms)
  | ({ kind: 'none' } & PlanTerms)
  | (PackageContent & { subscriptionId: string, startsAt: Date, endsAt: Date, /** Hết hạn thì tự sang chu kỳ mới cùng nội dung. */ autoRenew: boolean })

export const articleLength = { min: 600, max: 2500 } as const
export const dayMs = 86_400_000
/** Số tiền lớn nhất nhận trong một lần nhập (đồng). */
export const maxVnd = 100_000_000_000

export interface AccessColumns {
  key_mode: 'own' | 'service'
  quota_mode: 'subscription' | 'unlimited'
  max_length: number | null
  starts_at: Date | null
  ends_at: Date | null
}

/** Cột chung của danh mục gói và lượt đăng ký. */
export interface PackageColumns {
  name: string
  kind: 'articles' | 'credits'
  days: number
  quantity: number
  price_vnd: string | null
  daily_limit: number | null
  image_limit: number | null
  credit_value_vnd: number | null
  max_length: number | null
  text_models: unknown
  image_models: unknown
}

export function integer(value: unknown, label: string, max: number, min = 1): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new UserError('invalid_input', `${label} phải là số nguyên từ ${min.toLocaleString('vi-VN')} đến ${max.toLocaleString('vi-VN')}.`)
  }
  return value
}

const lengthLimit = (value: number | null) => value == null ? null : integer(value, 'Độ dài tối đa', articleLength.max, articleLength.min)

function modelCodes(codes: string[]): string[] {
  const models = [...new Set(codes.map(code => code.trim()).filter(Boolean))]
  if (models.length > 100) throw new UserError('invalid_input', 'Tối đa 100 model.')
  return models
}

/** Kiểm tra và đổi thành cột của bảng customers. */
export function accessColumns(access: Access): AccessColumns {
  const none = { max_length: null, starts_at: null, ends_at: null }
  if (access.kind === 'own') return { key_mode: 'own', quota_mode: 'subscription', ...none }
  if (access.kind === 'subscription') return { key_mode: 'service', quota_mode: 'subscription', ...none }
  if (access.kind !== 'unlimited') throw new UserError('invalid_input', 'Chọn cách dùng.')
  const { startsAt, endsAt } = access
  if ([startsAt, endsAt].some(value => value && Number.isNaN(value.getTime()))) throw new UserError('invalid_input', 'Ngày hiệu lực không hợp lệ.')
  if (startsAt && endsAt && startsAt >= endsAt) throw new UserError('invalid_input', 'Ngày hết hạn phải sau ngày bắt đầu.')
  return { key_mode: 'service', quota_mode: 'unlimited', max_length: lengthLimit(access.maxLength), starts_at: startsAt, ends_at: endsAt }
}

/** Kiểm tra nội dung gói và đổi thành cột. */
export function packageColumns(content: PackageContent) {
  const name = content.name.trim()
  if (!name) throw new UserError('invalid_input', 'Nhập tên gói.')
  if (name.length > 120) throw new UserError('invalid_input', 'Tên gói tối đa 120 ký tự.')
  if (content.kind !== 'articles' && content.kind !== 'credits') throw new UserError('invalid_input', 'Chọn loại gói.')
  const credits = content.kind === 'credits'
  const unit = credits ? 'Số Credit' : 'Số bài'
  const quantity = integer(content.quantity, `${unit} của gói`, credits ? 1_000_000_000 : 1_000_000)
  const base = {
    name, kind: content.kind, days: integer(content.days, 'Số ngày sử dụng', 3_650), quantity,
    daily_limit: content.dailyLimit == null ? null : integer(content.dailyLimit, `${unit} mỗi ngày`, quantity),
    max_length: lengthLimit(content.maxLength),
    price_vnd: content.priceVnd == null ? null : String(integer(content.priceVnd, 'Giá gói', maxVnd, 0)),
  }
  if (content.kind === 'credits') {
    return { ...base, image_limit: null, credit_value_vnd: integer(content.creditValueVnd, 'Giá bán 1 Credit (đồng)', 1_000_000), text_models: '[]', image_models: '[]' }
  }
  const models = { text: modelCodes(content.models), image: modelCodes(content.imageModels) }
  const images = content.imageLimit == null ? null : integer(content.imageLimit, 'Số ảnh của gói', 1_000_000, 0)
  if (!models.text.length) throw new UserError('invalid_input', 'Chọn ít nhất một model viết bài cho gói theo số bài.')
  if (images !== 0 && !models.image.length) throw new UserError('invalid_input', 'Chọn ít nhất một model tạo ảnh, hoặc nhập 0 ảnh.')
  return {
    ...base, image_limit: images, credit_value_vnd: null,
    text_models: JSON.stringify(models.text), image_models: JSON.stringify(images === 0 ? [] : models.image),
  }
}

export function packageOf(row: PackageColumns): PackageContent {
  const base = { name: row.name, days: row.days, quantity: row.quantity, dailyLimit: row.daily_limit, maxLength: row.max_length, priceVnd: row.price_vnd === null ? null : Number(row.price_vnd) }
  return row.kind === 'credits' ? { kind: 'credits', ...base, creditValueVnd: row.credit_value_vnd ?? 1 }
    : { kind: 'articles', ...base, imageLimit: row.image_limit, models: row.text_models as string[], imageModels: row.image_models as string[] }
}

/** Chỉ gói theo số bài giới hạn model. Gói theo Credit dùng được mọi model có giá Credit, kiểm tra khi tính khoản giữ. */
export function modelAllowed(plan: Plan, model: { code: string, purpose: 'text' | 'image' }): boolean {
  if (plan.kind === 'none') return false
  return plan.kind !== 'articles' || (model.purpose === 'image' ? plan.imageModels : plan.models).includes(model.code)
}

/** Gói còn hiệu lực tại thời điểm viết (giờ hẹn). Khách chỉ dùng key riêng luôn hiệu lực. */
export function planActive(plan: Plan, at: Date): boolean {
  if (plan.kind === 'own') return true
  if (plan.kind === 'none') return false
  return (!plan.startsAt || at >= plan.startsAt) && (!plan.endsAt || at < plan.endsAt)
}

/** Lý do không viết được khi planActive trả về false. */
export const inactiveMessage = (plan: Plan) => plan.kind === 'none' ? 'Khách hàng chưa đăng ký gói.' : 'Ngày viết nằm ngoài thời hạn gói.'

export const planLabel: Record<Plan['kind'], string> = {
  articles: 'Theo số bài',
  credits: 'Theo Credit',
  none: 'Chưa có gói',
  own: 'Chỉ dùng API key riêng',
  unlimited: 'Không giới hạn',
}
