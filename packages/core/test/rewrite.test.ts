import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { addPrice } from '../src/ai/pricing.ts'
import { createCustomer } from '../src/customers/customers.ts'
import { cancelJob, createJob, type Actor, type CreateJobInput } from '../src/jobs/create.ts'
import { jobCostVnd, jobReportCostVnd } from '../src/jobs/cost.ts'
import { deleteJob, quoteRewrite, rewriteJob } from '../src/jobs/manage.ts'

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
    customerId = await createCustomer(db, 'company', {
      name: 'Khách', allowImages: true, imageMonthlyLimit: 50,
      plan: { kind: 'articles', models: ['text'], dailyLimit: 10, monthlyLimit: 100, maxLength: null, startsAt: null, endsAt: null },
    })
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

  it('key viết riêng giữ đúng model ảnh hệ thống và báo giá chỉ phần ảnh, kiểm tra lại khi gói đổi', async () => {
    await db.updateTable('customers').set({ quota_mode: 'credits', credit_value_vnd: 100, daily_limit: 1000, monthly_limit: 10000 }).where('id', '=', customerId).execute()
    await addPrice(db, 'company', { modelCode: 'other-image', effectiveAt: new Date(Date.now() - 86_400_000),
      mode: 'image', currency: 'VND', imagePrice: '500', usdToVnd: '26000' })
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
    await db.updateTable('customers').set({ credit_value_vnd: 50 }).where('id', '=', customerId).execute()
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
