import { generateKeyPairSync } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, expect, it, test } from 'vitest'
import { sql, type Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { digest } from '../src/crypto.ts'
import { applyMode } from '../src/system.ts'
import { rankLinkCandidates, selectLinkCandidates, syncCatalog } from '../src/sites/catalog.ts'
import {
  createSite, deleteSite, getSite, issueSiteToken, issueWebhookSecret, listSites, revokeSiteToken, setSigningKey, updateSite,
  webhookTarget, type SiteContext, type SiteScope,
} from '../src/sites/sites.ts'
import { indexTerms, normalizeDomain, normalizeInternalUrl, searchTerms } from '../src/sites/urls.ts'

const ecKey = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).publicKey.export({ type: 'spki', format: 'pem' }).toString()

test('tên miền, URL nội bộ, từ khóa tìm kiếm', () => {
  expect(normalizeDomain('https://Example.com/')).toBe('example.com')
  expect(normalizeDomain('shop.example.com:8443')).toBe('shop.example.com:8443')
  expect(() => normalizeDomain('example.com/blog')).toThrow()
  expect(normalizeInternalUrl('https://www.example.com/a', 'example.com')).toBe('https://www.example.com/a')
  expect(normalizeInternalUrl('https://evil.com/a', 'example.com')).toBeNull()
  expect(normalizeInternalUrl('https://example.com:8443/a', 'example.com')).toBeNull()
  expect(normalizeInternalUrl('https://example.com/a#x', 'example.com')).toBeNull()
  expect(searchTerms('Cách chăm sóc Đàn guitar cho người mới')).toEqual(['cach', 'cham', 'soc', 'dan', 'guitar', 'nguoi'])
  expect(searchTerms('x'.repeat(100))[0]).toHaveLength(64)
  // Hư từ so khi còn dấu: "thi", "bằng", "lái" là từ chính, "thì", "lại" mới bị bỏ.
  expect(searchTerms('Luật thi bằng lái ô tô 2027')).toEqual(['luat', 'thi', 'bang', 'lai', 'to', '2027'])
  expect(searchTerms('Thì lại phải làm vậy')).toEqual(['vay'])
  expect(indexTerms('Học thi bằng lái xe ô tô, xe máy')).toEqual(expect.arrayContaining(['thi', 'bang', 'lai', 'xe', 'oto', 'xemay']))
})

test('xếp hạng liên kết: từ khóa gõ liền "oto" và từ "thi", "bằng"', () => {
  const rows = [
    { id: '1', url: 'https://example.com/thi-bang-lai-o-to', title: 'Thi bằng lái xe ô tô hạng B mới nhất', summary: '', categories: [] },
    { id: '2', url: 'https://example.com/ha-giang', title: 'Du lịch Hà Giang', summary: '', categories: [] },
  ]
  expect(rankLinkCandidates(rows, { domain: 'example.com', keyword: 'luật thi bằng oto 2027' }).map(row => row.id)).toEqual(['1'])
})

test('xếp hạng liên kết theo từ khóa', () => {
  const rows = [
    { id: '1', url: 'https://example.com/guitar-co-ban', title: 'Học đàn guitar cơ bản', summary: '', categories: ['Guitar'] },
    { id: '2', url: 'https://example.com/piano', title: 'Học piano', summary: 'Đàn piano cho trẻ', categories: [] },
    { id: '3', url: 'https://other.com/guitar', title: 'Đàn guitar', summary: '', categories: [] },
  ]
  expect(rankLinkCandidates(rows, { domain: 'example.com', keyword: 'đàn guitar' }).map(row => row.id)).toEqual(['1'])
})

test('xếp hạng liên kết: bỏ trang trùng tiêu đề "(1)", trả tối đa 12 trang', () => {
  const rows = [
    { id: 'a', url: 'https://example.com/het-han', title: 'Bằng lái xe ô tô hết hạn bao lâu thì phải thi lại?', summary: '', categories: [] },
    { id: 'b', url: 'https://example.com/het-han-1', title: 'Bằng lái xe ô tô hết hạn bao lâu thì phải thi lại? (1)', summary: '', categories: [] },
    ...Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, url: `https://example.com/meo-${i}`, title: `Đổi bằng lái ô tô hạng B số ${i}`, summary: '', categories: [] })),
  ]
  const found = rankLinkCandidates(rows, { domain: 'example.com', keyword: 'bằng lái ô tô hết hạn' }).map(row => row.id)
  expect(found).toHaveLength(12)
  expect(found[0]).toBe('a')
  expect(found).not.toContain('b')
  // "số 1" và "số 2" là hai bài khác nhau, không phải bản sao.
  expect(found.filter(id => id.startsWith('m')).length).toBe(11)
})

