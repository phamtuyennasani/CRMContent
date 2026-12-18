import { afterAll, beforeEach, expect, it, test } from 'vitest'
import { withTransaction, type Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { addPrice } from '../src/ai/pricing.ts'
import { createCustomer } from '../src/customers/customers.ts'
import type { Plan } from '../src/customers/plan.ts'
import {
  creditQuote,
  creditHold, creditsForVnd, customerBalance, finishArticleQuota, lengthTier, quotaHistory, reconcileCredits, releaseQuota,
  reserveQuota, settleCredits, type ReserveInput,
} from '../src/customers/quota.ts'

test('quy đổi đồng sang Credit và bậc độ dài', () => {
  expect(creditsForVnd('0', 1000)).toBe(0)
  expect(creditsForVnd('0.5', 1000)).toBe(1)
  expect(creditsForVnd('12345', 1000)).toBe(1235)
  expect(creditsForVnd('12344.9', 1000)).toBe(1234)
  expect(lengthTier(1234, null)).toBe(1300)
  expect(lengthTier(300, null)).toBe(600)
  expect(lengthTier(2400, 1500)).toBe(1500)
})

describeDb('hạn mức', () => {
  let db: Database
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await db.insertInto('ai_providers').values({ code: 'p', display_name: 'P', base_url: 'https://a.example.com/v1', api_key_encrypted: 'x' }).execute()
    await db.insertInto('ai_providers').values({ code: 'i', purpose: 'image', display_name: 'P', base_url: 'https://i.example.com/v1', api_key_encrypted: 'y' }).execute()
    await db.insertInto('ai_models').values([
      { code: 'gpt', provider_code: 'p', purpose: 'text', upstream_model: 'gpt', display_name: 'GPT' },
      { code: 'img', provider_code: 'i', purpose: 'image', upstream_model: 'img', display_name: 'IMG' },
    ]).execute()
  })
  afterAll(async () => { await db?.destroy() })

  const terms = { maxLength: null, startsAt: null, endsAt: null }
  const customer = (plan: Plan) => createCustomer(db, 'company', { name: `Khách ${Math.random()}`, plan })
  const now = new Date('2026-12-15T03:00:00Z')
  let jobSeq = 0
  const reserve = (customerId: string, over: Partial<ReserveInput> = {}) =>
    withTransaction(db, tx => reserveQuota(tx, { customerId, jobId: `job-${++jobSeq}`, when: now, keyMode: 'service', ...over }))

  it('gói theo số bài: hết lượt ngày, lượt tháng, theo giờ hẹn', async () => {
    const id = await customer({ kind: 'articles', dailyLimit: 2, monthlyLimit: 3, models: ['gpt'], ...terms })
    await reserve(id)
    await reserve(id)
    await expect(reserve(id)).rejects.toThrow('Đã hết lượt viết hôm nay.')
    // 23:30 giờ Việt Nam cùng ngày vẫn là hôm nay; 00:30 hôm sau là ngày mới.
    await expect(reserve(id, { when: new Date('2026-12-15T16:30:00Z') })).rejects.toMatchObject({ code: 'quota_exhausted' })
    const next = await reserve(id, { when: new Date('2026-12-15T17:30:00Z') })
    expect(next).toMatchObject({ day: '2026-12-16', unit: 'articles', amount: '1' })
    await expect(reserve(id, { when: new Date('2026-12-16T03:00:00Z') })).rejects.toThrow('Đã hết lượt viết tháng này.')
    // Bài hẹn sang tháng sau tính vào tháng sau.
    expect(await reserve(id, { when: new Date('2027-01-05T03:00:00Z') })).toMatchObject({ day: '2027-01-05' })
    const balance = await customerBalance(db, id, now)
    expect(balance.day).toMatchObject({ limit: 2, reserved: 2, remaining: 0 })
    expect(balance.month).toMatchObject({ limit: 3, reserved: 3, remaining: 0 })
  })

  it('giữ song song không vượt hạn mức', async () => {
    const id = await customer({ kind: 'articles', dailyLimit: 5, monthlyLimit: 100, models: ['gpt'], ...terms })
    const results = await Promise.allSettled(Array.from({ length: 30 }, () => reserve(id)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(5)
    expect((await customerBalance(db, id, now)).day?.reserved).toBe(5)
  })

  it('viết xong thì trừ, lỗi thì hoàn, hoàn rồi viết được tiếp', async () => {
    const id = await customer({ kind: 'articles', dailyLimit: 1, monthlyLimit: 10, models: ['gpt'], ...terms })
    await reserve(id, { jobId: 'a' })
    await withTransaction(db, tx => finishArticleQuota(tx, 'a', 'released'))
    await reserve(id, { jobId: 'b' })
    expect(await withTransaction(db, tx => finishArticleQuota(tx, 'b', 'used'))).toBe(true)
    expect(await withTransaction(db, tx => finishArticleQuota(tx, 'b', 'released'))).toBe(false)
    expect((await customerBalance(db, id, now)).day).toMatchObject({ used: 1, reserved: 0, remaining: 0 })
  })

  it('key riêng, gói Không giới hạn không giữ; gói chỉ key riêng và gói hết hạn thì từ chối', async () => {
    const own = await customer({ kind: 'own' })
    const unlimited = await customer({ kind: 'unlimited', ...terms })
    const expired = await customer({ kind: 'articles', dailyLimit: 5, monthlyLimit: 5, models: ['gpt'], ...terms, endsAt: new Date('2026-12-01T00:00:00Z') })
    expect(await reserve(own, { keyMode: 'own' })).toBeNull()
    expect(await reserve(unlimited)).toBeNull()
    await expect(reserve(own)).rejects.toMatchObject({ code: 'not_allowed' })
    await expect(reserve(expired)).rejects.toThrow(/thời hạn gói/)
    expect(await db.selectFrom('quota_reservations').select('id').execute()).toEqual([])
  })

  describe_credits()

  function describe_credits() {
    const creditPlan: Plan = { kind: 'credits', dailyLimit: 50, monthlyLimit: 500, creditValueVnd: 100, ...terms }
    const price = async () => {
      await addPrice(db, 'company', { modelCode: 'gpt', effectiveAt: new Date('2026-01-01T00:00:00Z'), mode: 'split', currency: 'VND', inputPrice: '4000', outputPrice: '16000', usdToVnd: '26000' })
      await addPrice(db, 'company', { modelCode: 'img', effectiveAt: new Date('2026-01-01T00:00:00Z'), mode: 'image', currency: 'VND', imagePrice: '1000', usdToVnd: '26000' })
    }

    it('Credit: tính khoản giữ từ bảng giá, model chưa có giá thì từ chối', async () => {
      await expect(creditHold(db, { creditValueVnd: 100, maxLength: null, words: 1000, textModel: 'gpt', at: now })).rejects.toMatchObject({ code: 'not_allowed' })
      await price()
      // Bài 1.000 từ: Out tối đa 7.024 token. Dàn ý 20.480/2.048, bài 28.672/7.024, 2 lượt sửa 48.576/7.024.
      // (20480+28672+2×48576)×4000/1e6 + (2048+3×7024)×16000/1e6 = 584,608 + 369,92 = 954,528 ₫ → 10 Credit.
      expect(await creditHold(db, { creditValueVnd: 100, maxLength: null, words: 1000, textModel: 'gpt', at: now })).toEqual({ amount: '10', usdToVnd: '26000' })
      // Có ảnh: thêm lần soạn mô tả ảnh 27.504/2.048 (110,016 + 32,768 ₫) và 3 ảnh × 1.000 ₫ = 4.097,312 ₫ → 41 Credit.
      expect((await creditHold(db, { creditValueVnd: 100, maxLength: null, words: 1000, textModel: 'gpt', imageModel: 'img', at: now })).amount).toBe('41')
      // Bảng mức giữ có ảnh mà widget nhận phải khớp khoản giữ khi tạo bài có ảnh, để expected_quota không lệch.
      const quote = (await creditQuote(db, { creditValueVnd: 100, maxLength: null, textModel: 'gpt', imageModel: 'img', at: now }))!
      for (const words of [600, 1000, 1200, 2500]) {
        const tier = quote.credit_holds.find(item => words <= item.through)!
        const held = await creditHold(db, { creditValueVnd: 100, maxLength: null, words, textModel: 'gpt', imageModel: 'img', at: now })
        expect(tier.amount).toBe(Number(held.amount))
      }
    })

    it('Credit: trừ theo chi phí thật, hoàn phần dư', async () => {
      await price()
      const id = await customer(creditPlan)
      const hold = await creditHold(db, { creditValueVnd: 100, maxLength: null, words: 1000, textModel: 'gpt', at: now })
      await reserve(id, { jobId: 'c1', credit: hold })
      expect((await customerBalance(db, id, now)).day).toMatchObject({ reserved: 10, remaining: 40 })
      expect(await withTransaction(db, tx => settleCredits(tx, 'c1', '432.1'))).toBe('settled')
      expect((await customerBalance(db, id, now)).day).toMatchObject({ used: 4.32, reserved: 0, remaining: 45.68 })
      const history = await quotaHistory(db, id)
      expect(history.items[0]).toMatchObject({ status: 'used', amount: '4.32', heldAmount: '10', actualVnd: '432.1' })
    })

    it('Credit: thiếu số token hoặc vượt khoản giữ thì chờ đối soát, chốt được một lần', async () => {
      await price()
      const id = await customer(creditPlan)
      const hold = { amount: '10', usdToVnd: '26000' }
      await reserve(id, { jobId: 'm', credit: hold })
      await reserve(id, { jobId: 'o', credit: hold })
      expect(await withTransaction(db, tx => settleCredits(tx, 'm', null))).toBe('pending')
      expect(await withTransaction(db, tx => settleCredits(tx, 'o', '2500'))).toBe('pending')
      expect(await withTransaction(db, tx => settleCredits(tx, 'o', '1'))).toBe('none')
      expect(await withTransaction(db, tx => releaseQuota(tx, 'o'))).toBe(0)
      const pending = (await quotaHistory(db, id, { pendingOnly: true })).items
      expect(pending.map(item => [item.jobId, item.pendingReason])).toEqual(expect.arrayContaining([['m', 'missing_usage'], ['o', 'over_budget']]))
      // Giữ vẫn tính vào hạn mức khi chờ đối soát.
      expect((await customerBalance(db, id, now)).day?.reserved).toBe(20)

      const over = pending.find(item => item.jobId === 'o')!
      await expect(reconcileCredits(db, 'single', over.id, '2500')).rejects.toMatchObject({ code: 'not_available' })
      await expect(reconcileCredits(db, 'company', over.id, '9000')).rejects.toMatchObject({ code: 'quota_exhausted' })
      await reconcileCredits(db, 'company', over.id, '2500')
      await expect(reconcileCredits(db, 'company', over.id, '2500')).rejects.toMatchObject({ code: 'conflict' })
      const missing = pending.find(item => item.jobId === 'm')!
      await reconcileCredits(db, 'company', missing.id, '0')
      const items = (await quotaHistory(db, id)).items
      expect(items.find(item => item.jobId === 'o')).toMatchObject({ status: 'used', amount: '25', heldAmount: '10', reconciled: true })
      expect(items.find(item => item.jobId === 'm')).toMatchObject({ status: 'released', amount: '0' })
      expect((await customerBalance(db, id, now)).day).toMatchObject({ used: 25, reserved: 0 })
    })

    it('Credit: không đủ Credit cho khoản giữ', async () => {
      await price()
      const id = await customer({ ...creditPlan, dailyLimit: 15 } as Plan)
      await reserve(id, { credit: { amount: '10', usdToVnd: '26000' } })
      await expect(reserve(id, { credit: { amount: '10', usdToVnd: '26000' } })).rejects.toThrow(/Không đủ Credit hôm nay/)
      await expect(reserve(id)).rejects.toThrow(/chưa có giá/)
    })
  }

  it('lịch sử phân trang mới nhất trước', async () => {
    const id = await customer({ kind: 'articles', dailyLimit: 10, monthlyLimit: 10, models: ['gpt'], ...terms })
    for (const jobId of ['h1', 'h2', 'h3']) await reserve(id, { jobId })
    const first = await quotaHistory(db, id, { limit: 2 })
    const second = await quotaHistory(db, id, { limit: 2, cursor: first.nextCursor! })
    expect([...first.items, ...second.items].map(item => item.jobId).sort()).toEqual(['h1', 'h2', 'h3'])
    expect(second.nextCursor).toBeNull()
  })
})
