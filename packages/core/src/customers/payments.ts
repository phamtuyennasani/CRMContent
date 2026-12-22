import { randomUUID } from 'node:crypto'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import { notFound, requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { dateValue, dayOf, vietnamDay } from './period.ts'
import { integer, maxVnd } from './plan.ts'

/**
 * Tiền công ty đã nhận cho từng chu kỳ của gói. CRM không thu tiền, chỉ ghi lại để biết ai còn nợ và tính lãi lỗ.
 * Còn nợ không chặn khách viết bài và không dừng tự gia hạn; công ty tự quyết định dừng gói.
 */

const vietnamese = (value: number) => value.toLocaleString('vi-VN')

export type PaymentKind = 'receive' | 'refund' | 'correction'

export interface Paid {
  /** Khách đã trả, sau khi trừ các lần sửa nhập nhầm. So với giá để biết còn nợ. */
  paid: number
  /** Đã hoàn lại cho khách. Không làm khách nợ lại. */
  refunded: number
}

const unpaid: Paid = { paid: 0, refunded: 0 }

/** Tiền đã nhận và đã hoàn của từng lượt đăng ký. Lượt chưa có lần nào thì là 0. */
export async function paidFor(db: Database | Tx, subscriptionIds: string[]): Promise<Map<string, Paid>> {
  const result = new Map(subscriptionIds.map(id => [id, unpaid]))
  if (!subscriptionIds.length) return result
  const rows = await db.selectFrom('subscription_payments').select(['subscription_id',
    sql<string>`SUM(IF(kind = 'refund', 0, amount_vnd))`.as('paid'), sql<string>`SUM(IF(kind = 'refund', -amount_vnd, 0))`.as('refunded')])
    .where('subscription_id', 'in', subscriptionIds).groupBy('subscription_id').execute()
  for (const row of rows) result.set(row.subscription_id!, { paid: Number(row.paid), refunded: Number(row.refunded) })
  return result
}

interface Receipt {
  requestId: string
  customerId: string
  subscriptionId: string
  kind: PaymentKind
  /** Dương khi nhận tiền, âm trong các trường hợp còn lại. */
  amountVnd: number
  note: string | null
  actorId: string | null
}

/** Ghi một lần nhận, hoàn tiền hoặc sửa; dòng khách hàng phải đang được khóa. */
export async function receivePayment(tx: Tx, input: Receipt, now: Date, paidOn = vietnamDay(now)): Promise<void> {
  await tx.insertInto('subscription_payments').values({
    id: randomUUID(), customer_id: input.customerId, subscription_id: input.subscriptionId, request_id: input.requestId,
    kind: input.kind, amount_vnd: String(input.amountVnd), paid_on: dateValue(paidOn), note: input.note, created_by: input.actorId, created_at: now,
  }).execute()
}

export interface PaymentInput {
  /** Mã của form: gửi lại cùng mã thì không ghi lần nữa. */
  requestId: string
  subscriptionId: string
  /** receive: nhận tiền. refund: hoàn tiền cho khách, khách không nợ lại. correction: sửa lần nhập nhầm, khách vẫn phải trả khoản đó. */
  kind: PaymentKind
  /** Tiền khách phải trả cho chu kỳ này. null: chưa đặt giá. Chỉ dùng khi nhận tiền. */
  priceVnd: number | null
  /** 0: chỉ sửa giá, chưa nhận tiền. */
  amountVnd: number
  /** Ngày nhận tiền, "YYYY-MM-DD" theo giờ Việt Nam. */
  paidOn: string
  /** Ghi chú nội bộ. Bắt buộc khi hoàn tiền hoặc sửa nhập nhầm. */
  note?: string | null
  actorId: string
}

/** Ghi nhận tiền của một chu kỳ, có thể sửa giá phải trả của chính chu kỳ đó. Các chu kỳ tự gia hạn sau giữ giá đã sửa. */
export async function recordPayment(db: Database, mode: CrmMode, customerId: string, input: PaymentInput, now = new Date()): Promise<void> {
  requireCompany(mode, 'Thanh toán gói')
  if (!/^[0-9a-f-]{36}$/.test(input.requestId)) throw new UserError('invalid_input', 'Tải lại trang rồi thử lại.')
  const { kind } = input
  const receive = kind === 'receive'
  const action = kind === 'refund' ? 'hoàn' : 'sửa'
  const amount = integer(input.amountVnd, 'Số tiền', maxVnd, 0)
  const price = input.priceVnd === null ? null : integer(input.priceVnd, 'Giá phải trả', maxVnd, 0)
  const note = input.note?.trim() || null
  if (note && note.length > 500) throw new UserError('invalid_input', 'Ghi chú tối đa 500 ký tự.')
  if (!receive && !amount) throw new UserError('invalid_input', `Số tiền ${action} phải lớn hơn 0.`)
  if (!receive && !note) throw new UserError('invalid_input', `Ghi chú lý do ${action === 'hoàn' ? 'hoàn tiền' : 'sửa'}.`)
  const paidOn = input.paidOn
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidOn) || Number.isNaN(Date.parse(paidOn)) || dayOf(dateValue(paidOn)) !== paidOn || paidOn < '2000-01-01') throw new UserError('invalid_input', 'Ngày nhận tiền không hợp lệ.')
  if (paidOn > vietnamDay(now)) throw new UserError('invalid_input', 'Ngày nhận tiền không được sau hôm nay.')

  await withTransaction(db, async tx => {
    const customer = await tx.selectFrom('customers').select('id').where('id', '=', customerId).forUpdate().executeTakeFirst()
    if (!customer) throw notFound('khách hàng')
    const signed = receive ? amount : -amount
    const saved = await tx.selectFrom('subscription_payments').select(['subscription_id', 'kind', 'amount_vnd']).where('request_id', '=', input.requestId).executeTakeFirst()
    if (saved) {
      if (saved.subscription_id === input.subscriptionId && saved.kind === kind && Number(saved.amount_vnd) === signed) return
      throw new UserError('conflict', 'Lần nhập này đã được lưu với số khác. Tải lại trang rồi nhập lại.')
    }
    const row = await tx.selectFrom('subscriptions').select(['id', 'price_vnd', 'starts_at', 'renewed_from'])
      .where('id', '=', input.subscriptionId).where('customer_id', '=', customerId).executeTakeFirst()
    if (!row) throw notFound('gói đã đăng ký')
    // Chu kỳ tạo trước cho bài hẹn sẽ mất khi hủy các bài đó, nên chưa nhận tiền ở đây.
    if (row.renewed_from && row.starts_at > now) throw new UserError('conflict', 'Chu kỳ tự gia hạn này chưa bắt đầu, chưa ghi nhận tiền được.')
    const { paid, refunded } = (await paidFor(tx, [row.id])).get(row.id)!
    if (receive && amount && price === null) throw new UserError('invalid_input', 'Nhập giá phải trả của chu kỳ này.')
    // Tiền đã hoàn rồi thì không hoàn hoặc sửa thêm lần nữa.
    const held = paid - refunded
    if (!receive) {
      if (amount > held) throw new UserError('invalid_input', `Số tiền ${action} vượt số đang giữ. Chu kỳ này còn giữ ${vietnamese(held)} đồng của khách.`)
    } else {
      if ((price ?? 0) < held) throw new UserError('invalid_input', `Giá phải trả không được thấp hơn ${vietnamese(held)} đồng đang giữ của khách. Ghi hoàn tiền trước.`)
      if (amount && paid + amount > price!) throw new UserError('invalid_input', `Số tiền nhận vượt phần còn phải trả. Khách còn phải trả ${vietnamese(Math.max(0, price! - paid))} đồng.`)
      if (!amount && price === (row.price_vnd === null ? null : Number(row.price_vnd))) throw new UserError('invalid_input', 'Số tiền phải lớn hơn 0.')
      await tx.updateTable('subscriptions').set({ price_vnd: price === null ? null : String(price) }).where('id', '=', row.id).execute()
    }
    if (amount) await receivePayment(tx, { ...input, customerId, amountVnd: signed, note }, now, paidOn)
  })
}