describeDb('website', () => {
  let db: Database
  let ctx: SiteContext
  let catalog: Server
  let catalogBody = ''
  let catalogType = 'application/json'
  let catalogHost = ''
  beforeAll(async () => {
    catalog = createServer((_, response) => { response.writeHead(200, { 'content-type': catalogType }); response.end(catalogBody) })
    await new Promise<void>(done => catalog.listen(0, '127.0.0.1', done))
    catalogHost = `127.0.0.1:${(catalog.address() as AddressInfo).port}`
  })
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    ctx = { db, encryptionKey: Buffer.alloc(32, 4), sitePolicy: { allowPrivate: true } }
    await applyMode(db, 'company')
    await db.insertInto('customers').values([{ id: 'c1', name: 'Khách 1' }, { id: 'c2', name: 'Khách 2' }]).execute()
  })
  afterAll(async () => { await db?.destroy(); catalog.close() })

  const admin: SiteScope = { mode: 'company', customerId: null }
  const c1: SiteScope = { mode: 'company', customerId: 'c1' }
  const c2: SiteScope = { mode: 'company', customerId: 'c2' }
  const site = (scope = admin, over: Record<string, unknown> = {}) =>
    createSite(ctx, scope, { customerId: 'c1', name: 'Blog An Phát', domain: 'anphat.vn', ...over })

  it('chế độ single gắn website vào khách hàng ẩn', async () => {
    const single = (await freshDatabase()).db
    try {
      await applyMode(single, 'single')
      const id = await createSite({ ...ctx, db: single }, { mode: 'single', customerId: null }, { name: 'Web', domain: 'web.vn' })
      const owner = await single.selectFrom('customers').select('id').executeTakeFirstOrThrow()
      expect((await getSite(single, { mode: 'single', customerId: null }, id)).customerId).toBe(owner.id)
    } finally { await single.destroy() }
  })

  it('tạo: quản trị phải chọn khách; khách chỉ tạo cho mình; webhook phải là địa chỉ công khai', async () => {
    await expect(createSite(ctx, admin, { name: 'Web', domain: 'web.vn' })).rejects.toThrow(/Chọn khách hàng/)
    await expect(createSite(ctx, c2, { customerId: 'c1', name: 'Web', domain: 'web.vn' })).rejects.toMatchObject({ code: 'not_found' })
    const own = await createSite(ctx, c2, { name: 'Web', domain: 'web.vn' })
    expect((await getSite(db, c2, own)).customerId).toBe('c2')
    const strict = { ...ctx, sitePolicy: { allowPrivate: false } }
    await expect(createSite(strict, admin, { customerId: 'c1', name: 'W', domain: 'w.vn', webhookUrl: 'http://w.vn/hook' })).rejects.toThrow(/https/)
    await expect(createSite(strict, admin, { customerId: 'c1', name: 'W', domain: 'w.vn', webhookUrl: 'https://192.168.1.5/hook' })).rejects.toThrow(/nội bộ/)
    await expect(site(admin, { catalogUrl: 'https://khac.vn/catalog.json' })).rejects.toThrow(/đúng tên miền/)
  })

  it('khách không thấy và không sửa được website của khách khác', async () => {
    const id = await site()
    await expect(getSite(db, c2, id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(updateSite(ctx, c2, id, { name: 'X', domain: 'x.vn' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(deleteSite(db, c2, id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(issueSiteToken(db, c2, id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(issueWebhookSecret(ctx, c2, id)).rejects.toMatchObject({ code: 'not_found' })
    expect((await listSites(db, c2)).items).toEqual([])
    expect((await listSites(db, c1)).items.map(item => item.id)).toEqual([id])
    await expect(updateSite(ctx, admin, id, { customerId: 'c2', name: 'X', domain: 'anphat.vn' })).rejects.toThrow(/Không đổi được khách hàng/)
  })

  it('kết nối 4 bước: token, khóa ký, webhook, danh mục', async () => {
    const id = await site()
    expect((await getSite(db, admin, id)).connection).toMatchObject({ done: 0, webhook: 'missing_url', catalog: { state: 'not_configured' }, signingKey: { required: true } })

    const token = await issueSiteToken(db, admin, id)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const row = await db.selectFrom('sites').select(['token_hash', 'token_prefix']).where('id', '=', id).executeTakeFirstOrThrow()
    expect(row).toEqual({ token_hash: digest(token), token_prefix: token.slice(0, 9) })
    const again = await issueSiteToken(db, admin, id)
    expect(again).not.toBe(token)

    const key = ecKey()
    await expect(setSigningKey(db, admin, id, generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'pem' }).toString(), null))
      .rejects.toThrow(/EC P-256/)
    const fingerprint = await setSigningKey(db, admin, id, key, null)
    await expect(setSigningKey(db, admin, id, ecKey(), null)).rejects.toMatchObject({ code: 'conflict' })
    await setSigningKey(db, admin, id, ecKey(), fingerprint)

    await updateSite(ctx, admin, id, { name: 'Blog An Phát', domain: 'anphat.vn', webhookUrl: 'https://anphat.vn/crm/webhook' })
    expect((await getSite(db, admin, id)).connection.webhook).toBe('missing_secret')
    const secret = await issueWebhookSecret(ctx, admin, id)
    expect(await webhookTarget(db, ctx.encryptionKey, id)).toEqual({ url: 'https://anphat.vn/crm/webhook', secret })
    const raw = await db.selectFrom('sites').select('webhook_secret_encrypted').where('id', '=', id).executeTakeFirstOrThrow()
    expect(raw.webhook_secret_encrypted).not.toContain(secret)
    expect((await getSite(db, admin, id)).connection).toMatchObject({ done: 3, webhook: 'ready', token: { issued: true } })

    await revokeSiteToken(db, admin, id)
    expect((await getSite(db, admin, id)).connection.token).toEqual({ issued: false, prefix: null })
  })

  it('xóa: chỉ khi không còn bài viết', async () => {
    const id = await site()
    await db.transaction().execute(async tx => {
      await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(tx)
      await tx.insertInto('jobs').values({
        id: 'j1', customer_id: 'c1', site_id: id, group_id: 'g', client_request_id: 'r', request_hash: 'h'.repeat(64), mode: 'preview',
        keyword: 'k', tone: 't', style: 's', target_words: 800, provider_code: 'p', model_code: 'm', key_mode: 'own', status: 'ready',
        auto_deliver: 0, available_at: new Date(),
      }).execute()
      await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(tx)
    })
    await expect(deleteSite(db, admin, id)).rejects.toMatchObject({ code: 'in_use' })
    expect((await listSites(db, admin)).items[0]).toMatchObject({ articles: 1, customerName: 'Khách 1' })
    await db.deleteFrom('jobs').execute()
    await deleteSite(db, c1, id)
    expect((await listSites(db, admin)).items).toEqual([])
  })

  it('danh mục liên kết: đọc, lưu, giữ dữ liệu cũ khi lỗi, tìm liên kết', async () => {
    const catalogUrl = `http://${catalogHost}/crm/catalog.json`
    const id = await site(admin, { domain: catalogHost, catalogUrl })
    const items = [
      { id: 'p1', url: `http://${catalogHost}/hoc-guitar`, title: 'Học đàn guitar cơ bản', summary: 'Hướng dẫn cho người mới', categories: ['Guitar'] },
      { id: 'p2', url: `http://${catalogHost}/piano`, title: 'Học piano', summary: '', categories: ['Piano'] },
    ]
    catalogBody = JSON.stringify({ items, total: 2, next_cursor: null })
    expect(await syncCatalog(ctx, c1, id, { force: true })).toMatchObject({ status: 'synced', count: 2 })
    expect((await syncCatalog(ctx, c1, id)).status).toBe('cached')
    expect((await getSite(db, admin, id)).connection.catalog).toMatchObject({ state: 'ok', count: 2, error: null })
    const found = await selectLinkCandidates(db, { siteId: id, domain: catalogHost, keyword: 'đàn guitar' })
    expect(found.map(item => item.id)).toEqual(['p1'])

    catalogBody = '<html>'
    await expect(syncCatalog(ctx, c1, id, { force: true })).rejects.toThrow(/JSON hợp lệ/)
    expect((await getSite(db, admin, id)).connection.catalog).toMatchObject({ state: 'error', count: 2 })
    expect(await db.selectFrom('site_contents').select('id').execute()).toHaveLength(2)

    catalogBody = JSON.stringify([{ ...items[0], url: 'https://khac.vn/a' }])
    await expect(syncCatalog(ctx, c1, id, { force: true })).rejects.toThrow(/không thuộc đúng website/)
    catalogBody = JSON.stringify(items)
    catalogType = 'text/html'
    await expect(syncCatalog(ctx, c1, id, { force: true })).rejects.toThrow(/Content-Type/)
    catalogType = 'application/json'

    await db.updateTable('sites').set({ catalog_lease_token: 'x', catalog_lease_expires_at: new Date(Date.now() + 60_000) }).execute()
    expect((await syncCatalog(ctx, c1, id, { force: true })).status).toBe('busy')
    await db.updateTable('sites').set({ catalog_lease_token: null, catalog_lease_expires_at: null }).execute()
    expect(await syncCatalog(ctx, c1, id, { force: true })).toMatchObject({ status: 'synced', count: 2 })

    // Đổi URL danh mục thì dữ liệu cũ bị xóa, phải kiểm tra lại.
    await updateSite(ctx, admin, id, { name: 'Blog', domain: catalogHost, catalogUrl: `http://${catalogHost}/khac.json` })
    expect(await db.selectFrom('site_contents').select('id').execute()).toEqual([])
    expect((await getSite(db, admin, id)).connection.catalog.state).toBe('pending')
    await expect(syncCatalog(ctx, c2, id, { force: true })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('đọc và lưu danh mục website cũ từ slug, name, desc', async () => {
    const catalogUrl = `http://${catalogHost}/crm/script.php`
    const id = await site(admin, { domain: catalogHost, catalogUrl })
    catalogType = 'application/json'
    catalogBody = JSON.stringify([
      { slug: 'hoc-lai-xe-o-dau-tot-uy-tin', name: 'Học lái xe ở đâu tốt, uy tín?', desc: 'Hướng dẫn chọn trường' },
      { slug: 'thi-ly-thuyet', name: 'Thi lý thuyết', desc: '' },
    ])

    expect(await syncCatalog(ctx, c1, id, { force: true })).toMatchObject({ status: 'synced', count: 2 })
    expect((await getSite(db, admin, id)).connection.catalog).toMatchObject({ state: 'ok', count: 2, error: null })
    expect(await db.selectFrom('site_contents').select(['external_id', 'url', 'title', 'summary', 'categories'])
      .where('site_id', '=', id).orderBy('external_id').execute()).toEqual([
      { external_id: 'hoc-lai-xe-o-dau-tot-uy-tin', url: `http://${catalogHost}/hoc-lai-xe-o-dau-tot-uy-tin`,
        title: 'Học lái xe ở đâu tốt, uy tín?', summary: 'Hướng dẫn chọn trường', categories: [] },
      { external_id: 'thi-ly-thuyet', url: `http://${catalogHost}/thi-ly-thuyet`, title: 'Thi lý thuyết', summary: '', categories: [] },
    ])
    expect((await selectLinkCandidates(db, { siteId: id, domain: catalogHost, keyword: 'học lái xe' })).map(item => item.id))
      .toEqual(['hoc-lai-xe-o-dau-tot-uy-tin'])
  })

  it('tìm liên kết: website nhiều bài không cắt mất trang khớp từ khóa nhất', async () => {
    const id = await site(admin, { domain: 'example.com' })
    // Đọc danh mục chèn mọi trang cùng lúc nên updated_at bằng nhau; trang đúng nhất có mã xếp cuối.
    const items = [
      { id: 'zz-luat-thi-bang-lai-o-to-2027', title: 'Luật thi bằng lái ô tô 2027: những thay đổi mới', summary: 'Quy định sát hạch áp dụng từ 2027' },
      ...Array.from({ length: 300 }, (_, i) => ({ id: `meo-${String(i).padStart(3, '0')}`, title: `Mẹo lái xe an toàn số ${i}`, summary: 'Kinh nghiệm lái xe trên đường' })),
    ]
    await db.insertInto('site_contents').values(items.map(item => ({
      site_id: id, external_id: item.id, url: `https://example.com/${item.id}`, title: item.title, summary: item.summary,
      categories: '[]', search_terms: JSON.stringify(indexTerms([item.title, item.summary].join(' '))),
    }))).execute()
    const found = await selectLinkCandidates(db, { siteId: id, domain: 'example.com', keyword: 'luật thi bằng lái ô tô 2027',
      context: 'Điểm mới của luật. Hồ sơ đăng ký thi. Kinh nghiệm thi đạt' })
    expect(found.map(item => item.id)).toEqual(['zz-luat-thi-bang-lai-o-to-2027'])
  })

  it('danh sách: tìm theo tên, tên miền; lọc theo khách', async () => {
    await site(admin, { name: 'Blog Ẩm thực', domain: 'amthuc.vn' })
    await site(admin, { customerId: 'c2', name: 'Shop Đồ gỗ', domain: 'dogo.vn' })
    expect((await listSites(db, admin, { q: 'am thuc' })).items.map(item => item.domain)).toEqual(['amthuc.vn'])
    expect((await listSites(db, admin, { q: 'dogo' })).items.map(item => item.name)).toEqual(['Shop Đồ gỗ'])
    expect((await listSites(db, admin, { customerId: 'c2' })).items).toHaveLength(1)
    const first = await listSites(db, admin, { limit: 1 })
    expect((await listSites(db, admin, { limit: 1, cursor: first.nextCursor! })).items).toHaveLength(1)
  })
})
