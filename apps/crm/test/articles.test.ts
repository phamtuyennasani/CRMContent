import { randomUUID } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../../packages/db/test/helpers.ts'
import { pageSize, readArticle, readArticles, type Context } from '../src/server/articles'
import { readDashboard } from '../src/server/dashboard'

vi.mock('server-only', () => ({}))
vi.mock('../src/server/runtime', () => ({}))
vi.mock('../src/server/session', () => ({}))

describeDb('Danh sách bài viết trong CRM', () => {
  let db: Database
  beforeEach(async () => { db = (await freshDatabase()).db })
  afterEach(async () => { await db.destroy() })

  const context = (customerId: string | null) => ({
    env: { publicUrl: new URL('https://crm.test') },
    db, actor: { customerId, mode: 'company', role: customerId ? 'customer' : 'admin' }, companyAdmin: !customerId,
  }) as Context

  async function account() {
    const id = randomUUID()
    await db.insertInto('customers').values({ id, name: id, key_mode: 'service', quota_mode: 'unlimited' }).execute()
    return id
  }
  async function article(customerId: string, keyword: string, deliveryError = true) {
    const id = randomUUID()
    const scope = { site_id: id, customer_id: customerId }
    await db.insertInto('sites').values({ id, customer_id: customerId, name: keyword, domain: id + '.test' }).execute()
    await db.insertInto('article_groups').values({ id, ...scope }).execute()
    await db.insertInto('jobs').values({
      id, ...scope, group_id: id, mode: 'preview', keyword, tone: 'a', style: 'b', target_words: 1200,
      model_code: 'm', provider_code: 'p', key_mode: 'service', quota_mode: 'unlimited', available_at: new Date(),
      status: deliveryError ? 'ready' : 'failed', auto_deliver: 1, completed_at: new Date(), client_request_id: id, request_hash: 'hash',
    }).execute()
    if (deliveryError) await db.insertInto('deliveries').values({ id, job_id: id, event: 'article.ready', status: 'failed' }).execute()
    return id
  }

  it('hiện tiêu đề, điểm SEO và đúng ảnh đại diện ở cả hai chế độ, giữ cả yêu cầu chưa có bài', async () => {
    const customer = await account()
    const id = await article(customer, 'Từ khóa')
    const missing = await article(customer, 'Chưa có bài', false)
    const title = 'Tiêu đề đã viết'
    await db.insertInto('articles').values({
      job_id: id, title, slug: 'tieu-de', summary: '', description: '', content: '<p>Nội dung</p>', keywords: '[]', seo_score: 87,
    }).execute()
    const media = randomUUID()
    const filename = 'tieu-de-' + media.slice(-12) + '.webp'
    await db.insertInto('media_files').values({
      id: media, file_path: media.slice(-12, -10) + '/' + filename, width: 800, height: 450, byte_size: 100,
    }).execute()
    const image = { job_id: id, media_id: media, prompt: '', alt: '', status: 'ready' as const }
    await db.insertInto('article_images').values([
      { ...image, id: randomUUID(), slot: 0, section_index: null },
      { ...image, id: randomUUID(), slot: 1, section_index: 1 },
    ]).execute()
    const ctx = context(customer)
    const now = new Date()
    for (const params of [{}, { group: '1' }]) {
      const { articles } = await readArticles(ctx, params, now)
      expect(articles).toHaveLength(2)
      const row = articles.find(item => item.id === id)
      expect(row).toMatchObject({ articleTitle: title, seoScore: 87, coverUrl: '/media/' + filename })
      expect(row).not.toHaveProperty('coverPath')
      expect(articles.find(item => item.id === missing)).toMatchObject({ articleTitle: null, seoScore: null, coverUrl: null })
    }
    await db.updateTable('article_images').set({ status: 'removed' }).where('job_id', '=', id).where('slot', '=', 0).execute()
    expect((await readArticles(ctx, { site: id }, now)).articles).toMatchObject([{ id, coverUrl: null }])
  })

  it('chấm lại khi mở bài cũ và báo cần duyệt ở nút gửi, giữ báo cáo gốc trong danh sách', async () => {
    const customer = await account()
    const ctx = context(customer)
    const id = await article(customer, 'Thiết kế web')
    await db.deleteFrom('deliveries').where('job_id', '=', id).execute()
    await db.insertInto('articles').values({
      job_id: id, title: 'Thiết kế web', slug: 'thiet-ke-web', summary: '', description: 'Thiết kế web',
      content: '<p>Thiết kế web cam kết tăng doanh thu 999%.</p>', keywords: '[]',
      seo_score: 100, seo_report: JSON.stringify({ version: 4, score: 100 }),
    }).execute()
    const detail = await readArticle(ctx, id)
    expect(detail.seo).toMatchObject({ version: 5, reviewRequired: true })
    expect(detail.row).toMatchObject({ needsReview: true, autoHeld: false, seoScore: detail.seo?.score })
    const rows = async () => (await readArticles(ctx, {}, new Date())).articles
    expect(await rows()).toMatchObject([{ id, seoScore: 100, needsReview: false, autoHeld: false }])
    await db.updateTable('articles').set({
      seo_report: JSON.stringify({ ...detail.seo, autoDeliveryHeld: true }),
    }).where('job_id', '=', id).execute()
    expect(await rows()).toMatchObject([{ id, needsReview: true, autoHeld: true }])
  })

  it('tính cả phí tạo lại ảnh và giữ chi phí sau khi xóa bài, loại phí từ khóa và key riêng', async () => {
    const customer = await account()
    const id = await article(customer, 'Bài mẫu')
    const now = new Date()
    const call = { customer_id: customer, site_id: id, job_id: id, status: 'succeeded' as const,
      provider_code: 'test', model_code: 'm', requested_at: now, key_mode: 'service' as const,
      cost_source: 'provider' as const, stage: 'image' as const, lease_token: 'test' }
    const cost = (vndExact: string) => JSON.stringify({ vndExact })
    await db.insertInto('ai_calls').values([
      { ...call, id: randomUUID(), charge_key: 'article', pricing_snapshot: cost('1640.4') },
      { ...call, id: randomUUID(), charge_key: 'image:a:1', pricing_snapshot: cost('500') },
      { ...call, id: randomUUID(), job_id: null, stage: 'keyword', pricing_snapshot: cost('10') },
      { ...call, id: randomUUID(), key_mode: 'own', cost_source: null, stage: 'draft' },
    ]).execute()
    const ctx = context(null)
    const summary = () => readDashboard(ctx, { customer, site: id }, now)
    expect((await summary()).cost).toBe(2140)
    expect((await readArticles(ctx, {}, now)).articles[0]?.cost).toBe(2140)
    expect((await readArticle(ctx, id)).cost).toBe('2140.4')
    expect((await readArticle(context(customer), id)).cost).toBeNull()
    await db.deleteFrom('jobs').where('id', '=', id).execute()
    expect((await summary()).cost).toBe(2140)
  })

  it('mỗi trang có 20 lần viết hoặc 20 nhóm, giữ cùng trang các phiên bản của nhóm thứ 20', async () => {
    const customer = await account()
    const scope = { customer_id: customer, site_id: randomUUID() }
    const oldest = randomUUID(), original = randomUUID(), rewrite = randomUUID()
    const newer = Array.from({ length: 19 }, () => randomUUID())
    const ids = [oldest, original, rewrite, ...newer]
    const now = new Date()
    await db.insertInto('sites').values({ id: scope.site_id, customer_id: customer, name: 'Trang', domain: 'trang.test' }).execute()
    await db.insertInto('article_groups').values([oldest, original, ...newer].map(id => ({ id, ...scope }))).execute()
    await db.insertInto('jobs').values(ids.map((id, index) => ({
      id, ...scope, group_id: id === rewrite ? original : id, mode: id === rewrite ? 'rewrite' : 'preview',
      source_job_id: id === rewrite ? original : null, keyword: 'Bài ' + index, tone: 'a', style: 'b', target_words: 1200,
      model_code: 'm', provider_code: 'p', key_mode: 'service', quota_mode: 'unlimited',
      status: 'ready', auto_deliver: 0, client_request_id: id, request_hash: 'hash',
      available_at: now, completed_at: now, created_at: new Date(now.getTime() - (ids.length - index) * 1000),
    } as const))).execute()

    const ctx = context(customer)
    const first = await readArticles(ctx, {}, now)
    expect(first.total).toBe(22)
    expect(first.articles.map(row => row.id)).toEqual([...newer.toReversed(), rewrite])
    expect(await readArticles(ctx, { page: '99' }, now)).toMatchObject({ page: 2, articles: [{ id: original }, { id: oldest }] })

    const grouped = await readArticles(ctx, { group: '1' }, now)
    expect(grouped.total).toBe(21)
    expect(grouped.groupIds).toEqual([...newer.toReversed(), original])
    expect(grouped.articles.map(row => row.id)).toEqual([...newer.toReversed(), rewrite, original])
    expect(await readArticles(ctx, { group: '1', page: '99' }, now)).toMatchObject({ page: 2, groupIds: [oldest], articles: [{ id: oldest }] })
  })

  it('chỉ phân trang và đếm lỗi của khách đang đăng nhập, kể cả khi truyền mã khách khác', async () => {
    const a = await account(), b = await account()
    const ids = new Set<string>()
    for (let i = 0; i <= pageSize; i++) ids.add(await article(b, 'Bài ' + i, i !== 0))
    await article(a, 'Bài riêng của A')
    for (const group of ['0', '1']) {
      const pages = []
      for (const page of ['1', '2']) {
        const result = await readArticles(context(b), { status: 'errors', page, group, customer: a }, new Date())
        expect(result.total).toBe(pageSize + 1)
        expect(Number(result.counts.delivery)).toBe(pageSize)
        expect(Number(result.counts.failed)).toBe(1)
        expect(result.articles).toHaveLength(page === '1' ? pageSize : 1)
        pages.push(...result.articles.map(item => item.id))
      }
      expect(new Set(pages)).toEqual(ids)
    }
  })

  it('Tất cả lỗi giới hạn cả hai nhánh theo khách, website và từ khóa, kể cả số đếm và phân nhóm', async () => {
    const a = await account(), b = await account()
    const outside = await article(a, 'Ngoài phạm vi')
    const errors = { status: 'errors' }
    const now = new Date()
    expect(await readArticles(context(b), errors, now)).toMatchObject({ total: 0, articles: [] })
    const delivery = await article(b, 'Lỗi giao')
    const failed = await article(b, 'Lỗi viết', false)
    for (const group of ['0', '1']) {
      const list = await readArticles(context(b), { ...errors, group }, now)
      expect(list.total).toBe(2)
      expect(list.articles.map(r => r.id).sort()).toEqual([delivery, failed].sort())
      expect(list.groupIds).not.toContain(outside)
      expect(await readArticles(context(b), { ...errors, group, site: outside }, now)).toMatchObject({ total: 0, articles: [] })
      expect(await readArticles(context(b), { ...errors, group, q: 'viết' }, now)).toMatchObject({ total: 1, articles: [{ id: failed }] })
      expect(await readArticles(context(null), { ...errors, group, customer: b, site: delivery }, now))
        .toMatchObject({ total: 1, articles: [{ id: delivery }] })
    }
    expect((await readArticles(context(null), errors, now)).total).toBe(3)
  })
})