export interface Payment {
  id: string
  packageName: string
  kind: PaymentKind
  /** Âm khi hoàn tiền hoặc sửa nhập nhầm. */
  amountVnd: number
  /** "YYYY-MM-DD". */
  paidOn: string
  note: string | null
  createdBy: string | null
}

/** Các lần nhận và hoàn tiền của khách, mới nhất trước. */
export async function customerPayments(db: Database, customerId: string, limit = 50): Promise<Payment[]> {
  const rows = await db.selectFrom('subscription_payments as p').leftJoin('subscriptions as s', 's.id', 'p.subscription_id').leftJoin('users as u', 'u.id', 'p.created_by')
    .select(['p.id', 's.name', 'p.kind', 'p.amount_vnd', 'p.paid_on', 'p.note', 'u.display_name'])
    .where('p.customer_id', '=', customerId).orderBy('p.paid_on', 'desc').orderBy('p.created_at', 'desc').orderBy('p.id').limit(limit).execute()
  return rows.map(row => ({ id: row.id, kind: row.kind, packageName: row.name ?? 'Gói chờ đã hủy', amountVnd: Number(row.amount_vnd), paidOn: dayOf(row.paid_on), note: row.note, createdBy: row.display_name }))
}

export interface Debt { amount: number, cycles: number }

/** Tiền còn phải trả của các chu kỳ đã tới lượt dùng và gói chờ công ty đã đăng ký. Không tính chu kỳ tự gia hạn tạo trước. */
export async function customerDebts(db: Database, options: { customerId?: string } = {}, now = new Date()): Promise<Map<string, Debt>> {
  const paid = db.selectFrom('subscription_payments').select(['subscription_id', eb => eb.fn.sum<string>('amount_vnd').as('total')]).where('kind', '<>', 'refund')
    .$if(options.customerId !== undefined, query => query.where('customer_id', '=', options.customerId!)).groupBy('subscription_id')
  let query = db.selectFrom('subscriptions as s').leftJoin(paid.as('p'), 'p.subscription_id', 's.id')
    .select(['s.customer_id', sql<string>`SUM(s.price_vnd - COALESCE(p.total, 0))`.as('amount'), sql<number>`COUNT(*)`.as('cycles')])
    .where('s.price_vnd', '>', '0').where(sql<boolean>`s.price_vnd > COALESCE(p.total, 0)`)
    .where(eb => eb.or([eb('s.starts_at', '<=', now), eb('s.renewed_from', 'is', null)])).groupBy('s.customer_id')
  if (options.customerId !== undefined) query = query.where('s.customer_id', '=', options.customerId)
  return new Map((await query.execute()).map(row => [row.customer_id, { amount: Number(row.amount), cycles: Number(row.cycles) }]))
}
