import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../../packages/db/test/helpers.ts'
import { deliveryDescription, quotaText, sendState, source } from '../src/components/articles/format'
import { readProgress } from '../src/server/progress'
import { readArticle, readArticles, type Context } from '../src/server/articles'
import { manageArticles, previewRewrite } from '../src/app/(app)/bai-viet/actions'
import { submitArticle } from '../src/app/(app)/bai-viet/moi/actions'

const fixture = vi.hoisted(() => ({ db: null as Database | null, customerId: '' }))
vi.mock('server-only', () => ({}))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('../src/server/runtime', () => ({ runtime: async () => ({ db: fixture.db }) }))
vi.mock('../src/server/session', () => ({ requirePage: async () => ({
  env: { mode: 'company', encryptionKey: Buffer.alloc(32, 7) }, session: { role: 'customer', customerId: fixture.customerId },
}) }))

it('phân biệt chờ giao, đang gửi, thành công, thất bại, hủy lịch và giữ trong CRM', () => {
  const auto = { autoDeliver: true, publicationCanceled: false, deliveryHistoryRemoved: false, delivery: null }
  expect(deliveryDescription(auto)).toContain('chưa có lượt giao')
  expect(deliveryDescription({ ...auto, delivery: 'pending' })).toContain('chờ gửi')
  expect(deliveryDescription({ ...auto, delivery: 'sending' })).toContain('Đang gửi')
  expect(deliveryDescription({ ...auto, delivery: 'delivered' })).toContain('Đã giao')
  expect(deliveryDescription({ ...auto, delivery: 'failed' })).toContain('thất bại')
  expect(deliveryDescription({ ...auto, publicationCanceled: true })).toContain('hủy')
  expect(deliveryDescription({ ...auto, autoDeliver: false })).toContain('giữ trong CRM')
  expect(source({ mode: 'preview', is_translation: 1, retry_of_job_id: 'job' })).toBe('Bản dịch')
})

