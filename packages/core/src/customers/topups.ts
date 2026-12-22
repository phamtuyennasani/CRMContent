import { randomUUID } from 'node:crypto'
import { withTransaction, type Database } from '@crm/db'
import { formatDecimal, parseDecimal } from '../ai/decimal.ts'
import { notFound, requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { maxVnd } from './plan.ts'
import { extraCredits } from './quota.ts'

/**
 * Credit khách mua thêm ngoài gói Theo Credit. Công ty nhận tiền rồi tự cộng, CRM không thu tiền.
 * Không hết hạn theo gói; chỉ dùng khi khách có gói Theo Credit còn hiệu lực mà Credit của gói không đủ (xem reserveQuota).
 */

const maxCredits = 100_000_000
const vietnamese = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 2 })

export interface CreditTopupInput {
  /** Mã của form: gửi lại cùng mã thì không cộng lần nữa. */
  requestId: string
  /** add: khách mua thêm. subtract: trừ bớt khi nhập nhầm hoặc trả lại tiền. */
  kind: 'add' | 'subtract'
  /** Số dương, tối đa 2 chữ số sau dấu phẩy. */
  credits: string
  /** Tiền khách trả, hoặc tiền trả lại khách khi trừ bớt. 0: không có tiền. */
  amountVnd: number
  /** Ghi chú nội bộ. Bắt buộc khi trừ bớt. */
  note?: string | null
  actorId: string
}

export async function addCreditTopup(db: Database, mode: CrmMode, customerId: string, input: CreditTopupInput): Promise<void> {
  requireCompany(mode, 'Credit mua thêm')
  const amount = Number(parseDecimal(input.credits, 2, 9) ?? 0n)
  if (amount <= 0 || amount > maxCredits * 100) {
    throw new UserError('invalid_input', `Số Credit phải lớn hơn 0, tối đa ${vietnamese(maxCredits)} và 2 chữ số sau dấu phẩy.`)
  }
  if (!Number.isSafeInteger(input.amountVnd) || input.amountVnd < 0 || input.amountVnd > maxVnd) {
    throw new UserError('invalid_input', `Số tiền phải là số nguyên từ 0 đến ${vietnamese(maxVnd)} đồng.`)
  }
  const note = input.note?.trim() || null
  if (note && note.length > 500) throw new UserError('invalid_input', 'Ghi chú tối đa 500 ký tự.')
  const subtract = input.kind === 'subtract'
  if (subtract && !note) throw new UserError('invalid_input', 'Ghi chú lý do trừ bớt Credit.')
  if (!/^[0-9a-f-]{36}$/.test(input.requestId)) throw new UserError('invalid_input', 'Tải lại trang rồi thử lại.')
  const sign = subtract ? '-' : ''
  const credits = sign + formatDecimal(BigInt(amount), 2)
  const vnd = input.amountVnd ? sign + input.amountVnd : '0'

  await withTransaction(db, async tx => {
    // Cùng khóa với lúc giữ hạn mức, nên trừ bớt không lấn vào Credit một bài khác vừa giữ.
    const row = await tx.selectFrom('customers').select(['id', 'key_mode', 'quota_mode']).where('id', '=', customerId).forUpdate().executeTakeFirst()
    if (!row) throw notFound('khách hàng')
    const saved = await tx.selectFrom('credit_topups').select(['customer_id', 'credits', 'amount_vnd']).where('request_id', '=', input.requestId).executeTakeFirst()
    if (saved) {
      if (saved.customer_id === customerId && Number(saved.credits) === Number(credits) && Number(saved.amount_vnd) === Number(vnd)) return
      throw new UserError('conflict', 'Lần nhập này đã được lưu với số khác. Tải lại trang rồi nhập lại.')
    }
    if (subtract) {
      const { remaining } = (await extraCredits(tx, [customerId])).get(customerId)!
      if (amount > Math.round(remaining * 100)) {
        throw new UserError('invalid_input', `Số Credit trừ bớt vượt phần chưa dùng. Khách còn ${vietnamese(remaining)} Credit mua thêm.`)
      }
    } else {
      // Gói đang dùng, đang chờ hoặc vừa hết hạn đều được: khách có thể trả tiền trước khi gia hạn.
      const plan = row.key_mode === 'service' && row.quota_mode === 'subscription' ? await tx.selectFrom('subscriptions').select('id')
        .where('customer_id', '=', customerId).where('kind', '=', 'credits').executeTakeFirst() : null
      if (!plan) throw new UserError('not_allowed', 'Credit mua thêm chỉ dùng cho gói Theo Credit. Đăng ký gói Theo Credit cho khách trước khi thêm.')
    }
    await tx.insertInto('credit_topups').values({
      id: randomUUID(), customer_id: customerId, request_id: input.requestId, credits, amount_vnd: vnd, note, created_by: input.actorId,
    }).execute()
  })
}

export interface CreditTopup {
  id: string
  /** Âm khi trừ bớt. */
  credits: number
  amountVnd: number
  note: string | null
  createdBy: string | null
  createdAt: Date
}

/** Lịch sử mua thêm, mới nhất trước. Trả thêm một dòng ngoài `size` để biết còn trang sau. */
export async function creditTopups(db: Database, customerId: string, page = 1, size = 30): Promise<CreditTopup[]> {
  const rows = await db.selectFrom('credit_topups as t').leftJoin('users as u', 'u.id', 't.created_by')
    .select(['t.id', 't.credits', 't.amount_vnd', 't.note', 't.created_at', 'u.display_name'])
    .where('t.customer_id', '=', customerId).orderBy('t.created_at', 'desc').orderBy('t.id', 'desc')
    .limit(size + 1).offset((page - 1) * size).execute()
  return rows.map(row => ({
    id: row.id, credits: Number(row.credits), amountVnd: Number(row.amount_vnd), note: row.note, createdBy: row.display_name, createdAt: row.created_at,
  }))
}
