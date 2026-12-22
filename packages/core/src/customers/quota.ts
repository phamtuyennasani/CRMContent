import { randomUUID } from 'node:crypto'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import { creditCents, creditPrices, creditPriceText, creditsToHold, type CreditPrices } from '../ai/credits.ts'
import { divRound, formatDecimal, parseDecimal } from '../ai/decimal.ts'
import { notFound, requireCompany, UserError } from '../errors.ts'
import { jobCostVnd, jobCreditUsage } from '../jobs/cost.ts'
import type { CrmMode } from '../mode.ts'
import { outlineTokenLimit } from '../writing/outline-limit.ts'
import { dateValue, dayOf, periodsOf } from './period.ts'
import { articleLength, inactiveMessage, planActive, type Plan } from './plan.ts'
import { accessFor, customerAccess, unusedRenewal, type AccessRow, type CustomerAccess } from './subscriptions.ts'
import { paidFor } from './payments.ts'

/**
 * Hạn mức theo số bài hoặc Credit. Quy tắc giữ từ hệ thống cũ:
 * - Giữ hạn mức khi tạo bài, trong cùng transaction với bài, sau khi khóa dòng khách hàng.
 * - Gói dịch vụ: hạn mức tính cho cả thời gian của lượt đăng ký phủ giờ hẹn. Giới hạn mỗi ngày (nếu có) theo ngày giờ Việt Nam.
 * - Khách không dùng gói (key riêng, không giới hạn) có thể có số ảnh theo tháng dương lịch.
 * - Viết xong thì trừ; lỗi hoặc hủy thì hoàn. Credit trừ theo token và số ảnh thật nhân giá Credit của model
 *   (chốt lúc nhận bài), không bao giờ tự trừ vượt khoản đã giữ.
 * - Credit khách mua thêm chỉ dùng khi Credit của gói không đủ; phần dư khi chốt được hoàn vào đó trước (extra_amount).
 * Số lượng tính bằng phần trăm (cent) để không sai số: 1 bài = 100, 2,5 Credit = 250.
 */

export type QuotaUnit = 'articles' | 'credits' | 'images'

export interface CreditHold {
  /** Số Credit giữ trước, dạng thập phân 2 chữ số. */
  amount: string
  /** Giá Credit chốt lúc nhận bài. */
  prices: CreditPrices
}

export interface Reservation {
  id: string
  unit: QuotaUnit
  amount: string
  /** Phần của amount lấy từ Credit mua thêm. */
  extra: string
  day: string
}

const cents = (value: string | number | null | undefined) => Number(parseDecimal(String(value ?? '0'), 2, 14) ?? 0n)
const fromCents = (value: number) => formatDecimal(BigInt(value), 2)

interface Totals { used: number, reserved: number, dayUsed: number, dayReserved: number }

/**
 * Tổng đã dùng và đang giữ, không tính phần lấy từ Credit mua thêm. subscription: cả lượt đăng ký, theo id lượt.
 * month: tháng dương lịch chứa `at`, theo id khách hàng.
 */
async function totals(db: Database | Tx, scope: 'subscription' | 'month', ids: string[], unit: QuotaUnit, at: Date, excludeId?: string): Promise<Map<string, Totals>> {
  const result = new Map<string, Totals>()
  if (!ids.length) return result
  const p = periodsOf(at)
  const today = dateValue(p.day)
  const key = scope === 'subscription' ? 'subscription_id' as const : 'customer_id' as const
  let query = db.selectFrom('quota_reservations').select([
    key,
    sql<string>`SUM(CASE WHEN status = 'used' THEN amount - extra_amount ELSE 0 END)`.as('used'),
    sql<string>`SUM(CASE WHEN status = 'reserved' THEN amount - extra_amount ELSE 0 END)`.as('reserved'),
    sql<string>`SUM(CASE WHEN status = 'used' AND quota_day = ${today} THEN amount - extra_amount ELSE 0 END)`.as('day_used'),
    sql<string>`SUM(CASE WHEN status = 'reserved' AND quota_day = ${today} THEN amount - extra_amount ELSE 0 END)`.as('day_reserved'),
  ]).where(key, 'in', ids).where('quota_mode', '=', unit).where('status', 'in', ['used', 'reserved'])
  if (scope === 'month') query = query.where('quota_day', '>=', dateValue(p.monthStart)).where('quota_day', '<', dateValue(p.nextMonthStart)).where('subscription_id', 'is', null)
  if (excludeId) query = query.where('id', '<>', excludeId)
  for (const row of await query.groupBy(key).execute()) {
    result.set((row as Record<typeof key, string>)[key], {
      used: cents(row.used), reserved: cents(row.reserved), dayUsed: cents(row.day_used), dayReserved: cents(row.day_reserved),
    })
  }
  return result
}

