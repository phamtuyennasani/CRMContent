import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { sql, type Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { createCustomer, deleteCustomer } from '../src/customers/customers.ts'
import { financeReport, profitOf } from '../src/customers/finance.ts'
import { customerDebts, customerPayments, recordPayment, type PaymentInput } from '../src/customers/payments.ts'
import type { PackageContent } from '../src/customers/plan.ts'
import { customerSubscriptions } from '../src/customers/quota.ts'
import { listPackages, renewSubscriptions, savePackage, stopSubscription, subscribe, type SubscribeInput } from '../src/customers/subscriptions.ts'
import { addCreditTopup } from '../src/customers/topups.ts'

const content: PackageContent = { kind: 'credits', name: 'Credit', days: 30, quantity: 1000, dailyLimit: null, maxLength: null, creditValueVnd: 1000, priceVnd: 500_000 }

describeDb('giá gói, thanh toán và doanh thu', () => {
  let db: Database
  let id: string
  const actorId = randomUUID()
  const now = new Date('2026-12-15T03:00:00Z')
  const after = (days: number) => new Date(now.getTime() + days * 86_400_000)

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await db.insertInto('users').values({ id: actorId, role: 'admin', username: 'quan-tri', password_hash: 'x', display_name: 'Quản trị' }).execute()
    id = await createCustomer(db, 'company', { name: 'Khách', access: { kind: 'subscription' } })
  })
  afterAll(async () => { await db?.destroy() })

  const save = (over: Partial<PackageContent> = {}) => savePackage(db, 'company', null, { ...content, ...over } as PackageContent)
  const register = async (packageId: string, over: Partial<SubscribeInput> = {}, at = now) =>
    (await subscribe(db, 'company', id, { requestId: randomUUID(), packageId, actorId, ...over }, at)).id
  const pay = (subscriptionId: string, over: Partial<PaymentInput> = {}, at = now) =>
    recordPayment(db, 'company', id, { requestId: randomUUID(), subscriptionId, kind: 'receive', priceVnd: 500_000, amountVnd: 500_000, paidOn: '2026-12-15', actorId, ...over }, at)
  const debt = async (at = now) => (await customerDebts(db, { customerId: id }, at)).get(id) ?? null
  const cycle = async (index = 0, at = now) => (await customerSubscriptions(db, id, 1, 30, at))[index]!

  it('giá của gói được chép vào lần đăng ký, sửa giá gói không đổi lần đã đăng ký', async () => {
    await expect(save({ priceVnd: -1 })).rejects.toThrow(/Giá gói/)
    const packageId = await save()
    expect((await listPackages(db, 'company'))[0]).toMatchObject({ content: { priceVnd: 500_000 } })
    await register(packageId)
    await savePackage(db, 'company', packageId, { ...content, priceVnd: 900_000 })
    expect(await cycle()).toMatchObject({ priceVnd: 500_000, paidVnd: 0 })
    expect(await debt()).toEqual({ amount: 500_000, cycles: 1 })
  })

  it('gói chưa đặt giá hoặc miễn phí không tính là còn nợ', async () => {
    await register(await save({ name: 'Cũ', priceVnd: null }))
    expect(await debt()).toBeNull()
    await register(await save({ name: 'Tặng', priceVnd: 0 }), { start: 'now', paid: true })
    expect(await debt()).toBeNull()
    expect(await customerPayments(db, id)).toEqual([])
    await expect(pay((await cycle()).id, { priceVnd: null })).rejects.toThrow(/Nhập giá phải trả/)
  })

  it('đăng ký kèm giá riêng và đã trả đủ; gửi lại form không ghi tiền hai lần', async () => {
    const packageId = await save()
    const requestId = randomUUID()
    await register(packageId, { requestId, priceVnd: 450_000, paid: true })
    await register(packageId, { requestId, priceVnd: 450_000, paid: true })
    expect(await cycle()).toMatchObject({ priceVnd: 450_000, paidVnd: 450_000 })
    expect(await customerPayments(db, id)).toMatchObject([{ amountVnd: 450_000, paidOn: '2026-12-15', packageName: 'Credit', createdBy: 'Quản trị' }])
    expect(await debt()).toBeNull()
  })

  it('trả nhiều lần, không nhận quá số phải trả, hoàn tiền phải có lý do', async () => {
    const sub = await register(await save())
    const requestId = randomUUID()
    await pay(sub, { amountVnd: 200_000, requestId })
    await pay(sub, { amountVnd: 200_000, requestId })
    expect(await debt()).toEqual({ amount: 300_000, cycles: 1 })
    await expect(pay(sub, { amountVnd: 100_000, requestId })).rejects.toMatchObject({ code: 'conflict' })
    await expect(pay(sub, { amountVnd: 300_001 })).rejects.toThrow(/còn phải trả 300.000 đồng/)
    await expect(pay(sub, { amountVnd: 0 })).rejects.toThrow(/lớn hơn 0/)
    await expect(pay(sub, { amountVnd: 1.5 })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(pay(sub, { paidOn: '2026-12-16' })).rejects.toThrow(/sau hôm nay/)
    await expect(pay(sub, { paidOn: '2026-02-30' })).rejects.toThrow(/không hợp lệ/)
    await expect(pay(sub, { kind: 'refund', amountVnd: 100_000 })).rejects.toThrow(/lý do/)
    await expect(pay(sub, { kind: 'refund', amountVnd: 200_001, note: 'Hoàn' })).rejects.toThrow(/còn giữ 200.000 đồng/)
    // Giảm giá chu kỳ này xuống đúng số đã nhận thì hết nợ.
    await expect(pay(sub, { priceVnd: 150_000, amountVnd: 0 })).rejects.toThrow(/không được thấp hơn/)
    await pay(sub, { priceVnd: 200_000, amountVnd: 0 })
    expect(await debt()).toBeNull()
    await pay(sub, { kind: 'refund', amountVnd: 50_000, note: ' Hoàn bớt ', priceVnd: null })
    // Hoàn tiền không làm khách nợ lại. Sửa lần nhập nhầm thì khách vẫn phải trả khoản đó.
    expect(await cycle()).toMatchObject({ priceVnd: 200_000, paidVnd: 200_000, refundedVnd: 50_000 })
    expect(await debt()).toBeNull()
    expect((await customerPayments(db, id)).find(item => item.kind === 'refund')).toMatchObject({ amountVnd: -50_000, note: 'Hoàn bớt' })
    await expect(pay(sub, { kind: 'correction', amountVnd: 150_001, note: 'Nhầm' })).rejects.toThrow(/Số tiền sửa vượt số đang giữ. Chu kỳ này còn giữ 150.000 đồng/)
    await expect(pay(sub, { kind: 'correction', amountVnd: 30_000 })).rejects.toThrow(/lý do sửa/)
    await pay(sub, { kind: 'correction', amountVnd: 30_000, note: 'Nhầm' })
    expect(await cycle()).toMatchObject({ paidVnd: 170_000, refundedVnd: 50_000 })
    expect(await debt()).toEqual({ amount: 30_000, cycles: 1 })
    // Đang giữ 120.000 của khách: hạ được giá tới đúng mức đó.
    await expect(pay(sub, { priceVnd: 119_999, amountVnd: 0 })).rejects.toThrow(/không được thấp hơn 120.000 đồng/)
    await pay(sub, { priceVnd: 120_000, amountVnd: 0 })
    expect(await debt()).toBeNull()
    await expect(recordPayment(db, 'single', id, { requestId: randomUUID(), subscriptionId: sub, kind: 'receive', priceVnd: 1, amountVnd: 1, paidOn: '2026-12-15', actorId })).rejects.toMatchObject({ code: 'not_available' })
    const other = await createCustomer(db, 'company', { name: 'Khác', access: { kind: 'subscription' } })
    await expect(recordPayment(db, 'company', other, { requestId: randomUUID(), subscriptionId: sub, kind: 'receive', priceVnd: 200_000, amountVnd: 50_000, paidOn: '2026-12-15', actorId }, now)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('tự gia hạn: chu kỳ mới giữ giá và bắt đầu ở trạng thái chưa trả, khách vẫn được dùng', async () => {
    await register(await save(), { autoRenew: true, paid: true })
    expect(await debt(after(29))).toBeNull()
    await renewSubscriptions(db, after(31))
    expect(await cycle(0, after(31))).toMatchObject({ priceVnd: 500_000, paidVnd: 0, state: 'active', renewed: true })
    expect(await debt(after(31))).toEqual({ amount: 500_000, cycles: 1 })
    await renewSubscriptions(db, after(61))
    expect(await debt(after(61))).toEqual({ amount: 1_000_000, cycles: 2 })
  })

  it('gói chờ đã nhận tiền phải hoàn trước khi hủy', async () => {
    const packageId = await save()
    await register(packageId, { paid: true })
    const waiting = await register(packageId, { start: 'after', paid: true })
    await expect(stopSubscription(db, 'company', id, waiting, now)).rejects.toMatchObject({ code: 'in_use' })
    await pay(waiting, { kind: 'refund', note: 'Khách đổi ý' })
    await stopSubscription(db, 'company', id, waiting, now)
    // Hai lần ghi vẫn còn trong lịch sử, tổng bằng 0.
    expect((await customerPayments(db, id)).filter(item => item.packageName === 'Gói chờ đã hủy').map(item => item.amountVnd).sort()).toEqual([-500_000, 500_000])
  })

  it('báo cáo tháng: tiền thực nhận trừ chi phí AI, theo giờ Việt Nam; xóa khách vẫn giữ doanh thu', async () => {
    const sub = await register(await save(), { paid: true })
    await addCreditTopup(db, 'company', id, { requestId: randomUUID(), kind: 'add', credits: '10', amountVnd: 100_000, note: 'Chuyển khoản', actorId })
    await db.updateTable('credit_topups').set({ created_at: now }).execute()
    const call = (at: string, vnd: string | null, over: Record<string, unknown> = {}) => db.insertInto('ai_calls').values({
      id: randomUUID(), customer_id: id, status: 'succeeded', key_mode: 'service', provider_code: 'p', model_code: 'gpt', stage: 'draft', requested_at: new Date(at),
      cost_source: vnd === null ? 'pending' : 'provider', pricing_snapshot: vnd === null ? null : JSON.stringify({ vndExact: vnd }), ...over,
    }).execute()
    // 23:30 ngày 30/11 và 00:30 ngày 01/12 giờ Việt Nam.
    await call('2026-11-30T16:30:00Z', '7000.5')
    await call('2026-11-30T17:30:00Z', '1000.25')
    await call('2026-12-15T03:00:00Z', '2000.25')
    await call('2026-12-16T03:00:00Z', null)
    await call('2026-12-16T03:00:00Z', null, { key_mode: 'own', cost_source: null })
    const december = await financeReport(db, 'company', '2026-12', now)
    expect(december.rows).toEqual([{ customerId: id, name: 'Khách', packages: 500_000, topups: 100_000, cost: 3000.5, unpriced: 1, debt: 0 }])
    expect(profitOf(december.total)).toBe(596_999.5)
    expect((await financeReport(db, 'company', '2026-11', now)).total).toMatchObject({ packages: 0, topups: 0, cost: 7000.5, unpriced: 0 })
    await expect(financeReport(db, 'company', '2026-13')).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(financeReport(db, 'single', '2026-12')).rejects.toMatchObject({ code: 'not_available' })

    // Hoàn tiền ở tháng sau trừ vào tháng sau.
    await pay(sub, { kind: 'refund', amountVnd: 100_000, note: 'Hoàn', paidOn: '2027-01-02' }, new Date('2027-01-02T03:00:00Z'))
    expect((await financeReport(db, 'company', '2026-12', now)).total.packages).toBe(500_000)
    expect((await financeReport(db, 'company', '2027-01', now)).total.packages).toBe(-100_000)

    await deleteCustomer(db, 'company', id)
    expect((await financeReport(db, 'company', '2026-12', now)).rows).toEqual([{ customerId: null, name: 'Khách đã xóa', packages: 500_000, topups: 100_000, cost: 3000.5, unpriced: 1, debt: 0 }])
    const notes = await sql<{ n: number }>`SELECT (SELECT COUNT(note) FROM subscription_payments) + (SELECT COUNT(note) FROM credit_topups) AS n`.execute(db)
    expect(Number(notes.rows[0]!.n)).toBe(0)
  })
})
