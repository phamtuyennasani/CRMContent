import { randomUUID } from 'node:crypto'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import { divRound, formatDecimal, parseDecimal } from '../ai/decimal.ts'
import { currentPrice, priceCost, type PriceVersion } from '../ai/pricing.ts'
import { notFound, requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { outlineTokenLimit } from '../writing/outline-limit.ts'
import { dateValue, dayOf, periodsOf } from './period.ts'
import { articleLength, planActive, planOf, type Plan, type PlanColumns } from './plan.ts'

/**
 * Hạn mức theo số bài hoặc Credit. Quy tắc giữ từ hệ thống cũ:
 * - Giữ hạn mức khi tạo bài, trong cùng transaction với bài, sau khi khóa dòng khách hàng.
 * - Ngày và tháng theo giờ Việt Nam của giờ hẹn.
 * - Viết xong thì trừ; lỗi hoặc hủy thì hoàn. Credit trừ theo chi phí thật, không bao giờ tự trừ vượt khoản đã giữ.
 * Số lượng tính bằng phần trăm (cent) để không sai số: 1 bài = 100, 2,5 Credit = 250.
 */

export type QuotaUnit = 'articles' | 'credits' | 'images'

export interface CreditHold {
  /** Số Credit giữ trước, dạng thập phân 2 chữ số. */
  amount: string
  /** Tỷ giá chốt lúc nhận bài. */
  usdToVnd: string
}

export interface Reservation {
  id: string
  unit: QuotaUnit
  amount: string
  day: string
}

const cents = (value: string | number | null | undefined) => Number(parseDecimal(String(value ?? '0'), 2, 14) ?? 0n)
const fromCents = (value: number) => formatDecimal(BigInt(value), 2)

const planColumnNames = ['key_mode', 'quota_mode', 'daily_limit', 'monthly_limit', 'credit_value_vnd', 'max_length', 'starts_at', 'ends_at'] as const

async function lockedPlan(tx: Tx, customerId: string): Promise<{ plan: Plan, row: PlanColumns }> {
  const row = await tx.selectFrom('customers').select(planColumnNames).where('id', '=', customerId).forUpdate().executeTakeFirst()
  if (!row) throw notFound('khách hàng')
  // Model được phép không ảnh hưởng tới số lượng; tầng tạo bài kiểm tra riêng.
  return { plan: planOf(row, []), row }
}

interface Totals { dayUsed: number, dayReserved: number, monthUsed: number, monthReserved: number }

/** Tổng đã dùng và đang giữ trong ngày và tháng chứa `at`, theo từng khách hàng. */
async function totals(db: Database | Tx, customerIds: string[], unit: QuotaUnit, at: Date, excludeId?: string): Promise<Map<string, Totals>> {
  const result = new Map<string, Totals>()
  if (!customerIds.length) return result
  const p = periodsOf(at)
  const today = dateValue(p.day)
  let query = db.selectFrom('quota_reservations').select([
    'customer_id',
    sql<string>`SUM(CASE WHEN status = 'used' THEN amount ELSE 0 END)`.as('month_used'),
    sql<string>`SUM(CASE WHEN status = 'reserved' THEN amount ELSE 0 END)`.as('month_reserved'),
    sql<string>`SUM(CASE WHEN status = 'used' AND quota_day = ${today} THEN amount ELSE 0 END)`.as('day_used'),
    sql<string>`SUM(CASE WHEN status = 'reserved' AND quota_day = ${today} THEN amount ELSE 0 END)`.as('day_reserved'),
  ]).where('customer_id', 'in', customerIds).where('quota_mode', '=', unit)
    .where('quota_day', '>=', dateValue(p.monthStart)).where('quota_day', '<', dateValue(p.nextMonthStart))
    .where('status', 'in', ['used', 'reserved'])
  if (excludeId) query = query.where('id', '<>', excludeId)
  for (const row of await query.groupBy('customer_id').execute()) {
    result.set(row.customer_id, {
      dayUsed: cents(row.day_used), dayReserved: cents(row.day_reserved), monthUsed: cents(row.month_used), monthReserved: cents(row.month_reserved),
    })
  }
  return result
}

const empty: Totals = { dayUsed: 0, dayReserved: 0, monthUsed: 0, monthReserved: 0 }
const left = (limit: number | null, used: number, reserved: number) => Math.max(0, (limit ?? 0) * 100 - used - reserved)

export interface ReserveInput {
  customerId: string
  jobId: string
  /** "article", hoặc "image:<id>" cho mỗi lần tạo lại ảnh. */
  chargeKey?: string
  /** Giờ hẹn (bài lên lịch) hoặc lúc tạo (viết ngay). */
  when: Date
  /** Bài viết bằng key riêng của khách không giữ hạn mức. */
  keyMode: 'own' | 'service'
  /** Bắt buộc với gói Credit: tính bằng creditHold(). */
  credit?: CreditHold
}

/**
 * Giữ hạn mức trong transaction tạo bài. Trả null khi không cần giữ (key riêng, gói Không giới hạn).
 * Khóa dòng khách hàng trước khi đọc tổng, nên hai yêu cầu cùng lúc không vượt hạn mức.
 */
export async function reserveQuota(tx: Tx, input: ReserveInput): Promise<Reservation | null> {
  if (input.keyMode === 'own') return null
  const { plan, row } = await lockedPlan(tx, input.customerId)
  if (plan.kind === 'own') throw new UserError('not_allowed', 'Gói của khách chỉ dùng API key riêng. Viết bằng key riêng hoặc đổi gói.')
  if (!planActive(plan, input.when)) throw new UserError('not_allowed', 'Ngày viết nằm ngoài thời hạn gói.')
  if (plan.kind === 'unlimited') return null
  const unit: QuotaUnit = plan.kind
  if (unit === 'credits' && !input.credit) throw new UserError('not_allowed', 'Model chưa có giá nên không dùng được với gói Credit. Chọn model khác hoặc dùng key riêng.')

  const amount = unit === 'credits' ? cents(input.credit!.amount) : 100
  if (amount <= 0) throw new RangeError('Reservation amount must be positive')
  const sum = (await totals(tx, [input.customerId], unit, input.when)).get(input.customerId) ?? empty
  const full: ('day' | 'month')[] = []
  if (amount > left(row.daily_limit, sum.dayUsed, sum.dayReserved)) full.push('day')
  if (amount > left(row.monthly_limit, sum.monthUsed, sum.monthReserved)) full.push('month')
  if (full.length) {
    const period = full.length === 2 ? 'hôm nay và tháng này' : full[0] === 'day' ? 'hôm nay' : 'tháng này'
    throw new UserError('quota_exhausted', unit === 'credits'
      ? `Không đủ Credit ${period}. Bài này cần tạm giữ ${Number(input.credit!.amount).toLocaleString('vi-VN')} Credit.`
      : `Đã hết lượt viết ${period}.`)
  }

  const id = randomUUID()
  const day = periodsOf(input.when).day
  await tx.insertInto('quota_reservations').values({
    id, customer_id: input.customerId, job_id: input.jobId, charge_key: input.chargeKey ?? 'article', quota_mode: unit,
    quota_day: dateValue(day), status: 'reserved', amount: fromCents(amount),
    ...(unit === 'credits' ? {
      credit_value_vnd: row.credit_value_vnd, usd_to_vnd: input.credit!.usdToVnd,
      daily_limit: row.daily_limit, monthly_limit: row.monthly_limit,
    } : {}),
  }).execute()
  return { id, unit, amount: fromCents(amount), day }
}

/** Gói theo số bài: viết xong thì trừ ("used"), lỗi hoặc hủy thì hoàn ("released"). */
export async function finishArticleQuota(tx: Tx, jobId: string, outcome: 'used' | 'released', chargeKey = 'article'): Promise<boolean> {
  const result = await tx.updateTable('quota_reservations').set({ status: outcome, settled_at: new Date() })
    .where('job_id', '=', jobId).where('charge_key', '=', chargeKey).where('quota_mode', '=', 'articles').where('status', '=', 'reserved')
    .executeTakeFirst()
  return Number(result.numUpdatedRows) > 0
}

/** Hoàn toàn bộ khoản đang giữ của bài khi hủy trước lúc gọi AI. Khoản đang chờ đối soát giữ nguyên. */
export async function releaseQuota(tx: Tx, jobId: string): Promise<number> {
  const result = await tx.updateTable('quota_reservations').set({ status: 'released', settled_at: new Date() })
    .where('job_id', '=', jobId).where('status', '=', 'reserved').where('pending_reason', 'is', null).executeTakeFirst()
  return Number(result.numUpdatedRows)
}

// ---------------------------------------------------------------------------
// Quyền tạo ảnh bằng API của công ty
// ---------------------------------------------------------------------------

/**
 * none: không được tạo ảnh bằng API của công ty. free: chế độ single (chủ website tự trả).
 * credits: gói Credit, mỗi ảnh trừ Credit theo giá ảnh của model. quota: số ảnh mỗi tháng (null: không giới hạn).
 */
export type ImageGrant = { kind: 'none' } | { kind: 'free' } | { kind: 'credits', creditValueVnd: number } | { kind: 'quota', limit: number | null }

export function imageGrantOf(mode: CrmMode, customer: PlanColumns & { allow_images: number, image_monthly_limit: number | null }, at = new Date()): ImageGrant {
  if (mode === 'single') return { kind: 'free' }
  if (!customer.allow_images) return { kind: 'none' }
  const plan = planOf(customer, [])
  if (plan.kind !== 'own' && !planActive(plan, at)) return { kind: 'none' }
  if (plan.kind === 'credits') return { kind: 'credits', creditValueVnd: plan.creditValueVnd }
  return { kind: 'quota', limit: customer.image_monthly_limit }
}

const imageColumns = [...planColumnNames, 'allow_images', 'image_monthly_limit'] as const

export async function customerImageGrant(db: Database | Tx, mode: CrmMode, customerId: string, at = new Date()): Promise<ImageGrant> {
  const row = await db.selectFrom('customers').select(imageColumns).where('id', '=', customerId).executeTakeFirst()
  if (!row) throw notFound('khách hàng')
  return imageGrantOf(mode, row, at)
}

export interface ImageBalance { limit: number, used: number, reserved: number, remaining: number, resetsAt: Date }

/** Số ảnh còn lại tháng này của khách có hạn mức ảnh. null: không có hạn mức ảnh. */
export async function imageBalance(db: Database | Tx, mode: CrmMode, customerId: string, at = new Date()): Promise<ImageBalance | null> {
  const grant = await customerImageGrant(db, mode, customerId, at)
  if (grant.kind !== 'quota' || grant.limit === null) return null
  const sum = (await totals(db, [customerId], 'images', at)).get(customerId) ?? empty
  return {
    limit: grant.limit, used: sum.monthUsed / 100, reserved: sum.monthReserved / 100,
    remaining: left(grant.limit, sum.monthUsed, sum.monthReserved) / 100, resetsAt: periodsOf(at).monthResetsAt,
  }
}

/**
 * Giữ số ảnh trong hạn mức ảnh tháng này (gói không phải Credit). Gọi trong transaction tạo bài hoặc tạo lại ảnh.
 * Trả null khi không giới hạn số ảnh.
 */
export async function reserveImages(tx: Tx, mode: CrmMode, input: { customerId: string, jobId: string, count: number, when: Date, chargeKey?: string }): Promise<Reservation | null> {
  const row = await tx.selectFrom('customers').select(imageColumns).where('id', '=', input.customerId).forUpdate().executeTakeFirst()
  if (!row) throw notFound('khách hàng')
  const grant = imageGrantOf(mode, row, input.when)
  if (grant.kind === 'none') throw new UserError('not_allowed', 'Khách hàng chưa được cấp quyền tạo ảnh bằng API của công ty.', 'images_not_allowed')
  if (grant.kind !== 'quota' || grant.limit === null || input.count <= 0) return null
  const amount = input.count * 100
  const sum = (await totals(tx, [input.customerId], 'images', input.when)).get(input.customerId) ?? empty
  const remaining = left(grant.limit, sum.monthUsed, sum.monthReserved)
  if (amount > remaining) {
    throw new UserError('quota_exhausted', remaining > 0
      ? `Tháng này chỉ còn ${(remaining / 100).toLocaleString('vi-VN')} ảnh, cần ${input.count.toLocaleString('vi-VN')} ảnh. Bớt số ảnh hoặc bỏ chọn tạo ảnh.`
      : 'Đã hết lượt tạo ảnh tháng này. Bỏ chọn tạo ảnh hoặc dùng key tạo ảnh riêng.', 'images_exhausted')
  }
  const id = randomUUID()
  const day = periodsOf(input.when).day
  await tx.insertInto('quota_reservations').values({
    id, customer_id: input.customerId, job_id: input.jobId, charge_key: input.chargeKey ?? 'images', quota_mode: 'images',
    quota_day: dateValue(day), status: 'reserved', amount: fromCents(amount), monthly_limit: grant.limit,
  }).execute()
  return { id, unit: 'images', amount: fromCents(amount), day }
}

/** Chốt hạn mức ảnh: trừ đúng số ảnh đã tạo được, hoàn phần còn lại. */
export async function finishImageQuota(tx: Tx, jobId: string, used: number, chargeKey = 'images'): Promise<void> {
  const hold = await tx.selectFrom('quota_reservations').select(['id', 'amount'])
    .where('job_id', '=', jobId).where('charge_key', '=', chargeKey).where('quota_mode', '=', 'images').where('status', '=', 'reserved')
    .forUpdate().executeTakeFirst()
  if (!hold) return
  const amount = Math.min(Math.max(0, used) * 100, cents(hold.amount))
  await tx.updateTable('quota_reservations').set({
    status: amount > 0 ? 'used' : 'released', amount: fromCents(amount), held_amount: hold.amount, settled_at: new Date(),
  }).where('id', '=', hold.id).execute()
}

/** Đồng → Credit, làm tròn 2 chữ số; tiêu bất kỳ khoản nào cũng tính tối thiểu 0,01 Credit. */
export function creditsForVnd(vnd: string, creditValueVnd: number): number {
  const exact = parseDecimal(vnd, 12, 20)
  if (exact === null) throw new RangeError('Invalid VND amount')
  if (exact === 0n) return 0
  const value = divRound(exact * 100n, BigInt(creditValueVnd) * 10n ** 12n)
  return Math.max(1, Number(value))
}

export type SettleResult = 'settled' | 'pending' | 'none'

/**
 * Chốt Credit khi bài kết thúc (kể cả lỗi: phần AI đã tiêu vẫn tính).
 * actualVnd null nghĩa là thiếu số token của ít nhất một lần gọi: chuyển sang "Chờ đối soát".
 * Chi phí thật vượt khoản đã giữ cũng chờ đối soát, không tự trừ thêm.
 */
export async function settleCredits(tx: Tx, jobId: string, actualVnd: string | null, chargeKey = 'article'): Promise<SettleResult> {
  const hold = await tx.selectFrom('quota_reservations').select(['id', 'amount', 'credit_value_vnd'])
    .where('job_id', '=', jobId).where('charge_key', '=', chargeKey).where('quota_mode', '=', 'credits')
    .where('status', '=', 'reserved').where('pending_reason', 'is', null).forUpdate().executeTakeFirst()
  if (!hold) return 'none'
  if (actualVnd === null) {
    await tx.updateTable('quota_reservations').set({ pending_reason: 'missing_usage' }).where('id', '=', hold.id).execute()
    return 'pending'
  }
  const amount = creditsForVnd(actualVnd, hold.credit_value_vnd!)
  if (amount > cents(hold.amount)) {
    await tx.updateTable('quota_reservations').set({ pending_reason: 'over_budget', reported_vnd: actualVnd }).where('id', '=', hold.id).execute()
    return 'pending'
  }
  await tx.updateTable('quota_reservations').set({
    status: amount > 0 ? 'used' : 'released', amount: fromCents(amount), held_amount: hold.amount, actual_vnd: actualVnd, settled_at: new Date(),
  }).where('id', '=', hold.id).execute()
  return 'settled'
}

/**
 * "Chốt chi phí" của quản trị cho khoản đang chờ đối soát. Chỉ chốt được một lần.
 * Trừ vượt khoản đã giữ chỉ khi kỳ đó còn đủ hạn mức, để không lấn sang bài khác.
 */
export async function reconcileCredits(db: Database, mode: CrmMode, reservationId: string, confirmedVnd: string): Promise<void> {
  requireCompany(mode, 'Đối soát Credit')
  const vnd = parseDecimal(confirmedVnd, 8, 16)
  if (vnd === null) throw new UserError('invalid_input', 'Tổng chi phí AI phải là số không âm, tối đa 8 chữ số sau dấu phẩy.')
  const confirmed = formatDecimal(vnd, 8)
  await withTransaction(db, async tx => {
    const row = await tx.selectFrom('quota_reservations')
      .select(['customer_id', 'amount', 'credit_value_vnd', 'quota_day', 'status', 'pending_reason', 'daily_limit', 'monthly_limit'])
      .where('id', '=', reservationId).where('quota_mode', '=', 'credits').forUpdate().executeTakeFirst()
    if (!row || row.status !== 'reserved' || row.pending_reason === null) {
      throw new UserError('conflict', 'Không còn khoản Credit cần đối soát cho bài này.')
    }
    const { plan } = await lockedPlan(tx, row.customer_id)
    const amount = creditsForVnd(confirmed, row.credit_value_vnd!)
    if (amount > cents(row.amount)) {
      const limits = plan.kind === 'credits' ? { daily: plan.dailyLimit, monthly: plan.monthlyLimit } : { daily: row.daily_limit, monthly: row.monthly_limit }
      const at = new Date(`${dayOf(row.quota_day)}T12:00:00+07:00`)
      const sum = (await totals(tx, [row.customer_id], 'credits', at, reservationId)).get(row.customer_id) ?? empty
      const available = Math.min(left(limits.daily, sum.dayUsed, sum.dayReserved), left(limits.monthly, sum.monthUsed, sum.monthReserved))
      if (amount > available) {
        throw new UserError('quota_exhausted', 'Hạn mức của kỳ này chưa đủ để đối soát. Kiểm tra chi phí và bổ sung Credit đã thỏa thuận trước khi chốt.')
      }
    }
    await tx.updateTable('quota_reservations').set({
      status: amount > 0 ? 'used' : 'released', amount: fromCents(amount), held_amount: row.amount, actual_vnd: confirmed,
      pending_reason: null, reconciled: 1, settled_at: new Date(),
    }).where('id', '=', reservationId).execute()
  })
}

/** Độ dài dùng để tính Credit: làm tròn lên bậc 100 từ, trong khoảng 600–2.500 và không quá giới hạn của gói. */
export function lengthTier(words: number, maxLength: number | null): number {
  return Math.min(articleLength.max, maxLength ?? articleLength.max, Math.ceil(Math.max(articleLength.min, words) / 100) * 100)
}

export { outlineTokenLimit }
/** Soạn mô tả ảnh sau khi bài viết xong: chỗ cho câu trích, prompt, alt và chú thích của từng ảnh (3 ảnh mặc định là 2.048). */
export const imagePlanTokenLimit = (images = imagesPerArticle) => 512 + Math.max(1, images) * 512
export const outputTokenLimit = (words: number) => Math.max(1_024, Math.min(32_768, words * 6 + 1_024))
/**
 * Giới hạn khi gọi lại dàn ý: model suy luận tính cả token suy luận vào đầu ra, có thể dùng hết giới hạn thường mà chưa trả chữ nào.
 * Lấy bằng giới hạn của bước viết bài. Không tính vào mức giữ Credit: mức giữ đã tính 2 lượt sửa SEO ở trần đầu ra.
 */
export const outlineRetryTokenLimit = (limit: number, words: number) => Math.max(limit * 2, outputTokenLimit(words))
/** Số lượt sửa SEO tối đa được tính trước. */
export const seoPasses = 2
/** Số ảnh mặc định mỗi bài: 1 ảnh đại diện và 2 ảnh trong bài. */
export const imagesPerArticle = 3
/** Số ảnh trong bài tối đa. */
export const maxInlineImages = 5

/** Ảnh của một bài: có ảnh đại diện hay không và số ảnh trong bài. Tổng tối thiểu 1 ảnh. */
export interface ImageOptions { cover: boolean, inline: number }
export const defaultImageOptions: ImageOptions = { cover: true, inline: 2 }
export const imageCount = (options: ImageOptions) => (options.cover ? 1 : 0) + options.inline

/**
 * Số Credit giữ trước cho một bài: trần chi phí của dàn ý, bài viết và 2 lượt sửa,
 * cộng lần soạn mô tả ảnh và số ảnh sẽ tạo (mặc định 3) nếu có tạo ảnh. Viết xong trừ theo chi phí thật và hoàn phần dư.
 */
export async function creditHold(db: Database | Tx, input: {
  creditValueVnd: number, maxLength: number | null, words: number, textModel: string, imageModel?: string | null, at?: Date,
  /** Số ảnh sẽ tạo khi có model ảnh; mặc định 3. */
  images?: number,
}): Promise<CreditHold> {
  const prices = await creditPrices(db, input.textModel, input.imageModel ?? null, input.at ?? new Date())
  const credits = holdCredits(prices, input.creditValueVnd, lengthTier(input.words, input.maxLength), input.images ?? imagesPerArticle)
  return { amount: fromCents(credits * 100), usdToVnd: prices.text.usdToVnd }
}

/** Mức giữ theo từng số ảnh 1..max (phần tử i là i + 1 ảnh), chỉ đọc giá một lần. */
export async function creditHoldsByImages(db: Database | Tx, input: {
  creditValueVnd: number, maxLength: number | null, words: number, textModel: string, imageModel: string, at?: Date,
}, max = maxInlineImages + 1): Promise<number[]> {
  const prices = await creditPrices(db, input.textModel, input.imageModel, input.at ?? new Date())
  const words = lengthTier(input.words, input.maxLength)
  return Array.from({ length: max }, (_, i) => holdCredits(prices, input.creditValueVnd, words, i + 1))
}

/** Credit giữ trước cho ảnh tạo bằng API của công ty (tạo lại 1 ảnh, hoặc ảnh của bài viết bằng key riêng): giá ảnh × số ảnh, làm tròn lên. */
export async function imageCreditHold(db: Database | Tx, input: { creditValueVnd: number, imageModel: string, at?: Date, images?: number }): Promise<CreditHold> {
  const price = await currentPrice(db as Database, input.imageModel, input.at ?? new Date())
  if (!price || price.mode !== 'image') {
    throw new UserError('not_allowed', `Model ảnh "${input.imageModel}" chưa có giá nên không tạo lại ảnh được với gói Credit.`, 'credit_price_unavailable')
  }
  const vnd = parseDecimal(priceCost(price, { images: input.images ?? 1 }).vndExact, 12, 20)!
  const value = BigInt(input.creditValueVnd) * 10n ** 12n
  const credits = (vnd + value - 1n) / value
  return { amount: fromCents(Number(credits > 0n ? credits : 1n) * 100), usdToVnd: price.usdToVnd }
}

interface CreditPrices { text: PriceVersion, image: PriceVersion | null }

async function creditPrices(db: Database | Tx, textModel: string, imageModel: string | null, at: Date): Promise<CreditPrices> {
  const text = await currentPrice(db as Database, textModel, at)
  if (!text || text.mode === 'image') {
    throw new UserError('not_allowed', `Model "${textModel}" chưa có giá nên không dùng được với gói Credit. Chọn model khác hoặc dùng key riêng.`, 'credit_price_unavailable')
  }
  let image: PriceVersion | null = null
  if (imageModel) {
    image = await currentPrice(db as Database, imageModel, at)
    if (!image || image.mode !== 'image') {
      throw new UserError('not_allowed', `Model ảnh "${imageModel}" chưa có giá nên không tạo ảnh được với gói Credit.`, 'credit_price_unavailable')
    }
  }
  return { text, image }
}

/** Số Credit nguyên giữ trước cho một bài ở bậc độ dài đã làm tròn. */
function holdCredits(prices: CreditPrices, creditValueVnd: number, words: number, images = imagesPerArticle): number {
  const output = outputTokenLimit(words)
  const prompt = 20 * 1024
  const calls = [
    { input: prompt, output: outlineTokenLimit },
    { input: prompt + 4 * outlineTokenLimit, output },
    ...Array.from({ length: seoPasses }, () => ({ input: prompt + 4 * output, output })),
    // Bài có ảnh: thêm một lần đọc lại bài đã viết để soạn mô tả ảnh.
    ...(prices.image ? [{ input: prompt + output, output: imagePlanTokenLimit(images) }] : []),
  ]
  let vnd = 0n
  for (const usage of calls) vnd += parseDecimal(priceCost(prices.text, usage).vndExact, 12, 20)!
  if (prices.image) vnd += parseDecimal(priceCost(prices.image, { images }).vndExact, 12, 20)!
  const value = BigInt(creditValueVnd) * 10n ** 12n
  const credits = (vnd + value - 1n) / value
  return Number(credits > 0n ? credits : 1n)
}

export interface CreditQuote {
  /** Mức giữ cho bài 1.200 từ (như bản cũ). */
  credit_hold: number
  /** Mức giữ theo từng bậc 100 từ, để biểu mẫu hiện đúng theo độ dài đã chọn. */
  credit_holds: { through: number, amount: number }[]
}

/** Bảng mức giữ Credit cho một model, chỉ đọc giá một lần. null khi model chưa có giá. */
export async function creditQuote(db: Database | Tx, input: {
  creditValueVnd: number, maxLength: number | null, textModel: string, at?: Date,
  /** Có thì tính cả ảnh (mặc định 3 ảnh) như khi tạo bài có ảnh. */
  imageModel?: string | null,
}): Promise<CreditQuote | null> {
  let prices: CreditPrices
  try { prices = await creditPrices(db, input.textModel, input.imageModel ?? null, input.at ?? new Date()) } catch (error) {
    if (error instanceof UserError) return null
    throw error
  }
  const max = Math.min(input.maxLength ?? articleLength.max, articleLength.max)
  const tiers: { through: number, amount: number }[] = []
  for (let words = articleLength.min; words < max; words += 100) tiers.push({ through: words, amount: holdCredits(prices, input.creditValueVnd, words) })
  tiers.push({ through: max, amount: holdCredits(prices, input.creditValueVnd, max) })
  return { credit_hold: holdCredits(prices, input.creditValueVnd, lengthTier(1200, input.maxLength)), credit_holds: tiers }
}

export interface PeriodBalance {
  limit: number
  used: number
  reserved: number
  remaining: number
  resetsAt: Date
}

export interface Balance {
  plan: Plan
  active: boolean
  unit: QuotaUnit | null
  day: PeriodBalance | null
  month: PeriodBalance | null
}

/** Số dư cho thẻ "Gói" và thanh hạn mức. */
export async function customerBalance(db: Database, customerId: string, at = new Date(), mode: CrmMode = 'company'): Promise<Balance> {
  const row = await db.selectFrom('customers').select(planColumnNames).where('id', '=', customerId).executeTakeFirst()
  if (!row) throw notFound('khách hàng')
  const models = await db.selectFrom('customer_models').select('model_code').where('customer_id', '=', customerId).orderBy('model_code').execute()
  const plan = planOf(row, models.map(model => model.model_code), mode)
  const base = { plan, active: planActive(plan, at) }
  if (plan.kind !== 'articles' && plan.kind !== 'credits') return { ...base, unit: null, day: null, month: null }
  const sum = (await totals(db, [customerId], plan.kind, at)).get(customerId) ?? empty
  const p = periodsOf(at)
  const period = (limit: number, used: number, reserved: number, resetsAt: Date): PeriodBalance => ({
    limit, used: used / 100, reserved: reserved / 100, remaining: left(limit, used, reserved) / 100, resetsAt,
  })
  return {
    ...base, unit: plan.kind,
    day: period(plan.dailyLimit, sum.dayUsed, sum.dayReserved, p.dayResetsAt),
    month: period(plan.monthlyLimit, sum.monthUsed, sum.monthReserved, p.monthResetsAt),
  }
}

/** Hạn mức còn lại tháng này cho danh sách khách hàng. null: gói không có hạn mức. */
export async function monthlyRemaining(db: Database, customers: (PlanColumns & { id: string })[], at = new Date()): Promise<Map<string, number | null>> {
  const result = new Map<string, number | null>()
  for (const unit of ['articles', 'credits'] as const) {
    const list = customers.filter(customer => customer.key_mode === 'service' && customer.quota_mode === unit)
    const sums = await totals(db, list.map(customer => customer.id), unit, at)
    for (const customer of list) {
      const sum = sums.get(customer.id) ?? empty
      result.set(customer.id, left(customer.monthly_limit, sum.monthUsed, sum.monthReserved) / 100)
    }
  }
  for (const customer of customers) if (!result.has(customer.id)) result.set(customer.id, null)
  return result
}

export type HistoryStatus = 'reserved' | 'used' | 'released' | 'pending'

export interface QuotaHistoryItem {
  id: string
  jobId: string
  keyword: string | null
  siteName: string | null
  day: string
  unit: QuotaUnit
  chargeKey: string
  amount: string
  heldAmount: string | null
  actualVnd: string | null
  reportedVnd: string | null
  status: HistoryStatus
  pendingReason: 'missing_usage' | 'over_budget' | null
  reconciled: boolean
  createdAt: Date
}

export interface HistoryPage {
  items: QuotaHistoryItem[]
  nextCursor: string | null
}

const encodeCursor = (createdAt: Date, id: string) => Buffer.from(`${createdAt.toISOString()}|${id}`).toString('base64url')
function decodeCursor(cursor: string): { createdAt: Date, id: string } | null {
  const [time, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|')
  const createdAt = new Date(time ?? '')
  return id && !Number.isNaN(createdAt.getTime()) ? { createdAt, id } : null
}

/** "Lịch sử hạn mức" (quản trị) và "Lịch sử sử dụng" (khách). Mới nhất trước. */
export async function quotaHistory(db: Database, customerId: string, options: { cursor?: string, limit?: number, pendingOnly?: boolean } = {}): Promise<HistoryPage> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200)
  let query = db.selectFrom('quota_reservations as q')
    .leftJoin('jobs as j', 'j.id', 'q.job_id')
    .leftJoin('sites as s', 's.id', 'j.site_id')
    .select(['q.id', 'q.job_id', 'q.quota_day', 'q.quota_mode', 'q.charge_key', 'q.amount', 'q.held_amount', 'q.actual_vnd',
      'q.reported_vnd', 'q.status', 'q.pending_reason', 'q.reconciled', 'q.created_at', 'j.keyword', 's.name as site_name'])
    .where('q.customer_id', '=', customerId)
  if (options.pendingOnly) query = query.where('q.pending_reason', 'is not', null)
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  if (cursor) {
    query = query.where(eb => eb.or([
      eb('q.created_at', '<', cursor.createdAt),
      eb.and([eb('q.created_at', '=', cursor.createdAt), eb('q.id', '<', cursor.id)]),
    ]))
  }
  const rows = await query.orderBy('q.created_at', 'desc').orderBy('q.id', 'desc').limit(limit + 1).execute()
  const page = rows.slice(0, limit)
  const trim = (value: string | null, scale: number) => value === null ? null : formatDecimal(parseDecimal(value, scale, 20) ?? 0n, scale)
  return {
    items: page.map(row => ({
      id: row.id, jobId: row.job_id, keyword: row.keyword, siteName: row.site_name, day: dayOf(row.quota_day), unit: row.quota_mode,
      chargeKey: row.charge_key, amount: trim(row.amount, 2)!, heldAmount: trim(row.held_amount, 2), actualVnd: trim(row.actual_vnd, 8),
      reportedVnd: trim(row.reported_vnd, 8), status: row.pending_reason ? 'pending' : row.status, pendingReason: row.pending_reason,
      reconciled: row.reconciled === 1, createdAt: row.created_at,
    })),
    nextCursor: rows.length > limit ? encodeCursor(page.at(-1)!.created_at, page.at(-1)!.id) : null,
  }
}