const empty: Totals = { used: 0, reserved: 0, dayUsed: 0, dayReserved: 0 }
/** limit null: không giới hạn. */
const left = (limit: number | null, used: number, reserved: number) => limit === null ? Infinity : Math.max(0, limit * 100 - used - reserved)

/** Credit khách mua thêm: không theo thời hạn gói, không tính vào hạn mức gói và giới hạn mỗi ngày. */
export interface ExtraCredits { bought: number, used: number, reserved: number, remaining: number }

/** Số dư Credit mua thêm của từng khách. Khách chưa mua có đủ các số 0. */
export async function extraCredits(db: Database | Tx, customerIds: string[], excludeId?: string): Promise<Map<string, ExtraCredits>> {
  const result = new Map(customerIds.map(id => [id, { bought: 0, used: 0, reserved: 0, remaining: 0 }]))
  if (!customerIds.length) return result
  const bought = await db.selectFrom('credit_topups').select(['customer_id', eb => eb.fn.sum<string>('credits').as('credits')])
    .where('customer_id', 'in', customerIds).groupBy('customer_id').execute()
  if (!bought.length) return result
  let query = db.selectFrom('quota_reservations').select(['customer_id',
    sql<string>`SUM(CASE WHEN status = 'used' THEN extra_amount ELSE 0 END)`.as('used'),
    sql<string>`SUM(CASE WHEN status = 'reserved' THEN extra_amount ELSE 0 END)`.as('reserved'),
  ]).where('customer_id', 'in', bought.map(row => row.customer_id)).where('extra_amount', '>', '0').where('status', 'in', ['used', 'reserved'])
  if (excludeId) query = query.where('id', '<>', excludeId)
  const spent = new Map((await query.groupBy('customer_id').execute()).map(row => [row.customer_id, row]))
  for (const row of bought) {
    const total = cents(row.credits)
    const used = cents(spent.get(row.customer_id!)?.used)
    const reserved = cents(spent.get(row.customer_id!)?.reserved)
    result.set(row.customer_id!, { bought: total / 100, used: used / 100, reserved: reserved / 100, remaining: Math.max(0, total - used - reserved) / 100 })
  }
  return result
}

const extraLeft = async (tx: Tx, customerId: string, excludeId?: string) =>
  Math.round((await extraCredits(tx, [customerId], excludeId)).get(customerId)!.remaining * 100)

/** Trừ Credit của gói trước, nên phần dư của khoản giữ được hoàn vào Credit mua thêm trước. */
const extraPart = (amount: number, hold: { amount: string, extra_amount: string }) =>
  Math.max(0, amount - (cents(hold.amount) - cents(hold.extra_amount)))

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
  /** false: người viết chọn không lấy Credit mua thêm cho bài này. Mặc định có lấy khi gói không đủ. */
  useExtra?: boolean
}

/**
 * Giữ hạn mức trong transaction tạo bài. Trả null khi không cần giữ (key riêng, gói Không giới hạn).
 * Khóa dòng khách hàng trước khi đọc tổng, nên hai yêu cầu cùng lúc không vượt hạn mức.
 */
