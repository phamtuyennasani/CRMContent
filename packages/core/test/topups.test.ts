import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, expect, it } from 'vitest'
import { sql, withTransaction, type Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { deleteCustomer, getCustomer, listCustomers, updateCustomer } from '../src/customers/customers.ts'
import { customerBalance, quotaHistory, reconcileCredits, releaseQuota, reserveQuota, settleCredits, type ReserveInput } from '../src/customers/quota.ts'
import { addCreditTopup, creditTopups, type CreditTopupInput } from '../src/customers/topups.ts'
import { usageFor, widgetQuota } from '../src/public/writing.ts'
import { customerWithPackage, registerPackage, type PackageFixture } from './subscription-fixture.ts'

describeDb('Credit mua thêm', () => {
  let db: Database
  let id: string
  const actorId = randomUUID()
  const terms = { maxLength: null, startsAt: null, endsAt: null }
  const plan: PackageFixture = { kind: 'credits', dailyLimit: 20, quantity: 30, creditValueVnd: 1000 }
  const now = new Date('2026-12-15T03:00:00Z')
  /** Trong thời hạn của gói gia hạn, gói đầu hết hạn 14/01. */
  const renewed = new Date('2027-01-20T03:00:00Z')

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await db.insertInto('users').values({ id: actorId, role: 'admin', username: 'quan-tri', password_hash: 'x', display_name: 'Quản trị' }).execute()
    id = await customerWithPackage(db, plan, now)
  })
  afterAll(async () => { await db?.destroy() })

  const add = (credits: string, over: Partial<CreditTopupInput> = {}) =>
    addCreditTopup(db, 'company', id, { requestId: randomUUID(), kind: 'add', credits, amountVnd: 0, actorId, ...over })
  const reserve = (jobId: string, amount: string, over: Partial<ReserveInput> = {}) => withTransaction(db, tx => reserveQuota(tx, {
    customerId: id, jobId, when: now, keyMode: 'service', credit: { amount, prices: { token: '50', image: null } }, ...over,
  }))
  /** Viết xong, dùng đúng số Credit này (50 Credit cho 1 triệu token). */
  const settle = (jobId: string, credits: number) => withTransaction(db, async tx => {
    await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(tx)
    await tx.insertInto('ai_calls').values({
      id: randomUUID(), job_id: jobId, status: 'succeeded', key_mode: 'service', provider_code: 'p', model_code: 'gpt', stage: 'draft',
      cost_source: 'pending', requested_at: now, input_tokens: credits * 20_000, output_tokens: 0,
    }).execute()
    await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(tx)
    return settleCredits(tx, jobId, 0)
  })
  const balance = async (at = now) => {
    const { day, total, extra, available } = await customerBalance(db, id, at)
    return { day: day!.remaining, total: total!.remaining, extra: extra.remaining, held: extra.reserved, available }
  }

  it('dùng Credit của gói trước, thiếu mới lấy Credit mua thêm, phần dư hoàn vào Credit mua thêm trước', async () => {
    await add('50', { amountVnd: 50_000 })
    expect(await balance()).toEqual({ day: 20, total: 30, extra: 50, held: 0, available: 70 })
    // Gói còn đủ trong ngày: không đụng tới Credit mua thêm.
    expect(await reserve('a', '14')).toMatchObject({ amount: '14', extra: '0' })
    // Gói còn 6 trong ngày, bài cần 10.
    expect(await reserve('b', '10')).toMatchObject({ amount: '10', extra: '4' })
    expect(await balance()).toEqual({ day: 0, total: 10, extra: 46, held: 4, available: 46 })
    // Dùng 7: gói 6, mua thêm 1, hoàn 3 vào Credit mua thêm.
    expect(await settle('b', 7)).toBe('settled')
    expect(await balance()).toEqual({ day: 0, total: 10, extra: 49, held: 0, available: 49 })
    expect((await quotaHistory(db, id)).items.find(item => item.jobId === 'b')).toMatchObject({ amount: '7', extraAmount: '1', heldAmount: '10', status: 'used' })
    // Dùng ít hơn phần của gói: hoàn đủ Credit mua thêm.
    await settle('a', 14)
    await reserve('c', '5')
    await settle('c', 0.5)
    expect(await balance()).toMatchObject({ day: 0, total: 10, extra: 48.5 })
    // Hủy bài: hoàn nguyên khoản giữ.
    await reserve('d', '8')
    expect(await balance()).toMatchObject({ extra: 40.5, held: 8 })
    await withTransaction(db, tx => releaseQuota(tx, 'd'))
    expect(await balance()).toMatchObject({ day: 0, total: 10, extra: 48.5, held: 0 })
  })

  it('gia hạn gói có hạn mức mới, Credit mua thêm giữ nguyên và không tính vào hạn mức gói', async () => {
    await add('100')
    await reserve('a', '60')
    await settle('a', 60)
    expect(await balance()).toEqual({ day: 0, total: 10, extra: 60, held: 0, available: 60 })
    await expect(reserve('b', '20', { when: renewed })).rejects.toThrow(/thời hạn gói/)
    await registerPackage(db, id, plan, now, 'after')
    expect(await balance(renewed)).toEqual({ day: 20, total: 30, extra: 60, held: 0, available: 80 })
    // Bài hẹn vào thời gian của gói nào dùng hạn mức của gói đó.
    expect(await reserve('b', '20', { when: renewed })).toMatchObject({ extra: '0' })
  })

  it('hết cả hai thì từ chối và nói còn bao nhiêu; giữ song song không vượt số đã mua', async () => {
    await expect(reserve('x', '25')).rejects.toThrow('Không đủ Credit hôm nay. Bài này cần tạm giữ 25 Credit, hiện còn dùng được 20. Liên hệ công ty để mua thêm Credit.')
    await add('12,5')
    await expect(reserve('x', '33')).rejects.toThrow(/hiện còn dùng được 32,5/)
    const results = await Promise.allSettled(Array.from({ length: 12 }, (_, i) => reserve(`p${i}`, '5')))
    // Gói đủ 4 bài trong ngày, mua thêm đủ 2 bài.
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(6)
    expect(await balance()).toEqual({ day: 0, total: 10, extra: 2.5, held: 10, available: 2.5 })
  })

  it('đối soát vượt khoản giữ lấy từ Credit mua thêm khi gói không đủ', async () => {
    await add('10')
    await reserve('a', '20')
    expect(await settle('a', 26)).toBe('pending')
    const [pending] = (await quotaHistory(db, id, { pendingOnly: true })).items
    await expect(reconcileCredits(db, 'company', pending!.id, '31')).rejects.toMatchObject({ code: 'quota_exhausted' })
    await reconcileCredits(db, 'company', pending!.id, '26')
    expect(await balance()).toEqual({ day: 0, total: 10, extra: 4, held: 0, available: 4 })
    expect((await quotaHistory(db, id)).items[0]).toMatchObject({ amount: '26', extraAmount: '6', heldAmount: '20', reconciled: true })
  })

  it('tắt Credit mua thêm: chỉ dùng Credit của gói, thiếu thì từ chối và không đụng số dư', async () => {
    await add('50')
    expect(await reserve('a', '14', { useExtra: false })).toMatchObject({ amount: '14', extra: '0' })
    await expect(reserve('b', '10', { useExtra: false })).rejects
      .toThrow('Không đủ Credit hôm nay. Bài này cần tạm giữ 10 Credit, gói còn 6. Bài này đã chọn không dùng Credit mua thêm.')
    expect(await balance()).toEqual({ day: 6, total: 16, extra: 50, held: 0, available: 56 })
    // Để trống hoặc bật thì vẫn lấy như trước.
    expect(await reserve('b', '10', { useExtra: true })).toMatchObject({ extra: '4' })
  })

  it('cộng một lần khi gửi lại, trừ bớt không quá phần chưa dùng, lưu người nhập', async () => {
    const requestId = randomUUID()
    await add('40', { requestId, amountVnd: 40_000, note: ' Chuyển khoản 15/12 ' })
    await add('40', { requestId, amountVnd: 40_000 })
    await expect(add('41', { requestId, amountVnd: 40_000 })).rejects.toMatchObject({ code: 'conflict' })
    await reserve('a', '30')
    await expect(add('31', { kind: 'subtract', note: 'Nhập nhầm' })).rejects.toThrow(/Khách còn 30 Credit mua thêm/)
    await expect(add('5', { kind: 'subtract' })).rejects.toThrow(/lý do/)
    await add('5', { kind: 'subtract', amountVnd: 5_000, note: 'Nhập nhầm' })
    expect(await balance()).toMatchObject({ extra: 25, held: 10 })
    const rows = await creditTopups(db, id)
    expect(rows).toHaveLength(2)
    expect(rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ credits: 40, amountVnd: 40_000, note: 'Chuyển khoản 15/12', createdBy: 'Quản trị' }),
      expect.objectContaining({ credits: -5, amountVnd: -5_000, note: 'Nhập nhầm' }),
    ]))
    expect(await creditTopups(db, id, 2, 1)).toHaveLength(1)
  })

  it('từ chối số sai, chế độ single và gói không theo Credit; đổi gói vẫn giữ số dư', async () => {
    for (const credits of ['0', '-1', 'abc', '1.234', '100000001', '']) await expect(add(credits)).rejects.toMatchObject({ code: 'invalid_input' })
    for (const amountVnd of [-1, 1.5, NaN, 100_000_000_001]) await expect(add('1', { amountVnd })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(addCreditTopup(db, 'single', id, { requestId: randomUUID(), kind: 'add', credits: '1', amountVnd: 0, actorId })).rejects.toMatchObject({ code: 'not_available' })
    await add('10')
    await updateCustomer(db, 'company', id, { name: 'Khách', access: { kind: 'unlimited', ...terms } })
    await expect(add('10')).rejects.toMatchObject({ code: 'not_allowed' })
    expect(await customerBalance(db, id, now)).toMatchObject({ unit: null, available: null, extra: { remaining: 10 } })
    // Gói hết hạn: Credit vẫn còn nhưng phải gia hạn mới dùng được.
    await updateCustomer(db, 'company', id, { name: 'Khách', access: { kind: 'subscription' } })
    await expect(reserve('x', '1', { when: renewed })).rejects.toThrow(/thời hạn gói/)
    expect(await customerBalance(db, id, renewed)).toMatchObject({ active: false, available: 0, extra: { remaining: 10 } })
  })

  it('hiện ở danh sách, chi tiết, API và widget; xóa khách thì xóa theo', async () => {
    await add('10')
    expect((await listCustomers(db, 'company')).items[0]).toMatchObject({ balance: { extra: { remaining: 10 } } })
    expect((await getCustomer(db, 'company', id)).balance.extra).toEqual({ bought: 10, used: 0, reserved: 0, remaining: 10 })
    expect(await widgetQuota(db, id, false)).toMatchObject({ credits: { today: 20, month: 30, extra: 10, ends_at: new Date('2027-01-14T03:00:00Z') } })
    expect(await usageFor(db, id, now, [])).toMatchObject({ extra: { reserved: 0, remaining: 10 }, month: { remaining: 30 } })
    await updateCustomer(db, 'company', id, { name: 'Khách', access: { kind: 'unlimited', ...terms } })
    expect(await usageFor(db, id, now, [])).not.toHaveProperty('extra')
    await deleteCustomer(db, 'company', id)
    // Số tiền đã bán được giữ cho báo cáo doanh thu, không còn gắn với khách nào.
    expect(await db.selectFrom('credit_topups').select('customer_id').distinct().execute()).toEqual([{ customer_id: null }])
  })
})
