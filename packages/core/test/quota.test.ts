import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, expect, it, test } from 'vitest'
import { sql, withTransaction, type Database, type DB, type Insertable } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { setCreditPrice, type CreditPrices } from '../src/ai/credits.ts'
import { createCustomer } from '../src/customers/customers.ts'
import type { Access } from '../src/customers/plan.ts'
import {
  creditQuote,
  creditHold, creditsForVnd, customerBalance, finishArticleQuota, imageCreditHold, lengthTier, quotaHistory, reconcileCredits, releaseQuota,
  reserveQuota, settleCredits, type ReserveInput,
} from '../src/customers/quota.ts'
import { customerWithPackage, type PackageFixture } from './subscription-fixture.ts'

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

  const now = new Date('2026-12-15T03:00:00Z')
  /** Khách đăng ký gói lúc `now`. */
  const customer = (content: PackageFixture, at = now) => customerWithPackage(db, content, at)
  const withoutPackage = (access: Access) => createCustomer(db, 'company', { name: `Khách ${Math.random()}`, access })
  let jobSeq = 0
  const reserve = (customerId: string, over: Partial<ReserveInput> = {}) =>
    withTransaction(db, tx => reserveQuota(tx, { customerId, jobId: `job-${++jobSeq}`, when: now, keyMode: 'service', ...over }))

  it('gói theo số bài: hết lượt ngày, hết lượt của gói, theo giờ hẹn', async () => {
    const id = await customer({ kind: 'articles', dailyLimit: 2, quantity: 3, models: ['gpt'] })
    await reserve(id)
    await reserve(id)
    await expect(reserve(id)).rejects.toThrow('Đã hết lượt viết hôm nay.')
    // 23:30 giờ Việt Nam cùng ngày vẫn là hôm nay; 00:30 hôm sau là ngày mới.
    await expect(reserve(id, { when: new Date('2026-12-15T16:30:00Z') })).rejects.toMatchObject({ code: 'quota_exhausted' })
    const next = await reserve(id, { when: new Date('2026-12-15T17:30:00Z') })
    expect(next).toMatchObject({ day: '2026-12-16', unit: 'articles', amount: '1' })
    await expect(reserve(id, { when: new Date('2026-12-16T03:00:00Z') })).rejects.toThrow('Đã hết lượt viết của gói.')
    // Sang tháng mới vẫn là gói đó: không cấp lại.
    await expect(reserve(id, { when: new Date('2027-01-05T03:00:00Z') })).rejects.toThrow('Đã hết lượt viết của gói.')
    const balance = await customerBalance(db, id, now)
    expect(balance.day).toMatchObject({ limit: 2, reserved: 2, remaining: 0 })
    expect(balance.total).toMatchObject({ limit: 3, reserved: 3, remaining: 0, resetsAt: new Date('2027-01-14T03:00:00Z') })
  })

  it('giữ song song không vượt hạn mức', async () => {
    const id = await customer({ kind: 'articles', quantity: 5, models: ['gpt'] })
    const results = await Promise.allSettled(Array.from({ length: 30 }, () => reserve(id)))
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(5)
    expect(await customerBalance(db, id, now)).toMatchObject({ day: null, total: { reserved: 5, remaining: 0 }, available: 0 })
  })

  it('viết xong thì trừ, lỗi thì hoàn, hoàn rồi viết được tiếp', async () => {
    const id = await customer({ kind: 'articles', dailyLimit: 1, quantity: 10, models: ['gpt'] })
    await reserve(id, { jobId: 'a' })
    await withTransaction(db, tx => finishArticleQuota(tx, 'a', 'released'))
    await reserve(id, { jobId: 'b' })
    expect(await withTransaction(db, tx => finishArticleQuota(tx, 'b', 'used'))).toBe(true)
    expect(await withTransaction(db, tx => finishArticleQuota(tx, 'b', 'released'))).toBe(false)
    expect((await customerBalance(db, id, now)).day).toMatchObject({ used: 1, reserved: 0, remaining: 0 })
  })

  it('key riêng, khách Không giới hạn không giữ; chỉ key riêng, chưa có gói và gói hết hạn thì từ chối', async () => {
    const own = await withoutPackage({ kind: 'own' })
    const unlimited = await withoutPackage({ kind: 'unlimited', maxLength: null, startsAt: null, endsAt: null })
    const none = await withoutPackage({ kind: 'subscription' })
    const expired = await customer({ kind: 'articles', quantity: 5, models: ['gpt'] }, new Date('2026-11-15T03:00:00Z'))
    expect(await reserve(own, { keyMode: 'own' })).toBeNull()
    expect(await reserve(unlimited)).toBeNull()
    await expect(reserve(own)).rejects.toMatchObject({ code: 'not_allowed' })
    await expect(reserve(none)).rejects.toThrow('Khách hàng chưa đăng ký gói.')
    // Gói 30 ngày đăng ký lúc 10:00 ngày 15/11 hết hạn đúng 10:00 ngày 15/12.
    await expect(reserve(expired)).rejects.toThrow(/thời hạn gói/)
    expect(await reserve(expired, { when: new Date(now.getTime() - 1) })).not.toBeNull()
    await db.deleteFrom('quota_reservations').execute()
    expect(await db.selectFrom('quota_reservations').select('id').execute()).toEqual([])
  })

  describe_credits()

  function describe_credits() {
    const creditPlan: PackageFixture = { kind: 'credits', dailyLimit: 50, quantity: 500, creditValueVnd: 100 }
    // Model viết 50 Credit cho 1 triệu token, model ảnh 2,5 Credit mỗi ảnh.
    const prices = { token: '50', image: '2.5' }
    const price = async () => {
      await setCreditPrice(db, 'company', 'gpt', prices.token)
      await setCreditPrice(db, 'company', 'img', prices.image)
    }
    type NewCall = Partial<Insertable<DB['ai_calls']>> & Pick<Insertable<DB['ai_calls']>, 'stage'>
    /** Lần gọi AI bằng key hệ thống của một bài. job_id có khóa ngoại nên tạm tắt kiểm tra: test này chỉ xét hạn mức. */
    const record = (jobId: string, ...calls: NewCall[]) => withTransaction(db, async tx => {
      await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(tx)
      await tx.insertInto('ai_calls').values(calls.map(call => ({
        id: randomUUID(), job_id: jobId, status: 'succeeded' as const, key_mode: 'service' as const, provider_code: 'p', model_code: 'gpt',
        cost_source: 'pending' as const, requested_at: now, ...call,
      }))).execute()
      await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(tx)
    })
    const settle = (jobId: string, images = 0) => withTransaction(db, tx => settleCredits(tx, jobId, images))
    const hold = (amount: string, over: Partial<CreditPrices> = {}) => ({ amount, prices: { ...prices, ...over } })

    it('đặt giá Credit: chỉ ở chế độ công ty, phải lớn hơn 0, bỏ được giá', async () => {
      const saved = async () => (await db.selectFrom('ai_models').select('credit_price').where('code', '=', 'gpt').executeTakeFirstOrThrow()).credit_price
      await expect(setCreditPrice(db, 'single', 'gpt', '5')).rejects.toMatchObject({ code: 'not_available' })
      await expect(setCreditPrice(db, 'company', 'missing', '5')).rejects.toMatchObject({ code: 'not_found' })
      for (const value of ['0', '-1', 'abc', '1.23456', '1000000001', '']) {
        await expect(setCreditPrice(db, 'company', 'gpt', value)).rejects.toMatchObject({ code: 'invalid_input' })
      }
      await setCreditPrice(db, 'company', 'gpt', '12,5')
      expect(await saved()).toBe('12.5000')
      await setCreditPrice(db, 'company', 'gpt', null)
      expect(await saved()).toBeNull()
    })

    it('Credit: tính khoản giữ từ giá Credit, model chưa có giá thì từ chối', async () => {
      const text = { maxLength: null, words: 1000, textModel: 'gpt' }
      await expect(creditHold(db, text)).rejects.toMatchObject({ code: 'not_allowed', apiCode: 'credit_price_unavailable' })
      await setCreditPrice(db, 'company', 'gpt', prices.token)
      // Bài 1.000 từ: Out tối đa 7.024 token. Dàn ý 20.480 + 2.048, bài 28.672 + 7.024, 2 lượt sửa 48.576 + 7.024.
      // Tổng 169.424 token × 50 / 1 triệu = 8,47 → 9 Credit.
      expect(await creditHold(db, text)).toEqual({ amount: '9', prices: { token: '50', image: null } })
      await expect(creditHold(db, { ...text, imageModel: 'img' })).rejects.toMatchObject({ apiCode: 'credit_price_unavailable' })
      await price()
      // Có ảnh: thêm lần soạn mô tả ảnh 27.504 + 2.048 token và 3 ảnh × 2,5 = 9,95 + 7,5 → 18 Credit.
      expect(await creditHold(db, { ...text, imageModel: 'img' })).toEqual({ amount: '18', prices })
      expect(await imageCreditHold(db, { imageModel: 'img', images: 3 })).toEqual({ amount: '8', prices: { token: null, image: '2.5' } })
      // Bảng mức giữ có ảnh mà widget nhận phải khớp khoản giữ khi tạo bài có ảnh, để expected_quota không lệch.
      const quote = (await creditQuote(db, { maxLength: null, textModel: 'gpt', imageModel: 'img' }))!
      for (const words of [600, 1000, 1200, 2500]) {
        const tier = quote.credit_holds.find(item => words <= item.through)!
        expect(tier.amount).toBe(Number((await creditHold(db, { ...text, words, imageModel: 'img' })).amount))
      }
    })

    it('Credit: trừ theo token và ảnh thật với giá lúc nhận bài, hoàn phần dư', async () => {
      await price()
      const id = await customer(creditPlan)
      await reserve(id, { jobId: 'c1', credit: await creditHold(db, { maxLength: null, words: 1000, textModel: 'gpt', imageModel: 'img' }) })
      expect((await customerBalance(db, id, now)).day).toMatchObject({ reserved: 18, remaining: 32 })
      // Đổi giá sau khi nhận bài: bài này vẫn tính giá cũ.
      await setCreditPrice(db, 'company', 'gpt', '999')
      await setCreditPrice(db, 'company', 'img', null)
      await record('c1',
        { stage: 'outline', input_tokens: 5000, output_tokens: 1234 },
        { stage: 'draft', input_tokens: 20000, output_tokens: 17000 },
        // Gọi lỗi không báo token, lần gọi bằng key riêng và ảnh lỗi: không tính cho khách.
        { stage: 'seo_repair', status: 'failed', error_code: 'timeout' },
        { stage: 'draft', key_mode: 'own', cost_source: null, input_tokens: 90000, output_tokens: 90000 },
        { stage: 'image' }, { stage: 'image' }, { stage: 'image', status: 'failed' })
      // Nhà cung cấp tạo 2 ảnh nhưng chỉ lưu được 1: trừ 1 ảnh. 43.234 token × 50 / 1 triệu = 2,1617; cộng 2,5.
      expect(await settle('c1', 1)).toBe('settled')
      expect((await customerBalance(db, id, now)).day).toMatchObject({ used: 4.66, reserved: 0, remaining: 45.34 })
      expect((await quotaHistory(db, id)).items[0]).toMatchObject({ status: 'used', amount: '4.66', heldAmount: '18', actualVnd: null })
    })

    it('Credit: chưa gọi AI thì hoàn toàn bộ, có dùng thì trừ tối thiểu 0,01', async () => {
      await price()
      const id = await customer(creditPlan)
      await reserve(id, { jobId: 'z', credit: hold('5') })
      expect(await settle('z')).toBe('settled')
      await reserve(id, { jobId: 't', credit: hold('5') })
      await record('t', { stage: 'outline', input_tokens: 10, output_tokens: 1 })
      expect(await settle('t')).toBe('settled')
      const items = (await quotaHistory(db, id)).items
      expect(items.find(item => item.jobId === 'z')).toMatchObject({ status: 'released', amount: '0' })
      expect(items.find(item => item.jobId === 't')).toMatchObject({ status: 'used', amount: '0.01' })
    })

    it('Credit: thiếu số token hoặc vượt khoản giữ thì chờ đối soát, chốt được một lần', async () => {
      await price()
      const id = await customer(creditPlan)
      await reserve(id, { jobId: 'm', credit: hold('10') })
      await reserve(id, { jobId: 'o', credit: hold('10') })
      await record('m', { stage: 'outline', input_tokens: 20000, output_tokens: 20000 }, { stage: 'draft' })
      await record('o', { stage: 'draft', input_tokens: 400000, output_tokens: 100000 })
      expect(await settle('m')).toBe('pending')
      expect(await settle('o')).toBe('pending')
      expect(await settle('o')).toBe('none')
      expect(await withTransaction(db, tx => releaseQuota(tx, 'o'))).toBe(0)
      const pending = (await quotaHistory(db, id, { pendingOnly: true })).items
      expect(pending.map(item => [item.jobId, item.pendingReason, item.reportedCredits])).toEqual(expect.arrayContaining([['m', 'missing_usage', '2'], ['o', 'over_budget', '25']]))
      // Giữ vẫn tính vào hạn mức khi chờ đối soát.
      expect((await customerBalance(db, id, now)).day?.reserved).toBe(20)

      const over = pending.find(item => item.jobId === 'o')!
      await expect(reconcileCredits(db, 'single', over.id, '25')).rejects.toMatchObject({ code: 'not_available' })
      await expect(reconcileCredits(db, 'company', over.id, '1.234')).rejects.toMatchObject({ code: 'invalid_input' })
      await expect(reconcileCredits(db, 'company', over.id, '90')).rejects.toMatchObject({ code: 'quota_exhausted' })
      await reconcileCredits(db, 'company', over.id, '25')
      await expect(reconcileCredits(db, 'company', over.id, '25')).rejects.toMatchObject({ code: 'conflict' })
      const missing = pending.find(item => item.jobId === 'm')!
      await reconcileCredits(db, 'company', missing.id, '0')
      const items = (await quotaHistory(db, id)).items
      expect(items.find(item => item.jobId === 'o')).toMatchObject({ status: 'used', amount: '25', heldAmount: '10', reconciled: true })
      expect(items.find(item => item.jobId === 'm')).toMatchObject({ status: 'released', amount: '0' })
      expect((await customerBalance(db, id, now)).day).toMatchObject({ used: 25, reserved: 0 })
    })

    it('khoản giữ cũ chưa có giá Credit vẫn chốt theo chi phí đồng', async () => {
      const id = await customer(creditPlan)
      const old = { customer_id: id, quota_mode: 'credits' as const, quota_day: new Date('2026-12-15T00:00:00Z'), amount: '10', credit_value_vnd: 100, usd_to_vnd: '26000' }
      await db.insertInto('quota_reservations').values([{ ...old, id: randomUUID(), job_id: 'old' }, { ...old, id: randomUUID(), job_id: 'old-missing' }]).execute()
      await record('old', { stage: 'draft', input_tokens: 1000, output_tokens: 1000, cost_source: 'provider', cost_usd: '0.0166', pricing_snapshot: JSON.stringify({ vndExact: '432.1' }) })
      await record('old-missing', { stage: 'draft', status: 'failed' })
      expect(await settle('old')).toBe('settled')
      expect(await settle('old-missing')).toBe('pending')
      const items = (await quotaHistory(db, id)).items
      expect(items.find(item => item.jobId === 'old')).toMatchObject({ status: 'used', amount: '4.32', actualVnd: '432.1' })
      expect(items.find(item => item.jobId === 'old-missing')).toMatchObject({ status: 'pending', pendingReason: 'missing_usage', reportedCredits: null })
    })

    it('Credit: không đủ Credit cho khoản giữ', async () => {
      const id = await customer({ ...creditPlan, dailyLimit: 15 })
      await reserve(id, { credit: hold('10') })
      await expect(reserve(id, { credit: hold('10') })).rejects.toThrow(/Không đủ Credit hôm nay/)
      await expect(reserve(id)).rejects.toThrow(/chưa có giá/)
    })
  }

  it('lịch sử phân trang mới nhất trước', async () => {
    const id = await customer({ kind: 'articles', quantity: 10, models: ['gpt'] })
    for (const jobId of ['h1', 'h2', 'h3']) await reserve(id, { jobId })
    const first = await quotaHistory(db, id, { limit: 2 })
    const second = await quotaHistory(db, id, { limit: 2, cursor: first.nextCursor! })
    expect([...first.items, ...second.items].map(item => item.jobId).sort()).toEqual(['h1', 'h2', 'h3'])
    expect(second.nextCursor).toBeNull()
  })
})