export async function reserveQuota(tx: Tx, input: ReserveInput): Promise<Reservation | null> {
  if (input.keyMode === 'own') return null
  const { plan } = await customerAccess(tx, 'company', input.customerId, input.when, true)
  if (plan.kind === 'own') throw new UserError('not_allowed', 'Khách chỉ dùng API key riêng. Viết bằng key riêng hoặc đăng ký gói.')
  if (plan.kind === 'none' || !planActive(plan, input.when)) throw new UserError('not_allowed', inactiveMessage(plan))
  if (plan.kind === 'unlimited') return null
  const unit: QuotaUnit = plan.kind
  if (unit === 'credits' && !input.credit) throw new UserError('not_allowed', 'Model chưa có giá Credit nên không dùng được với gói Credit. Chọn model khác hoặc dùng key riêng.')

  const amount = unit === 'credits' ? cents(input.credit!.amount) : 100
  if (amount <= 0) throw new RangeError('Reservation amount must be positive')
  const sum = (await totals(tx, 'subscription', [plan.subscriptionId], unit, input.when)).get(plan.subscriptionId) ?? empty
  const dayLeft = left(plan.dailyLimit, sum.dayUsed, sum.dayReserved)
  const planLeft = left(plan.quantity, sum.used, sum.reserved)
  // Phần gói không đủ (cả gói hoặc trong ngày) lấy từ Credit mua thêm.
  const extra = Math.max(0, amount - Math.min(dayLeft, planLeft))
  const allowed = input.useExtra !== false
  const bought = extra && unit === 'credits' && allowed ? await extraLeft(tx, input.customerId) : 0
  if (extra > bought) {
    // Cả gói không đủ thì chờ sang ngày khác cũng không viết được, nên chỉ nói tới gói.
    const today = amount <= planLeft
    const credits = (value: number) => (value / 100).toLocaleString('vi-VN')
    throw new UserError('quota_exhausted', unit === 'credits'
      ? `Không đủ Credit${today ? ' hôm nay' : ' trong gói'}. Bài này cần tạm giữ ${credits(amount)} Credit, ${allowed
        ? `hiện còn dùng được ${credits(amount - extra + bought)}. Liên hệ công ty để mua thêm Credit.`
        : `gói còn ${credits(amount - extra)}. Bài này đã chọn không dùng Credit mua thêm.`}`
      : today ? 'Đã hết lượt viết hôm nay.' : 'Đã hết lượt viết của gói.')
  }

  const id = randomUUID()
  const day = periodsOf(input.when).day
  await tx.insertInto('quota_reservations').values({
    id, customer_id: input.customerId, subscription_id: plan.subscriptionId, job_id: input.jobId, charge_key: input.chargeKey ?? 'article', quota_mode: unit,
    quota_day: dateValue(day), status: 'reserved', amount: fromCents(amount), extra_amount: fromCents(extra),
    ...(plan.kind === 'credits' ? {
      credit_value_vnd: plan.creditValueVnd, token_credit_price: input.credit!.prices.token, image_credit_price: input.credit!.prices.image,
    } : {}),
  }).execute()
  return { id, unit, amount: fromCents(amount), extra: fromCents(extra), day }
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
 * credits: gói Credit, mỗi ảnh trừ Credit theo giá Credit của model ảnh.
 * quota: theo số ảnh (limit null: không giới hạn), của lượt đăng ký, hoặc mỗi tháng với khách không dùng gói (subscriptionId null).
 */
export type ImageGrant = { kind: 'none' } | { kind: 'free' } | { kind: 'credits' } | { kind: 'quota', limit: number | null, subscriptionId: string | null }

export function imageGrantOf(mode: CrmMode, access: CustomerAccess, at = new Date()): ImageGrant {
  if (mode === 'single') return { kind: 'free' }
  const { plan } = access
  if (!access.allowImages || !planActive(plan, at)) return { kind: 'none' }
  if (plan.kind === 'credits') return { kind: 'credits' }
  if (plan.kind !== 'articles') return { kind: 'quota', limit: access.imageMonthlyLimit, subscriptionId: null }
  return plan.imageLimit === 0 ? { kind: 'none' } : { kind: 'quota', limit: plan.imageLimit, subscriptionId: plan.subscriptionId }
}

export async function customerImageGrant(db: Database | Tx, mode: CrmMode, customerId: string, at = new Date()): Promise<ImageGrant> {
  return imageGrantOf(mode, await customerAccess(db, mode, customerId, at), at)
}

/** resetsAt: lúc gói hết hạn, hoặc đầu tháng sau khi monthly. */
export interface ImageBalance { limit: number, used: number, reserved: number, remaining: number, resetsAt: Date, monthly: boolean }

const imageTotals = async (db: Database | Tx, customerId: string, subscriptionId: string | null, at: Date) =>
  (await totals(db, subscriptionId ? 'subscription' : 'month', [subscriptionId ?? customerId], 'images', at)).get(subscriptionId ?? customerId) ?? empty

/** Số ảnh còn lại của khách có hạn mức ảnh. null: không có hạn mức ảnh. */
export async function imageBalance(db: Database | Tx, mode: CrmMode, customerId: string, at = new Date()): Promise<ImageBalance | null> {
  const access = await customerAccess(db, mode, customerId, at)
  const grant = imageGrantOf(mode, access, at)
  if (grant.kind !== 'quota' || grant.limit === null) return null
  const sum = await imageTotals(db, customerId, grant.subscriptionId, at)
  return {
    limit: grant.limit, used: sum.used / 100, reserved: sum.reserved / 100, remaining: left(grant.limit, sum.used, sum.reserved) / 100,
    resetsAt: access.plan.kind === 'articles' ? access.plan.endsAt : periodsOf(at).monthResetsAt, monthly: !grant.subscriptionId,
  }
}

/**
 * Giữ số ảnh trong hạn mức ảnh (khách không dùng gói Credit). Gọi trong transaction tạo bài hoặc tạo lại ảnh.
 * Trả null khi không giới hạn số ảnh.
 */
export async function reserveImages(tx: Tx, mode: CrmMode, input: { customerId: string, jobId: string, count: number, when: Date, chargeKey?: string }): Promise<Reservation | null> {
  const grant = imageGrantOf(mode, await customerAccess(tx, mode, input.customerId, input.when, true), input.when)
  if (grant.kind === 'none') throw new UserError('not_allowed', 'Khách hàng chưa được cấp quyền tạo ảnh bằng API của công ty.', 'images_not_allowed')
  if (grant.kind !== 'quota' || grant.limit === null || input.count <= 0) return null
  const amount = input.count * 100
  const sum = await imageTotals(tx, input.customerId, grant.subscriptionId, input.when)
  const remaining = left(grant.limit, sum.used, sum.reserved)
  const monthly = !grant.subscriptionId
  if (amount > remaining) {
    throw new UserError('quota_exhausted', remaining > 0
      ? `${monthly ? 'Tháng này' : 'Gói'} chỉ còn ${(remaining / 100).toLocaleString('vi-VN')} ảnh, cần ${input.count.toLocaleString('vi-VN')} ảnh. Bớt số ảnh hoặc bỏ chọn tạo ảnh.`
      : `Đã hết lượt tạo ảnh ${monthly ? 'tháng này' : 'của gói'}. Bỏ chọn tạo ảnh hoặc dùng key tạo ảnh riêng.`, 'images_exhausted')
  }
  const id = randomUUID()
  const day = periodsOf(input.when).day
  await tx.insertInto('quota_reservations').values({
    id, customer_id: input.customerId, subscription_id: grant.subscriptionId, job_id: input.jobId, charge_key: input.chargeKey ?? 'images', quota_mode: 'images',
    quota_day: dateValue(day), status: 'reserved', amount: fromCents(amount),
  }).execute()
  return { id, unit: 'images', amount: fromCents(amount), extra: '0', day }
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

/** Khoản giữ cũ, trước khi model có giá Credit: đồng → Credit, làm tròn 2 chữ số; tiêu bất kỳ khoản nào cũng tính tối thiểu 0,01 Credit. */
export function creditsForVnd(vnd: string, creditValueVnd: number): number {
  const exact = parseDecimal(vnd, 12, 20)
  if (exact === null) throw new RangeError('Invalid VND amount')
  if (exact === 0n) return 0
  const value = divRound(exact * 100n, BigInt(creditValueVnd) * 10n ** 12n)
  return Math.max(1, Number(value))
}

export type SettleResult = 'settled' | 'pending' | 'none'

/**
 * Chốt Credit khi bài kết thúc (kể cả lỗi: phần AI đã chạy vẫn tính).
 * images: số ảnh đã tạo được. Lần gọi có ảnh nhưng không lưu được tệp thì không tính cho khách.
 * Thiếu số token của một lần gọi thành công, hoặc vượt khoản đã giữ: chuyển sang "Chờ đối soát", không tự trừ thêm.
 */
export async function settleCredits(tx: Tx, jobId: string, images: number, chargeKey = 'article'): Promise<SettleResult> {
  const hold = await tx.selectFrom('quota_reservations').select(['id', 'amount', 'extra_amount', 'credit_value_vnd', 'token_credit_price', 'image_credit_price'])
    .where('job_id', '=', jobId).where('charge_key', '=', chargeKey).where('quota_mode', '=', 'credits')
    .where('status', '=', 'reserved').where('pending_reason', 'is', null).forUpdate().executeTakeFirst()
  if (!hold) return 'none'
  // Chi phí công ty trả nhà cung cấp, chỉ để đối chiếu. null khi chưa có giá hoặc thiếu số token.
  const costVnd = await jobCostVnd(tx, jobId, chargeKey)
  const prices = { token: hold.token_credit_price, image: hold.image_credit_price }
  let amount: number | null
  let missing: boolean
  if (prices.token === null && prices.image === null) {
    missing = costVnd === null
    amount = costVnd === null ? null : creditsForVnd(costVnd, hold.credit_value_vnd!)
  } else {
    const usage = await jobCreditUsage(tx, jobId, chargeKey)
    missing = usage.missing
    amount = creditCents(prices, { tokens: usage.tokens, images: Math.min(usage.images, images) })
  }
  if (amount === null || missing || amount > cents(hold.amount)) {
    await tx.updateTable('quota_reservations').set({
      pending_reason: missing ? 'missing_usage' : 'over_budget', reported_vnd: costVnd, reported_credits: amount === null ? null : fromCents(amount),
    }).where('id', '=', hold.id).execute()
    return 'pending'
  }
  await tx.updateTable('quota_reservations').set({
    status: amount > 0 ? 'used' : 'released', amount: fromCents(amount), extra_amount: fromCents(extraPart(amount, hold)),
    held_amount: hold.amount, actual_vnd: costVnd, settled_at: new Date(),
  }).where('id', '=', hold.id).execute()
  return 'settled'
}

/**
 * "Chốt Credit" của quản trị cho khoản đang chờ đối soát. Chỉ chốt được một lần.
 * Trừ vượt khoản đã giữ chỉ khi hạn mức của gói lúc nhận bài và Credit mua thêm còn đủ, để không lấn sang bài khác.
 * Bài đã chọn không dùng Credit mua thêm thì chỉ tính hạn mức của gói.
 */
export async function reconcileCredits(db: Database, mode: CrmMode, reservationId: string, credits: string): Promise<void> {
  requireCompany(mode, 'Đối soát Credit')
  const confirmed = parseDecimal(credits, 2, 12)
  if (confirmed === null) throw new UserError('invalid_input', 'Số Credit phải là số không âm, tối đa 2 chữ số sau dấu phẩy.')
  const amount = Number(confirmed)
  await withTransaction(db, async tx => {
    const row = await tx.selectFrom('quota_reservations')
      .select(['customer_id', 'subscription_id', 'job_id', 'charge_key', 'amount', 'extra_amount', 'quota_day', 'status', 'pending_reason'])
      .where('id', '=', reservationId).where('quota_mode', '=', 'credits').forUpdate().executeTakeFirst()
    if (!row || row.status !== 'reserved' || row.pending_reason === null) {
      throw new UserError('conflict', 'Không còn khoản Credit cần đối soát cho bài này.')
    }
    await tx.selectFrom('customers').select('id').where('id', '=', row.customer_id).forUpdate().executeTakeFirst()
    let extra = extraPart(amount, row)
    if (amount > cents(row.amount)) {
      // Khoản cũ không thuộc lượt đăng ký nào: phần vượt chỉ lấy được từ Credit mua thêm.
      const terms = row.subscription_id ? await tx.selectFrom('subscriptions').select(['id', 'quantity', 'daily_limit']).where('id', '=', row.subscription_id).executeTakeFirst() : null
      const at = new Date(`${dayOf(row.quota_day)}T12:00:00+07:00`)
      const sum = terms ? (await totals(tx, 'subscription', [terms.id], 'credits', at, reservationId)).get(terms.id) ?? empty : empty
      const available = terms ? Math.min(left(terms.daily_limit, sum.dayUsed, sum.dayReserved), left(terms.quantity, sum.used, sum.reserved)) : 0
      // Phần gói đã giữ cho bài này vẫn là của bài này.
      extra = Math.max(0, amount - Math.max(available, cents(row.amount) - cents(row.extra_amount)))
      const job = await tx.selectFrom('jobs').select('use_extra_credits').where('id', '=', row.job_id).executeTakeFirst()
      if (extra > 0 && job?.use_extra_credits === 0) {
        throw new UserError('quota_exhausted', 'Gói của bài này không còn đủ Credit để chốt, và bài này đã chọn không dùng Credit mua thêm. Giảm số Credit trước khi chốt.')
      }
      if (extra > 0 && extra > await extraLeft(tx, row.customer_id, reservationId)) {
        throw new UserError('quota_exhausted', 'Gói của bài này và Credit mua thêm không còn đủ để chốt số Credit này. Giảm số Credit hoặc thêm Credit cho khách trước khi chốt.')
      }
    }
    await tx.updateTable('quota_reservations').set({
      status: amount > 0 ? 'used' : 'released', amount: fromCents(amount), extra_amount: fromCents(extra), held_amount: row.amount,
      actual_vnd: await jobCostVnd(tx, row.job_id, row.charge_key), pending_reason: null, reconciled: 1, settled_at: new Date(),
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
 * Số Credit giữ trước cho một bài: trần token của dàn ý, bài viết và 2 lượt sửa, cộng lần soạn mô tả ảnh
 * và số ảnh sẽ tạo (mặc định 3) nếu có tạo ảnh. Viết xong trừ theo token và ảnh thật, hoàn phần dư.
 */
export async function creditHold(db: Database | Tx, input: {
  maxLength: number | null, words: number, textModel: string, imageModel?: string | null,
  /** Số ảnh sẽ tạo khi có model ảnh; mặc định 3. */
  images?: number,
}): Promise<CreditHold> {
  const prices = await creditPrices(db, { text: input.textModel, image: input.imageModel })
  return { amount: fromCents(holdCredits(prices, lengthTier(input.words, input.maxLength), input.images) * 100), prices }
}

/** Mức giữ theo từng số ảnh 1..max (phần tử i là i + 1 ảnh), chỉ đọc giá một lần. */
export async function creditHoldsByImages(db: Database | Tx, input: {
  maxLength: number | null, words: number, textModel: string, imageModel: string,
}, max = maxInlineImages + 1): Promise<number[]> {
  const prices = await creditPrices(db, { text: input.textModel, image: input.imageModel })
  const words = lengthTier(input.words, input.maxLength)
  return Array.from({ length: max }, (_, i) => holdCredits(prices, words, i + 1))
}

/** Credit giữ trước cho ảnh tạo bằng API của công ty (tạo lại 1 ảnh, hoặc ảnh của bài viết bằng key riêng): giá ảnh × số ảnh, làm tròn lên. */
export async function imageCreditHold(db: Database | Tx, input: { imageModel: string, images?: number }): Promise<CreditHold> {
  const prices = await creditPrices(db, { image: input.imageModel })
  return { amount: fromCents(creditsToHold(prices, { tokens: 0, images: input.images ?? 1 }) * 100), prices }
}

/** Trần token (vào + ra) của một bài: dàn ý, bài viết và các lượt sửa SEO. Có ảnh thì thêm một lần đọc lại bài để soạn mô tả ảnh. */
export function articleTokenCeiling(words: number, images = 0): number {
  const output = outputTokenLimit(words)
  const prompt = 20 * 1024
  return prompt + outlineTokenLimit
    + prompt + 4 * outlineTokenLimit + output
    + seoPasses * (prompt + 4 * output + output)
    + (images ? prompt + output + imagePlanTokenLimit(images) : 0)
}

/** Số Credit nguyên giữ trước cho một bài ở bậc độ dài đã làm tròn. */
function holdCredits(prices: CreditPrices, words: number, imageTotal = imagesPerArticle): number {
  const images = prices.image === null ? 0 : imageTotal
  return creditsToHold(prices, { tokens: articleTokenCeiling(words, images), images })
}

export interface CreditQuote {
  /** Mức giữ cho bài 1.200 từ (như bản cũ). */
  credit_hold: number
  /** Mức giữ theo từng bậc 100 từ, để biểu mẫu hiện đúng theo độ dài đã chọn. */
  credit_holds: { through: number, amount: number }[]
}

/** Bảng mức giữ Credit cho một model, chỉ đọc giá một lần. null khi model chưa có giá. */
export async function creditQuote(db: Database | Tx, input: {
  maxLength: number | null, textModel: string,
  /** Có thì tính cả ảnh (mặc định 3 ảnh) như khi tạo bài có ảnh. */
  imageModel?: string | null,
}): Promise<CreditQuote | null> {
  let prices: CreditPrices
  try { prices = await creditPrices(db, { text: input.textModel, image: input.imageModel }) } catch (error) {
    if (error instanceof UserError) return null
    throw error
  }
  const max = Math.min(input.maxLength ?? articleLength.max, articleLength.max)
  const tiers: { through: number, amount: number }[] = []
  for (let words = articleLength.min; words < max; words += 100) tiers.push({ through: words, amount: holdCredits(prices, words) })
  tiers.push({ through: max, amount: holdCredits(prices, max) })
  return { credit_hold: holdCredits(prices, lengthTier(1200, input.maxLength)), credit_holds: tiers }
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
  /** Giới hạn trong ngày. null: gói không giới hạn theo ngày, hoặc không có hạn mức. */
  day: PeriodBalance | null
  /** Hạn mức của cả gói, resetsAt là lúc gói hết hạn. */
  total: PeriodBalance | null
  /** Credit mua thêm. Vẫn giữ khi gói hết hạn hoặc khách đổi gói, nhưng chỉ dùng được với gói Theo Credit còn hiệu lực. */
  extra: ExtraCredits
  /** Số lượng lớn nhất một bài giữ được: phần gói còn dùng được, cộng Credit mua thêm. 0 khi gói không còn hiệu lực. null: không có hạn mức. */
  available: number | null
}

function balanceOf(plan: Plan, at: Date, sum: Totals, extra: ExtraCredits): Balance {
  const base = { plan, active: planActive(plan, at), extra }
  if (plan.kind !== 'articles' && plan.kind !== 'credits') return { ...base, unit: null, day: null, total: null, available: null }
  const period = (limit: number, used: number, reserved: number, resetsAt: Date): PeriodBalance => ({
    limit, used: used / 100, reserved: reserved / 100, remaining: left(limit, used, reserved) / 100, resetsAt,
  })
  const day = plan.dailyLimit === null ? null : period(plan.dailyLimit, sum.dayUsed, sum.dayReserved, periodsOf(at).dayResetsAt)
  const total = period(plan.quantity, sum.used, sum.reserved, plan.endsAt)
  const available = Math.min(day?.remaining ?? Infinity, total.remaining) + (plan.kind === 'credits' ? extra.remaining : 0)
  return { ...base, unit: plan.kind, day, total, available: base.active ? Math.round(available * 100) / 100 : 0 }
}

/** Số dư cho thẻ "Gói" và thanh hạn mức. */
export async function customerBalance(db: Database, customerId: string, at = new Date(), mode: CrmMode = 'company'): Promise<Balance> {
  const { plan } = await customerAccess(db, mode, customerId, at)
  const extra = (await extraCredits(db, [customerId])).get(customerId)!
  const sum = plan.kind === 'articles' || plan.kind === 'credits'
    ? (await totals(db, 'subscription', [plan.subscriptionId], plan.kind, at)).get(plan.subscriptionId) : undefined
  return balanceOf(plan, at, sum ?? empty, extra)
}

export interface CustomerQuota {
  balance: Balance
  /** Số ảnh được cấp và còn lại. null: không có hạn mức ảnh. */
  images: { limit: number, remaining: number } | null
}

/** Gói, số dư và số ảnh của nhiều khách, cho danh sách khách hàng. */
export async function customerQuotas(db: Database, mode: CrmMode, customers: AccessRow[], at = new Date()): Promise<Map<string, CustomerQuota>> {
  const access = await accessFor(db, mode, customers, at)
  const extra = await extraCredits(db, customers.map(row => row.id))
  const subscriptions = (unit: 'articles' | 'credits') => [...access.values()].flatMap(({ plan }) => plan.kind === unit ? [plan.subscriptionId] : [])
  const grants = new Map([...access].map(([id, value]) => [id, imageGrantOf(mode, value, at)]))
  const monthly = [...grants].flatMap(([id, grant]) => grant.kind === 'quota' && grant.limit !== null && !grant.subscriptionId ? [id] : [])
  const [articles, credits, planImages, monthImages] = await Promise.all([
    totals(db, 'subscription', subscriptions('articles'), 'articles', at), totals(db, 'subscription', subscriptions('credits'), 'credits', at),
    totals(db, 'subscription', subscriptions('articles'), 'images', at), totals(db, 'month', monthly, 'images', at),
  ])
  return new Map([...access].map(([id, { plan }]) => {
    const sum = plan.kind === 'articles' ? articles.get(plan.subscriptionId) : plan.kind === 'credits' ? credits.get(plan.subscriptionId) : undefined
    const grant = grants.get(id)!
    const used = grant.kind === 'quota' ? (grant.subscriptionId ? planImages.get(grant.subscriptionId) : monthImages.get(id)) ?? empty : empty
    return [id, {
      balance: balanceOf(plan, at, sum ?? empty, extra.get(id)!),
      images: grant.kind === 'quota' && grant.limit !== null ? { limit: grant.limit, remaining: left(grant.limit, used.used, used.reserved) / 100 } : null,
    }]
  }))
}

export type SubscriptionState = 'active' | 'upcoming' | 'expired' | 'stopped'

export interface SubscriptionItem {
  id: string
  name: string
  kind: 'articles' | 'credits'
  days: number
  quantity: number
  used: number
  reserved: number
  /** Gói theo số bài: số ảnh của gói và số ảnh đã dùng, đang giữ. */
  imageLimit: number | null
  imagesUsed: number
  startsAt: Date
  endsAt: Date
  state: SubscriptionState
  /** Đang bật tự gia hạn. Chỉ có hiệu lực với lượt cuối cùng của khách. */
  autoRenew: boolean
  /** Chu kỳ do tự gia hạn tạo, không phải người đăng ký. */
  renewed: boolean
  createdBy: string | null
  createdAt: Date
  /** Tiền phải trả cho chu kỳ này. null: chưa đặt giá. */
  priceVnd: number | null
  /** Khách đã trả cho chu kỳ này. */
  paidVnd: number
  /** Đã hoàn lại cho khách, không làm khách nợ lại. */
  refundedVnd: number
}

/** Các lượt đăng ký gói của khách, mới nhất trước. Trả thêm một dòng ngoài `size` để biết còn trang sau. */
export async function customerSubscriptions(db: Database, customerId: string, page = 1, size = 30, at = new Date()): Promise<SubscriptionItem[]> {
  const rows = await db.selectFrom('subscriptions as s').leftJoin('users as u', 'u.id', 's.created_by')
    .select(['s.id', 's.name', 's.kind', 's.days', 's.quantity', 's.price_vnd', 's.image_limit', 's.starts_at', 's.ends_at', 's.stopped_at', 's.auto_renew', 's.renewed_from', 's.created_at', 'u.display_name'])
    .where('s.customer_id', '=', customerId).where(eb => eb.not(unusedRenewal(at))).orderBy('s.starts_at', 'desc').limit(size + 1).offset((page - 1) * size).execute()
  const ids = (kind: string) => rows.filter(row => row.kind === kind).map(row => row.id)
  const [articles, credits, images, paid] = await Promise.all([
    totals(db, 'subscription', ids('articles'), 'articles', at), totals(db, 'subscription', ids('credits'), 'credits', at), totals(db, 'subscription', ids('articles'), 'images', at),
    paidFor(db, rows.map(row => row.id)),
  ])
  return rows.map(row => {
    const sum = (row.kind === 'articles' ? articles : credits).get(row.id) ?? empty
    const image = images.get(row.id) ?? empty
    return {
      id: row.id, name: row.name, kind: row.kind, days: row.days, quantity: row.quantity, used: sum.used / 100, reserved: sum.reserved / 100,
      imageLimit: row.image_limit, imagesUsed: (image.used + image.reserved) / 100, startsAt: row.starts_at, endsAt: row.ends_at,
      state: row.stopped_at ? 'stopped' : row.starts_at > at ? 'upcoming' : row.ends_at > at ? 'active' : 'expired',
      autoRenew: row.auto_renew === 1, renewed: row.renewed_from !== null, createdBy: row.display_name, createdAt: row.created_at,
      priceVnd: row.price_vnd === null ? null : Number(row.price_vnd), paidVnd: paid.get(row.id)!.paid, refundedVnd: paid.get(row.id)!.refunded,
    }
  })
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
  /** Phần của amount lấy từ Credit mua thêm. */
  extraAmount: string
  heldAmount: string | null
  actualVnd: string | null
  reportedVnd: string | null
  /** Số Credit hệ thống tính được khi chuyển sang chờ đối soát. */
  reportedCredits: string | null
  /** Giá Credit chốt lúc nhận bài. */
  prices: CreditPrices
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
    .select(['q.id', 'q.job_id', 'q.quota_day', 'q.quota_mode', 'q.charge_key', 'q.amount', 'q.extra_amount', 'q.held_amount', 'q.actual_vnd',
      'q.reported_vnd', 'q.reported_credits', 'q.token_credit_price', 'q.image_credit_price', 'q.status', 'q.pending_reason', 'q.reconciled', 'q.created_at', 'j.keyword', 's.name as site_name'])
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
      chargeKey: row.charge_key, amount: trim(row.amount, 2)!, extraAmount: trim(row.extra_amount, 2)!, heldAmount: trim(row.held_amount, 2), actualVnd: trim(row.actual_vnd, 8),
      reportedVnd: trim(row.reported_vnd, 8), reportedCredits: trim(row.reported_credits, 2),
      prices: { token: creditPriceText(row.token_credit_price), image: creditPriceText(row.image_credit_price) }, status: row.pending_reason ? 'pending' : row.status, pendingReason: row.pending_reason,
      reconciled: row.reconciled === 1, createdAt: row.created_at,
    })),
    nextCursor: rows.length > limit ? encodeCursor(page.at(-1)!.created_at, page.at(-1)!.id) : null,
  }
}
