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