describeDb('Hạn mức và trạng thái giao của bài dùng key riêng để viết, key hệ thống tạo ảnh', () => {
  let db: Database
  const id = randomUUID()
  const account = randomUUID()
  const ctx = (customerId: string | null) => ({
    db, actor: { role: customerId ? 'customer' : 'admin', mode: 'company', customerId },
    env: { publicUrl: new URL('https://crm.test') }, companyAdmin: !customerId,
  }) as Context
  beforeEach(async () => {
    db = (await freshDatabase()).db
    fixture.db = db
    fixture.customerId = account
    await db.insertInto('customers').values({ id: account, name: 'A', key_mode: 'service', quota_mode: 'unlimited' }).execute()
    await db.insertInto('sites').values({ id, customer_id: account, name: 'A', domain: 'a.test' }).execute()
    await db.insertInto('article_groups').values({ id, customer_id: account, site_id: id }).execute()
    await db.insertInto('jobs').values({
      id, customer_id: account, site_id: id, group_id: id, mode: 'preview', keyword: 'A', tone: 'a', style: 'b',
      model_code: 'm', provider_code: 'own', key_mode: 'own', target_words: 1000, status: 'ready', auto_deliver: 1,
      generate_images: 1, image_cover: 1, inline_images: 1, image_provider_code: 'p', image_model_code: 'image',
      available_at: new Date(), completed_at: new Date(), client_request_id: id, request_hash: 'hash',
    }).execute()
  })
  afterEach(async () => { await db.destroy() })

  it('hiện đúng khoản giữ, đối soát và phí ảnh cho cả khách và quản trị', async () => {
    const charge = { customer_id: account, job_id: id, quota_day: new Date(), amount: '10.00' }
    await db.insertInto('quota_reservations').values({ ...charge, id, charge_key: 'article', quota_mode: 'credits', credit_value_vnd: 100, usd_to_vnd: '26000' }).execute()
    const progress = () => readProgress(ctx(account), id)
    expect(quotaText(await progress())).toContain('Đang giữ 10 Credit cho ảnh')
    await db.updateTable('quota_reservations').set({ pending_reason: 'missing_usage' }).where('id', '=', id).execute()
    expect(quotaText(await progress())).toContain('Chờ đối soát 10 Credit')
    await db.updateTable('quota_reservations').set({ pending_reason: null, status: 'used', held_amount: '10.00', amount: '8.00' }).where('id', '=', id).execute()
    expect(quotaText(await progress())).toContain('Đã trừ 8 Credit cho ảnh')
    await db.insertInto('ai_calls').values({
      id, customer_id: account, job_id: id, site_id: id, status: 'succeeded', requested_at: new Date(),
      model_code: 'image', provider_code: 'p', key_mode: 'service', stage: 'image', cost_source: 'provider',
      pricing_snapshot: JSON.stringify({ vndExact: '800' }),
    }).execute()
    expect((await readArticles(ctx(null), {}, new Date())).articles[0]?.cost).toBe(800)
    expect((await readArticle(ctx(null), id)).cost).toBe('800')
    expect((await readArticle(ctx(account), id)).cost).toBeNull()
    await db.deleteFrom('quota_reservations').where('id', '=', id).execute()
    await db.insertInto('quota_reservations').values({ ...charge, id, charge_key: 'images', quota_mode: 'images', amount: '2.00' }).execute()
    expect(quotaText(await progress())).toContain('Đang giữ 2 ảnh')
  })

  async function configureSources() {
    await db.updateTable('customers').set({ allow_images: 1, image_monthly_limit: 50 }).where('id', '=', account).execute()
    await db.insertInto('job_inputs').values({ job_id: id, exclude_content_ids: '[]' }).execute()
    await db.insertInto('ai_providers').values({ code: 'p', display_name: 'P', purpose: 'image', base_url: 'https://test.invalid', api_key_encrypted: 'fake' }).execute()
    await db.insertInto('ai_models').values({ code: 'image', purpose: 'image', provider_code: 'p', upstream_model: 'x', display_name: 'X', is_default: 1 }).execute()
    await db.insertInto('customer_ai_connections').values({ id, customer_id: account, purpose: 'text', model: 'm', name: 'M',
      is_default: 1, base_url: 'https://test.invalid', connection_encrypted: 'fake' }).execute()
  }

  it('viết mới bằng key riêng cần xác nhận đúng số ảnh hệ thống sẽ giữ', async () => {
    await configureSources()
    const form = new FormData()
    for (const [k, v] of Object.entries({
      site: id, source: 'saved', model: id, request: randomUUID(), keyword: 'Thử', locale: 'vi', length: '1000',
      imageSource: 'service', imageCover: 'on', image: 'image', plan: 'unlimited',
    })) form.set(k, v)
    expect((await submitArticle(form)).error).toContain('mức tạm giữ')
    form.set('heldImages', '1')
    form.set('extra', 'off')
    const result = await submitArticle(form)
    expect(result.error).toBeUndefined()
    expect(await db.selectFrom('jobs').select('use_extra_credits').where('id', '=', result.id!).executeTakeFirst()).toEqual({ use_extra_credits: 0 })
    expect(quotaText(await readProgress(ctx(account), result.id!))).toContain('Đang giữ 1 ảnh')
  })

  it('thử lại từ CRM cần xác nhận mức giữ, giữ tùy chọn ảnh và tự gửi', async () => {
    await configureSources()
    await db.updateTable('jobs').set({ status: 'failed' }).where('id', '=', id).execute()
    await db.updateTable('sites').set({ webhook_url: 'https://a.test/hook', webhook_secret_encrypted: 'fake' }).where('id', '=', id).execute()
    const { quote } = await previewRewrite(id, true)
    expect(quote).toMatchObject({ canAutoDeliver: true, images: 2, billing: { imageQuota: 2 } })
    const form = new FormData()
    form.set('images', 'on')
    form.set('auto', 'on')
    expect((await manageArticles('rewrite', [id], form)).completed).toEqual([])
    form.set('quote', JSON.stringify(quote))
    const result = await manageArticles('rewrite', [id], form)
    expect(result.errors).toEqual([])
    const job = await db.selectFrom('jobs').selectAll().where('id', '=', result.newId!).executeTakeFirstOrThrow()
    expect(job).toMatchObject({ retry_of_job_id: id, generate_images: 1, image_cover: 1, inline_images: 1, auto_deliver: 1 })
  })

  it('đọc lượt giao article.ready và không báo chưa gửi khi đã dọn lịch sử', async () => {
    await db.insertInto('deliveries').values({ id, job_id: id, event: 'article.ready', status: 'delivered' }).execute()
    expect(deliveryDescription(await readProgress(ctx(account), id))).toContain('Đã giao')
    await db.deleteFrom('deliveries').where('id', '=', id).execute()
    await db.updateTable('jobs').set({ delivery_history_removed_at: new Date() }).where('id', '=', id).execute()
    expect(deliveryDescription(await readProgress(ctx(account), id))).toContain('đã được xóa')
    const article = await readArticle(ctx(account), id)
    expect(article.job.sendAction).toBeNull()
    expect(sendState(article.row)[1]).toContain('Đã xóa')
    expect((await readArticles(ctx(account), { delivery: 'none' }, new Date())).total).toBe(0)
  })
})
