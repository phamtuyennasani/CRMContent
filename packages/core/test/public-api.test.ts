import { generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { saveConnection } from '../src/ai/connections.ts'
import { addPrice } from '../src/ai/pricing.ts'
import { addModels, connectProvider, type AiContext } from '../src/ai/providers.ts'
import { digest } from '../src/crypto.ts'
import { createCustomer, updateCustomer } from '../src/customers/customers.ts'
import type { Plan } from '../src/customers/plan.ts'
import { claimJob, runJob, type WriterContext } from '../src/jobs/writer.ts'
import { siteProofMessage } from '../src/public/site-auth.ts'
import { handlePublic, type PublicContext } from '../src/public/v1.ts'
import { widgetOrigin } from '../src/public/widget-access.ts'
import { createSite, issueSiteToken, issueWebhookSecret, setSigningKey, type SiteContext } from '../src/sites/sites.ts'
import { applyMode } from '../src/system.ts'
import { startFakeOpenAi, type ChatBody, type FakeOpenAi } from './fake-openai.ts'

test('origin của widget phải khớp đúng tên miền website', () => {
  expect(widgetOrigin('https://anphat.vn', 'anphat.vn')).toBe('https://anphat.vn')
  expect(widgetOrigin('https://www.anphat.vn', 'anphat.vn')).toBeNull()
  expect(widgetOrigin('http://anphat.vn', 'anphat.vn')).toBeNull()
  expect(widgetOrigin('https://anphat.vn/', 'anphat.vn')).toBeNull()
  expect(widgetOrigin('http://localhost:8000', 'localhost:8000')).toBeNull()
  expect(widgetOrigin('http://localhost:8000', 'localhost:8000', true)).toBe('http://localhost:8000')
})

const encryptionKey = Buffer.alloc(32, 3)
const terms = { maxLength: null, startsAt: null, endsAt: null }
const origin = 'https://anphat.vn'

interface Call {
  body?: unknown
  raw?: string
  headers?: Record<string, string>
  sign?: boolean
  token?: string | null
  idem?: string
  ifMatch?: string
  at?: number
}

describeDb('API /v1 tương thích bản cũ', () => {
  let db: Database
  let fake: FakeOpenAi
  let mediaDir: string
  let ctx: PublicContext
  let writer: WriterContext
  let siteId: string
  let customerId: string
  let token: string
  let privateKey: KeyObject
  let model: string
  const chats: ChatBody[] = []

  beforeAll(async () => {
    fake = await startFakeOpenAi()
    mediaDir = await mkdtemp(join(tmpdir(), 'crm-media-'))
  })
  afterAll(async () => { await db?.destroy(); await fake.close(); await rm(mediaDir, { recursive: true, force: true }) })

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await applyMode(db, 'company')
    chats.length = 0
    fake.chat = body => {
      chats.push(body)
      const system = body.messages[0]?.content ?? ''
      if (system.startsWith('Bạn là biên tập viên lập dàn ý')) return { content: JSON.stringify({ title: 'T', sections: [{ heading: 'Một' }, { heading: 'Hai' }] }) }
      if (system.startsWith('Bạn là biên tập viên SEO')) return { content: '{}' }
      if (system.startsWith('Bạn là biên tập viên chuyển ngữ')) {
        return { content: JSON.stringify({ Title: 'Choosing a guitar', SeoTitle: 'Choosing a guitar', Content: '<h2>One</h2><p>A <a href="https://anphat.vn/a">link</a></p>', Slug: 'choosing-a-guitar', Desc: 'd', Description: 'm', Keywords: ['guitar'], FocusKeyword: 'guitar' }) }
      }
      return { content: JSON.stringify({ Title: 'Chọn đàn guitar', SeoTitle: 'Chọn đàn guitar', Content: '<h2>Một</h2><p>A</p><h2>Hai</h2><p>B</p>', Slug: 'chon-dan', Desc: 'd', Description: 'm', Keywords: ['đàn guitar'] }) }
    }
    const ai: AiContext = { db, encryptionKey, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }
    const provider = await connectProvider(ai, { name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    ;[model] = await addModels(ai, provider.code, 'text', ['gpt-4o-mini']) as [string]
    customerId = await createCustomer(db, 'company', { name: 'Khách', plan: { kind: 'articles', dailyLimit: 5, monthlyLimit: 50, models: [model], ...terms } })
    const sites: SiteContext = { db, encryptionKey, sitePolicy: { allowPrivate: true } }
    const admin = { mode: 'company' as const, customerId: null }
    siteId = await createSite(sites, admin, { customerId, name: 'Blog', domain: 'anphat.vn', webhookUrl: 'https://anphat.vn/hook' })
    await issueWebhookSecret(sites, admin, siteId)
    token = await issueSiteToken(db, admin, siteId)
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
    privateKey = pair.privateKey
    await setSigningKey(db, admin, siteId, pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(), null)
    ctx = { db, encryptionKey, publicUrl: 'https://crm.test', production: true, mode: 'company' }
    writer = { db, encryptionKey, mediaDir, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true }, imageRetryDelayMs: 0 }
  })

  /** Gọi API như gói PHP: Bearer token và X-Site-Proof ký bằng ECDSA P-256 trên nội dung thô. */
  const call = (method: string, target: string, options: Call = {}) => {
    const raw = options.raw ?? (options.body === undefined ? '' : JSON.stringify(options.body))
    const headers = new Headers(options.headers)
    if (options.token !== null) headers.set('authorization', `Bearer ${options.token ?? token}`)
    if (raw && !headers.has('content-type')) headers.set('content-type', 'application/json')
    if (options.idem) headers.set('idempotency-key', options.idem)
    if (options.ifMatch) headers.set('if-match', options.ifMatch)
    if (options.sign !== false) {
      const created = String(options.at ?? Math.floor(Date.now() / 1000))
      const nonce = randomBytes(16).toString('hex')
      const message = siteProofMessage({ id: siteId, tokenHash: digest(token) }, method, target, headers.get('origin') ?? '', Buffer.from(raw),
        options.idem ?? '', options.ifMatch ?? '', created, nonce)
      headers.set('x-site-proof', `${created}.${nonce}.${sign('sha256', Buffer.from(message), privateKey).toString('base64url')}`)
    }
    return handlePublic(ctx, { method, target, headers, body: Buffer.from(raw), ip: '203.0.113.5' })
  }
  const writing = (over: Record<string, unknown> = {}) => ({ model, keyword: 'đàn guitar', tone: 'Thân thiện', style: 'Hướng dẫn', length: 800, ...over })
  const write = async () => {
    const claim = await claimJob(writer)
    return claim ? (await runJob(writer, claim)).outcome : null
  }

  it('xác thực: token, chữ ký máy chủ, chống dùng lại chữ ký', async () => {
    expect(await call('GET', '/v1/models', { token: 'sai-token-1234567890' })).toMatchObject({ status: 401, body: { error: { code: 'invalid_site_token' } } })
    expect(await call('GET', '/v1/models', { sign: false })).toMatchObject({ status: 401, body: { error: { code: 'site_proof_invalid' } } })
    expect(await call('GET', '/v1/models', { at: Math.floor(Date.now() / 1000) - 120 })).toMatchObject({ status: 401 })
    const ok = await call('GET', '/v1/models')
    expect(ok).toMatchObject({ status: 200, headers: { 'Cache-Control': 'no-store' }, body: { key_mode: 'service', data: [{ model, display_name: 'gpt-4o-mini', provider: expect.stringMatching(/^openai-compatible-/) }] } })
    // Chữ ký gắn với nội dung: sửa một byte là hỏng.
    const headers = new Headers({ authorization: `Bearer ${token}`, 'content-type': 'application/json', 'idempotency-key': 'r-1' })
    const created = String(Math.floor(Date.now() / 1000))
    const nonce = randomBytes(16).toString('hex')
    const body = JSON.stringify(writing())
    const message = siteProofMessage({ id: siteId, tokenHash: digest(token) }, 'POST', '/v1/article-jobs', '', Buffer.from(body), 'r-1', '', created, nonce)
    headers.set('x-site-proof', `${created}.${nonce}.${sign('sha256', Buffer.from(message), privateKey).toString('base64url')}`)
    const send = (raw: string) => handlePublic(ctx, { method: 'POST', target: '/v1/article-jobs', headers, body: Buffer.from(raw), ip: 'x' })
    expect(await send(body.replace('800', '900'))).toMatchObject({ status: 401, body: { error: { code: 'site_proof_invalid' } } })
    expect(await send(body)).toMatchObject({ status: 202 })
    // Gửi lại đúng yêu cầu cũ với cùng chữ ký: trả bài cũ (Idempotency-Key) trước khi kiểm chữ ký dùng lại.
    expect(await send(body)).toMatchObject({ status: 202 })
    headers.set('idempotency-key', 'r-2')
    expect(await send(body)).toMatchObject({ status: 401 })
  })

  it('kết quả API giữ chú thích ngay dưới ảnh trong Content và tách riêng ảnh đại diện', async () => {
    const studio = await connectProvider(writer, { purpose: 'image', name: 'Studio', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    await addModels(writer, studio.code, 'image', ['gpt-image-1'])
    const created = await call('POST', '/v1/article-jobs', { body: writing({ generate_images: true }), idem: 'photo-1' })
    expect(created.status).toBe(202)
    const jobId = (created.body as { job_id: string }).job_id
    expect(await write()).toBe('ready')
    const result = await call('GET', `/v1/article-jobs/${jobId}/result`)
    expect(result.status).toBe(200)
    const [article] = result.body as [{ Content: string, Image: { Url: string } }]
    expect(article).not.toHaveProperty('Images')
    expect(article.Content.match(/<figure><img [^>]+><figcaption>[^<]+<\/figcaption><\/figure>/g)).toHaveLength(2)
    expect(article.Content).not.toContain(article.Image.Url)
  })

  it('viết bài ngay: 202, trạng thái, kết quả, Idempotency-Key', async () => {
    expect(await call('POST', '/v1/article-jobs', { body: writing() })).toMatchObject({ status: 400, body: { error: { code: 'invalid_request' } } })
    expect(await call('POST', '/v1/article-jobs', { body: { ...writing(), extra: 1 }, idem: 'a' })).toMatchObject({ status: 400 })
    const created = await call('POST', '/v1/article-jobs', { body: writing({ use_research: false }), idem: 'laravel-1' })
    expect(created).toMatchObject({ status: 202, body: { status: 'queued', version: 1, use_research: false, article_ref: null, source_article_id: null } })
    const jobId = (created.body as { job_id: string }).job_id
    expect(await call('POST', '/v1/article-jobs', { body: writing({ use_research: false }), idem: 'laravel-1' })).toMatchObject({ status: 202, body: { job_id: jobId } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ keyword: 'khác' }), idem: 'laravel-1' })).toMatchObject({ status: 409, body: { error: { code: 'idempotency_conflict' } } })
    expect(await call('GET', `/v1/article-jobs/${jobId}/result`)).toMatchObject({ status: 202, body: { status: 'queued' } })
    expect(await write()).toBe('ready')
    const status = await call('GET', `/v1/article-jobs/${jobId}`)
    expect(status).toMatchObject({ status: 200, body: { status: 'ready', mode: 'preview', keyword: 'đàn guitar', length: 800, delivery_status: null, seo_report: { score: expect.any(Number) } } })
    const result = await call('GET', `/v1/article-jobs/${jobId}/result`)
    expect(result.status).toBe(200)
    expect(result.body).toEqual([expect.objectContaining({ Title: 'Chọn đàn guitar', Slug: 'chon-dan', Keywords: ['đàn guitar'] })])
    expect(await call('GET', `/v1/article-jobs/${crypto.randomUUID()}`)).toMatchObject({ status: 404, body: { error: { code: 'not_found' } } })
    const list = await call('GET', '/v1/articles?limit=10&q=guitar')
    expect(list).toMatchObject({ status: 200, body: { data: [{ article_id: jobId, Title: 'Chọn đàn guitar', model }], next_cursor: null } })
  })

  it('lỗi theo đúng mã cũ: model ngoài gói, hết lượt, độ dài, key riêng', async () => {
    expect(await call('POST', '/v1/article-jobs', { body: writing({ model: 'khong-co' }), idem: 'a1' })).toMatchObject({ status: 400, body: { error: { code: 'model_unavailable' } } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ api_key: 'sk-x' }), idem: 'a2' })).toMatchObject({ status: 400, body: { error: { code: 'personal_key_not_allowed' } } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ key_mode: 'own' }), idem: 'a3' })).toMatchObject({ status: 400, body: { error: { code: 'key_required' } } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ key_mode: 'own', api_key: 'sk-x' }), idem: 'a4' })).toMatchObject({ status: 400, body: { error: { code: 'base_url_required' } } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ key_mode: 'own', api_key: 'sk-x', base_url: 'http://127.0.0.1/v1' }), idem: 'a5' })).toMatchObject({ status: 400 })
    const own = await call('POST', '/v1/article-jobs', { body: writing({ key_mode: 'own', provider: 'openai', api_key: 'sk-website', model: 'gpt-5' }), idem: 'a6' })
    expect(own.status).toBe(202)
    const job = await db.selectFrom('jobs').select(['key_mode', 'quota_mode', 'connection_encrypted', 'model_code']).where('id', '=', (own.body as { job_id: string }).job_id).executeTakeFirstOrThrow()
    expect(job).toMatchObject({ key_mode: 'own', quota_mode: null, model_code: 'gpt-5' })
    expect(job.connection_encrypted).not.toContain('sk-website')
    for (let i = 0; i < 5; i += 1) expect((await call('POST', '/v1/article-jobs', { body: writing(), idem: `q${i}` })).status).toBe(202)
    const full = await call('POST', '/v1/article-jobs', { body: writing(), idem: 'q9' })
    expect(full).toMatchObject({ status: 429, headers: { 'Retry-After': '60' }, body: { error: { code: 'quota_exhausted' } } })
    await updateCustomer(db, 'company', customerId, { name: 'Khách', plan: { kind: 'articles', dailyLimit: 50, monthlyLimit: 50, models: [model], ...terms, maxLength: 700 } as Plan })
    expect(await call('POST', '/v1/article-jobs', { body: writing(), idem: 'q10' })).toMatchObject({ status: 400, body: { error: { code: 'length_limit', details: { max_length: 700 } } } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ length: 700, mode: 'scheduled' }), idem: 'q11' })).toMatchObject({ status: 400, body: { error: { code: 'invalid_schedule_time' } } })
  })

  it('lịch viết: tạo, xem, sửa với If-Match, hủy; đến giờ thì viết và gửi webhook', async () => {
    const at = new Date(Date.now() + 2 * 3600_000).toISOString()
    const created = await call('POST', '/v1/article-jobs', { body: writing({ mode: 'scheduled', scheduled_at: at }), idem: 's1' })
    expect(created).toMatchObject({ status: 202, body: { status: 'scheduled', version: 1 } })
    const jobId = (created.body as { job_id: string }).job_id
    const list = await call('GET', '/v1/schedules')
    expect(list).toMatchObject({ status: 200, body: { data: [{ job_id: jobId, status: 'scheduled', version: 1, keyword: 'đàn guitar', exclude_content_ids: [] }] } })

    expect(await call('PATCH', `/v1/schedules/${jobId}`, { body: { keyword: 'đàn ukulele' } })).toMatchObject({ status: 428, body: { error: { code: 'version_required' } } })
    expect(await call('PATCH', `/v1/schedules/${jobId}`, { body: { keyword: 'đàn ukulele' }, ifMatch: '"7"' })).toMatchObject({ status: 412, body: { error: { code: 'version_conflict', details: { version: 1 } } } })
    const later = new Date(Date.now() + 26 * 3600_000).toISOString()
    const patched = await call('PATCH', `/v1/schedules/${jobId}`, { body: { keyword: 'đàn ukulele', scheduled_at: later }, ifMatch: '"1"' })
    expect(patched).toMatchObject({ status: 200, headers: { ETag: '"2"' }, body: { version: 2, keyword: 'đàn ukulele', scheduled_at: later } })
    const reservations = await db.selectFrom('quota_reservations').select(['status', 'quota_day']).where('job_id', '=', jobId).execute()
    expect(reservations).toHaveLength(1)

    // DELETE có Content-Type JSON và nội dung rỗng (HTTP client của Laravel) vẫn được nhận.
    expect(await call('DELETE', `/v1/schedules/${jobId}`, { headers: { 'content-type': 'application/json' } })).toMatchObject({ status: 204 })
    expect(await call('DELETE', `/v1/schedules/${jobId}`)).toMatchObject({ status: 204 })
    expect(await db.selectFrom('quota_reservations').select('status').where('job_id', '=', jobId).execute()).toEqual([{ status: 'released' }])
    expect(await call('PATCH', `/v1/schedules/${jobId}`, { body: { keyword: 'x' }, ifMatch: '"3"' })).toMatchObject({ status: 409, body: { error: { code: 'schedule_not_editable', details: { status: 'canceled' } } } })

    const soon = await call('POST', '/v1/article-jobs', { body: writing({ mode: 'scheduled', scheduled_at: new Date(Date.now() + 1000).toISOString() }), idem: 's2' })
    const soonId = (soon.body as { job_id: string }).job_id
    await new Promise(done => setTimeout(done, 1100))
    expect(await write()).toBe('ready')
    expect(await db.selectFrom('deliveries').select('event').where('job_id', '=', soonId).execute()).toEqual([{ event: 'article.ready' }])
    expect((await db.selectFrom('jobs').select('publish_at').where('id', '=', soonId).executeTakeFirstOrThrow()).publish_at).toBeNull()
  })

  it('lịch viết cần webhook; viết lại bài đã xong', async () => {
    await db.updateTable('sites').set({ webhook_url: null }).execute()
    const at = new Date(Date.now() + 3600_000).toISOString()
    expect(await call('POST', '/v1/article-jobs', { body: writing({ mode: 'scheduled', scheduled_at: at }), idem: 'w1' }))
      .toMatchObject({ status: 422, body: { error: { code: 'webhook_not_configured' } } })
    const first = await call('POST', '/v1/article-jobs', { body: writing({ article_ref: 'post:12' }), idem: 'w2' })
    const jobId = (first.body as { job_id: string }).job_id
    expect(await call('POST', `/v1/articles/${jobId}/rewrites`, { body: {}, idem: 'w3' })).toMatchObject({ status: 404 })
    expect(await write()).toBe('ready')
    const rewrite = await call('POST', `/v1/articles/${jobId}/rewrites`, { body: { instructions: 'Ngắn hơn' }, idem: 'w3' })
    expect(rewrite).toMatchObject({ status: 202, body: { source_article_id: jobId, article_ref: 'post:12', article_group_id: (first.body as { article_group_id: string }).article_group_id } })
    // Cùng article_ref: chung nhóm bài.
    const again = await call('POST', '/v1/article-jobs', { body: writing({ article_ref: 'post:12' }), idem: 'w4' })
    expect((again.body as { article_group_id: string }).article_group_id).toBe((first.body as { article_group_id: string }).article_group_id)
  })

  it('bản dịch: dịch bản gốc đã duyệt, giữ liên kết gốc, chung nhóm với bản gốc', async () => {
    const languages = { source: 'vi', targets: ['en'] }
    const original = await call('POST', '/v1/article-jobs', { body: writing({ languages, article_ref: 'p-1' }), idem: 't1' })
    expect(original).toMatchObject({ status: 202, body: { languages, locale: 'vi', original_locale: 'vi' } })
    const originalId = (original.body as { job_id: string }).job_id
    expect(await write()).toBe('ready')
    expect(await call('POST', '/v1/article-jobs', { body: writing({ languages, locale: 'en' }), idem: 't2' }))
      .toMatchObject({ status: 400, body: { error: { code: 'invalid_language_config' } } })
    const source = { Title: 'Chọn đàn', Content: '<h2>Một</h2><p>A <a href="https://anphat.vn/a">liên kết</a></p>' }
    const translation = await call('POST', '/v1/article-jobs', {
      body: writing({ languages, locale: 'en', translation_source: source, translation_of_job_id: originalId, article_ref: 'p-1' }), idem: 't3',
    })
    expect(translation).toMatchObject({ status: 202, body: { locale: 'en', translation_of_job_id: originalId, original_job_id: originalId } })
    expect(await write()).toBe('ready')
    expect(chats.at(-1)!.messages[0]!.content).toContain('Bạn là biên tập viên chuyển ngữ')
    const result = await call('GET', `/v1/article-jobs/${(translation.body as { job_id: string }).job_id}/result`)
    expect(result.body).toEqual([expect.objectContaining({ Title: 'Choosing a guitar', FocusKeyword: 'guitar', Content: expect.stringContaining('href="https://anphat.vn/a"') })])
  })

  it('danh mục bài: website đẩy lên, liệt kê, xóa; không nhận khi đã cấu hình URL danh mục', async () => {
    const items = [
      { id: 'post-1', url: 'https://anphat.vn/dan-guitar', title: 'Đàn guitar cho người mới', summary: 'Hướng dẫn', categories: ['Guitar'] },
      { id: 'post-2', url: 'https://www.anphat.vn/piano', title: 'Đàn piano', summary: '' },
    ]
    expect(await call('POST', '/v1/site-content', { body: { items: [{ ...items[0], url: 'https://khac.vn/a' }] } })).toMatchObject({ status: 400, body: { error: { code: 'invalid_internal_url' } } })
    expect(await call('POST', '/v1/site-content', { body: { items } })).toMatchObject({ status: 200, body: { upserted: 2 } })
    expect(await call('POST', '/v1/site-content', { body: { items: [{ ...items[1], id: 'post-3' }] } })).toMatchObject({ status: 409, body: { error: { code: 'duplicate_content_url' } } })
    expect(await call('GET', '/v1/site-content?limit=1')).toMatchObject({ status: 200, body: { data: [{ id: 'post-1', categories: ['Guitar'] }], next_cursor: 'post-1', total: 2 } })
    expect(await call('DELETE', '/v1/site-content/post-2')).toMatchObject({ status: 204 })
    expect(await call('GET', '/v1/site-content')).toMatchObject({ body: { total: 1 } })
    await db.updateTable('sites').set({ catalog_url: 'https://anphat.vn/catalog.json' }).execute()
    expect(await call('POST', '/v1/site-content', { body: { items } })).toMatchObject({ status: 409, body: { error: { code: 'content_catalog_pull_configured' } } })
  })

  it('đường dẫn lạ trả 404 JSON, kể cả thêm dấu / cuối', async () => {
    expect(await call('GET', '/v1/models/')).toMatchObject({ status: 404, body: { error: { code: 'NOT_FOUND' } } })
    expect(await call('GET', '/v1/khong-co')).toMatchObject({ status: 404 })
  })

  describe('widget', () => {
    const widget = (method: string, path: string, options: Call = {}) =>
      call(method, `/v1/widget${path}`, { sign: false, ...options, headers: { origin, ...options.headers } })

    it('CORS và quyền: token website, đúng origin; lỗi vẫn có header CORS', async () => {
      expect(await widget('GET', '/models', { headers: { origin: 'https://evil.vn' } }))
        .toMatchObject({ status: 403, body: { error: { code: 'invalid_widget_origin' } }, headers: { 'Access-Control-Allow-Origin': 'https://evil.vn' } })
      expect(await widget('GET', '/models', { token: 'sai-token-1234567890' })).toMatchObject({ status: 401, headers: { 'Access-Control-Allow-Origin': origin } })
      const preflight = await widget('OPTIONS', '/previews', { token: null, headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type, idempotency-key' } })
      expect(preflight).toMatchObject({ status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Max-Age': '600', 'Access-Control-Allow-Methods': 'POST' } })
      expect(await widget('OPTIONS', '/previews', { token: null, headers: { 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-site-proof' } })).toMatchObject({ status: 403 })
      const models = await widget('GET', '/models')
      expect(models).toMatchObject({ status: 200, headers: { 'Access-Control-Allow-Origin': origin }, body: {
        crm_mode: 'company', service: { quota_mode: 'articles', data: [{ model }] }, connections: [], images: { service: null, connection: false }, research: false,
      } })
    })

    it('tạo bản xem trước bằng token, chỉ đọc được bài widget đã tạo', async () => {
      const created = await widget('POST', '/previews', { body: writing({ use_research: false }), idem: 'widget-1' })
      expect(created).toMatchObject({ status: 202, body: { status: 'queued' } })
      const jobId = (created.body as { job_id: string }).job_id
      expect(await write()).toBe('ready')
      expect(await widget('GET', `/previews/${jobId}`)).toMatchObject({ status: 200, body: { status: 'ready', scheduled_at: null, delivery_status: null } })
      const result = await widget('GET', `/previews/${jobId}/result`)
      expect(result).toMatchObject({ status: 200, headers: { 'Access-Control-Allow-Origin': origin } })
      // Widget nhận danh sách ảnh riêng để biên tập viên tải về (bài này không có ảnh); API máy chủ không có trường này.
      expect((result.body as Record<string, unknown>[])[0]!.Images).toEqual([])
      // Bài tạo qua API máy chủ không đọc được qua widget.
      const server = await call('POST', '/v1/article-jobs', { body: writing(), idem: 'server-1' })
      expect(await widget('GET', `/previews/${(server.body as { job_id: string }).job_id}`)).toMatchObject({ status: 404 })
    })

    it('key riêng lưu trong CRM qua connection_id; ảnh bằng key ảnh lưu trong CRM', async () => {
      const ai = { db, encryptionKey, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }
      const connection = await saveConnection(ai, 'company', customerId, 'u1', { name: 'Key', baseUrl: fake.baseUrl, apiKey: fake.apiKey, purpose: 'text', model: 'gpt-4o-mini' })
      await saveConnection(ai, 'company', customerId, 'u1', { name: 'Ảnh', baseUrl: fake.baseUrl, apiKey: fake.apiKey, purpose: 'image', model: 'gpt-image-1' })
      const models = await widget('GET', '/models')
      expect(models.body).toMatchObject({ connections: [{ id: connection, name: 'Key', model: 'gpt-4o-mini' }], images: { connection: true } })
      expect(await widget('POST', '/previews', { body: writing({ key_mode: 'own', connection_id: crypto.randomUUID(), model: 'gpt-4o-mini' }), idem: 'k1' }))
        .toMatchObject({ status: 403, body: { error: { code: 'widget_key_forbidden' } } })
      const created = await widget('POST', '/previews', { body: writing({ key_mode: 'own', connection_id: connection, model: 'gpt-4o-mini', generate_images: true, image_source: 'connection' }), idem: 'k2' })
      expect(created.status).toBe(202)
      expect(await db.selectFrom('jobs').select(['key_mode', 'image_model_code']).where('id', '=', (created.body as { job_id: string }).job_id).executeTakeFirst())
        .toEqual({ key_mode: 'own', image_model_code: 'gpt-image-1' })
    })

    it('key trên website: viết và tạo ảnh bằng key website gửi kèm', async () => {
      const web = { key_mode: 'own', base_url: 'https://api.openai.com/v1', api_key: 'sk-website', model: 'gpt-4.1-mini' }
      expect(await widget('POST', '/previews', { body: writing({ ...web, generate_images: true }), idem: 'w1' }))
        .toMatchObject({ status: 422, body: { error: { code: 'images_not_available' } } })
      expect(await widget('POST', '/previews', { body: writing({ image_api_key: 'sk-image', image_model: 'gpt-image-1', generate_images: true, image_source: 'service' }), idem: 'w2' }))
        .toMatchObject({ status: 400, body: { error: { code: 'connection_conflict' } } })
      // Nguồn ảnh độc lập với nguồn viết: viết bằng hạn mức của CRM, ảnh bằng key của website.
      const mixed = await widget('POST', '/previews', { body: writing({ generate_images: true, image_source: 'web', image_base_url: 'https://api.openai.com/v1', image_api_key: 'sk-image', image_model: 'gpt-image-1' }), idem: 'w4' })
      expect(mixed.status).toBe(202)
      const mixedId = (mixed.body as { job_id: string }).job_id
      expect(await db.selectFrom('jobs').select(['key_mode', 'image_model_code', 'image_provider_code']).where('id', '=', mixedId).executeTakeFirst())
        .toEqual({ key_mode: 'service', image_model_code: 'gpt-image-1', image_provider_code: 'own' })
      expect(await db.selectFrom('quota_reservations').select(['charge_key', 'quota_mode']).where('job_id', '=', mixedId).execute())
        .toEqual([{ charge_key: 'article', quota_mode: 'articles' }])
      const created = await widget('POST', '/previews', { body: writing({ ...web, generate_images: true, image_api_key: 'sk-image', image_model: 'gpt-image-1' }), idem: 'w3' })
      expect(created.status).toBe(202)
      const job = await db.selectFrom('jobs').select(['key_mode', 'model_code', 'image_model_code', 'image_connection_encrypted'])
        .where('id', '=', (created.body as { job_id: string }).job_id).executeTakeFirstOrThrow()
      expect(job).toMatchObject({ key_mode: 'own', model_code: 'gpt-4.1-mini', image_model_code: 'gpt-image-1', image_connection_encrypted: expect.any(String) })
    })
  })
})
