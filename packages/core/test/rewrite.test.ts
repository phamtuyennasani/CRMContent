import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { setCreditPrice } from '../src/ai/credits.ts'
import { cancelJob, createJob, type Actor, type CreateJobInput } from '../src/jobs/create.ts'
import { jobCostVnd, jobReportCostVnd } from '../src/jobs/cost.ts'
import { deleteJob, quoteRewrite, rewriteJob } from '../src/jobs/manage.ts'
import { reconcileCredits } from '../src/customers/quota.ts'
import { addCreditTopup } from '../src/customers/topups.ts'
import { customerWithPackage, registerPackage } from './subscription-fixture.ts'

describeDb('Viết lại và thử lại bài viết', () => {
  let db: Database
  let customerId: string
  let customer: Actor
  const admin: Actor = { role: 'admin', mode: 'company', customerId: null }
  const siteId = randomUUID()
  const base: CreateJobInput = { siteId, keyword: 'Đàn guitar', length: 1000, autoDeliver: false, key: { source: 'service' } }
  const row = (id: string) => db.selectFrom('jobs').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
  const charges = (id: string) => db.selectFrom('quota_reservations').selectAll().where('job_id', '=', id).execute()
  async function finish(id: string, status: 'ready' | 'failed' = 'ready') {
    await db.updateTable('jobs').set({ status, completed_at: new Date() }).where('id', '=', id).execute()
    await db.updateTable('quota_reservations').set({ status: status === 'ready' ? 'used' : 'released' }).where('job_id', '=', id).execute()
  }

  beforeEach(async () => {
    db = (await freshDatabase()).db
    for (const purpose of ['text', 'image'] as const) {
      await db.insertInto('ai_providers').values({
        code: purpose, display_name: purpose, purpose, base_url: 'https://test.invalid', api_key_encrypted: 'fake',
      }).execute()
    }
    for (const code of ['text', 'image', 'other-image']) {
      const purpose = code === 'text' ? 'text' : 'image'
      await db.insertInto('ai_models').values({
        code, purpose, provider_code: purpose, upstream_model: code, display_name: code, is_default: code === 'other-image' ? 0 : 1,
      }).execute()
    }
    customerId = await customerWithPackage(db, { kind: 'articles', quantity: 100, imageLimit: 50, models: ['text'], imageModels: ['image', 'other-image'] })
    customer = { role: 'customer', mode: 'company', customerId }
    await db.insertInto('sites').values({
      id: siteId, customer_id: customerId, domain: 'site.test', name: 'Site',
      webhook_url: 'https://site.test/hook', webhook_secret_encrypted: 'fake',
    }).execute()
    for (const purpose of ['text', 'image'] as const) {
      await db.insertInto('customer_ai_connections').values({
        id: randomUUID(), customer_id: customerId, purpose, model: 'own-' + purpose, name: purpose,
        is_default: 1, base_url: 'https://test.invalid', connection_encrypted: 'fake',
      }).execute()
    }
  })
  afterEach(async () => { await db.destroy() })

  it('giữ nguồn ảnh riêng khi dùng gói viết bài, chặn đổi model ngầm và quản trị dùng key riêng', async () => {
    const { jobId } = await createJob(db, customer, { ...base, generateImages: true, imageSource: 'own' })
    await finish(jobId)
    const quote = await quoteRewrite(db, customer, jobId, true)
    expect(quote).toMatchObject({ ownText: false, ownImage: true, images: 3, imageModel: 'own-image', billing: { articles: true, imageQuota: 0 } })
    await expect(quoteRewrite(db, admin, jobId, true)).rejects.toMatchObject({ code: 'not_allowed' })
    const next = await rewriteJob(db, customer, jobId, { autoDeliver: false, expectedBilling: quote.billing })
    expect(await row(next.jobId)).toMatchObject({ image_provider_code: 'own', image_model_code: 'own-image', source_job_id: jobId })
    expect(await charges(next.jobId)).toMatchObject([{ quota_mode: 'articles' }])
    await db.updateTable('customer_ai_connections').set({ model: 'changed' }).where('purpose', '=', 'image').execute()
    await expect(rewriteJob(db, customer, jobId, { autoDeliver: false })).rejects.toMatchObject({ code: 'conflict' })
    await db.deleteFrom('customer_ai_connections').where('purpose', '=', 'image').execute()
    await expect(quoteRewrite(db, customer, jobId, true)).rejects.toMatchObject({ code: 'not_available' })
    expect((await quoteRewrite(db, customer, jobId, false)).images).toBe(0)
  })

  it('gói theo số bài chỉ dùng được model ảnh đã chọn, gói Credit không cần chọn', async () => {
    const images = { ...base, generateImages: true, imageSource: 'service' as const }
    const allow = (...codes: string[]) => db.updateTable('subscriptions').set({ image_models: JSON.stringify(codes) }).where('customer_id', '=', customerId).execute()
    await allow('other-image')
    await expect(createJob(db, customer, { ...images, imageModel: 'image' })).rejects.toMatchObject({ apiCode: 'model_not_allowed' })
    await expect(createJob(db, customer, { ...images, imageModel: 'missing' })).rejects.toMatchObject({ apiCode: 'model_unavailable' })
    // Không chỉ định thì lấy model được dùng, dù model mặc định của hệ thống là "image".
    expect(await row((await createJob(db, customer, images)).jobId)).toMatchObject({ image_model_code: 'other-image' })
    // Quy tắc áp dụng cả khi chữ dùng key riêng và khi quản trị viết giùm.
    await expect(createJob(db, customer, { ...images, imageModel: 'image', key: { source: 'own' } })).rejects.toMatchObject({ apiCode: 'model_not_allowed' })
    await expect(createJob(db, admin, { ...images, imageModel: 'image' })).rejects.toMatchObject({ apiCode: 'model_not_allowed' })
    await allow()
    await expect(createJob(db, customer, images)).rejects.toMatchObject({ apiCode: 'images_not_allowed' })
    // Key ảnh riêng của khách không bị giới hạn theo gói.
    expect(await row((await createJob(db, customer, { ...images, imageSource: 'own' })).jobId)).toMatchObject({ image_model_code: 'own-image' })

    await registerPackage(db, customerId, { kind: 'credits', quantity: 10000 }, new Date(), 'now')
    await setCreditPrice(db, 'company', 'text', '50')
    await setCreditPrice(db, 'company', 'image', '2')
    expect(await row((await createJob(db, customer, images)).jobId)).toMatchObject({ model_code: 'text', image_model_code: 'image', quota_mode: 'credits' })
  })

  it('chọn không dùng Credit mua thêm: lưu theo bài, viết lại hỏi lại, đối soát cũng không lấy', async () => {
    await setCreditPrice(db, 'company', 'text', '50')
    const { id: subscriptionId } = await registerPackage(db, customerId, { kind: 'credits', quantity: 10000 }, new Date(), 'now')
    const daily = (limit: number) => db.updateTable('subscriptions').set({ daily_limit: limit }).where('id', '=', subscriptionId).execute()
    const first = await createJob(db, customer, { ...base, useExtraCredits: false })
    const [charge] = await charges(first.jobId)
    const hold = Number(charge!.amount)
    expect(await row(first.jobId)).toMatchObject({ use_extra_credits: 0 })
    expect((await quoteRewrite(db, customer, (await finish(first.jobId), first.jobId), false)).extra).toBeNull()

    // Gói vừa đúng một bài mỗi ngày, bài sau phải lấy Credit mua thêm.
    await daily(hold)
    const actorId = randomUUID()
    await db.insertInto('users').values({ id: actorId, role: 'admin', username: 'quan-tri', password_hash: 'x', display_name: 'Quản trị' }).execute()
    await addCreditTopup(db, 'company', customerId, { requestId: randomUUID(), kind: 'add', credits: '100', amountVnd: 0, actorId })
    await expect(createJob(db, customer, { ...base, useExtraCredits: false })).rejects.toThrow(/đã chọn không dùng Credit mua thêm/)
    const quote = await quoteRewrite(db, customer, first.jobId, false)
    expect(quote.extra).toEqual({ hold, use: false })
    await expect(rewriteJob(db, customer, first.jobId, { autoDeliver: false, expectedBilling: quote.billing })).rejects.toMatchObject({ code: 'quota_exhausted' })
    const next = await rewriteJob(db, customer, first.jobId, { autoDeliver: false, expectedBilling: quote.billing, useExtraCredits: true })
    expect(await row(next.jobId)).toMatchObject({ use_extra_credits: 1 })
    expect((await charges(next.jobId)).map(item => Number(item.extra_amount))).toEqual([hold])

    // Đối soát vượt khoản giữ: bài đã tắt không được trừ vào Credit mua thêm.
    await db.updateTable('quota_reservations').set({ status: 'reserved', pending_reason: 'over_budget' }).execute()
    await expect(reconcileCredits(db, 'company', charge!.id, String(hold + 1))).rejects.toThrow(/bài này đã chọn không dùng Credit mua thêm/)
    await reconcileCredits(db, 'company', charge!.id, String(hold))
    await reconcileCredits(db, 'company', (await charges(next.jobId))[0]!.id, String(hold + 1))
    expect((await charges(next.jobId)).map(item => Number(item.extra_amount))).toEqual([hold + 1])
  })

  it('key viết riêng giữ đúng model ảnh hệ thống và báo giá chỉ phần ảnh, kiểm tra lại khi gói đổi', async () => {
    await registerPackage(db, customerId, { kind: 'credits', quantity: 10000 }, new Date(), 'now')
    await setCreditPrice(db, 'company', 'other-image', '5')
    const { jobId } = await createJob(db, customer, { ...base, autoDeliver: true, key: { source: 'own' }, generateImages: true,
      images: { cover: false, inline: 2 }, imageSource: 'service', imageModel: 'other-image' })
    await finish(jobId, 'failed')
    const quote = await quoteRewrite(db, customer, jobId, true)
    expect(quote).toMatchObject({ canAutoDeliver: true, ownText: true, ownImage: false, images: 2,
      imageModel: 'other-image', billing: { creditHold: 10, creditValueVnd: 100, articles: false } })
    const options = { autoDeliver: true, expectedBilling: quote.billing }
    const next = await rewriteJob(db, customer, jobId, options)
    expect(await row(next.jobId)).toMatchObject({ image_provider_code: 'image', image_model_code: 'other-image', image_cover: 0,
      inline_images: 2, auto_deliver: 1, key_mode: 'own', retry_of_job_id: jobId })
    expect(await charges(next.jobId)).toMatchObject([{ quota_mode: 'credits', amount: '10.00' }])
    await registerPackage(db, customerId, { kind: 'credits', quantity: 10000, creditValueVnd: 50 }, new Date(), 'now')
    await expect(rewriteJob(db, customer, jobId, options)).rejects.toMatchObject({ code: 'conflict' })
    expect((await quoteRewrite(db, customer, jobId, false)).billing.creditHold).toBeNull()
  })

  it('thử lại bản dịch đã hủy giữ nguồn dịch, liên kết, nghiên cứu, từ khóa và danh sách loại trừ', async () => {
    const original = await createJob(db, admin, base)
    await finish(original.jobId)
    const language = { languages: { source: 'vi', targets: ['en'] }, articleRef: null,
      translationOfJobId: original.jobId, translationSource: { Title: 'Đàn guitar', Content: '<p>Học chơi đàn.</p>' } }
    const first = await createJob(db, admin, { ...base, instructions: 'Dịch sát nghĩa', locale: 'en' }, new Date(),
      { language, useResearch: true, excludeContentIds: ['a', 'b'] })
    const brief = { related: ['guitar'] }
    await db.updateTable('job_inputs').set({ keyword_brief: JSON.stringify(brief) }).where('job_id', '=', first.jobId).execute()
    await cancelJob(db, admin, first.jobId)
    const next = await rewriteJob(db, admin, first.jobId, { autoDeliver: false })
    expect(await row(next.jobId)).toMatchObject({ is_translation: 1, translation_of_job_id: original.jobId,
      retry_of_job_id: first.jobId, use_research: 1, locale: 'en', group_id: (await row(original.jobId)).group_id })
    expect(await db.selectFrom('job_inputs').selectAll().where('job_id', '=', next.jobId).executeTakeFirst()).toMatchObject({
      instructions: 'Dịch sát nghĩa', languages: language.languages, translation_source: language.translationSource,
      keyword_brief: brief, exclude_content_ids: ['a', 'b'],
    })
  })

  it('giữ nguồn khi thử lại lần viết lại, chặn xóa nguồn khi đang chờ và báo lỗi nếu thiếu nguồn', async () => {
    const original = await createJob(db, admin, base)
    await finish(original.jobId)
    const first = await rewriteJob(db, admin, original.jobId, { autoDeliver: false })
    await finish(first.jobId, 'failed')
    const next = await rewriteJob(db, admin, first.jobId, { autoDeliver: false })
    expect(await row(next.jobId)).toMatchObject({ mode: 'rewrite', retry_of_job_id: first.jobId, source_job_id: original.jobId })
    await expect(deleteJob(db, admin, original.jobId)).rejects.toMatchObject({ code: 'in_use' })
    await cancelJob(db, admin, next.jobId)
    await deleteJob(db, admin, original.jobId)
    await expect(rewriteJob(db, admin, first.jobId, { autoDeliver: false })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('chi phí hiển thị gồm ảnh tạo lại, đối soát tách riêng từng khoản giữ', async () => {
    const { jobId } = await createJob(db, admin, base)
    const call = { job_id: jobId, key_mode: 'service' as const, provider_code: 'image', model_code: 'image', requested_at: new Date(),
      stage: 'image' as const, cost_source: 'provider' as const, status: 'succeeded' as const }
    await db.insertInto('ai_calls').values([
      { ...call, id: randomUUID(), charge_key: 'article', pricing_snapshot: JSON.stringify({ vndExact: '120.25' }) },
      { ...call, id: randomUUID(), charge_key: 'image:a:1', pricing_snapshot: JSON.stringify({ vndExact: '60.5' }) },
      { ...call, id: randomUUID(), charge_key: 'article', key_mode: 'own', cost_source: null },
    ]).execute()
    expect(await jobCostVnd(db, jobId)).toBe('120.25')
    expect(await jobCostVnd(db, jobId, 'image:a:1')).toBe('60.5')
    expect(await jobReportCostVnd(db, jobId)).toBe('180.75')
  })
})
