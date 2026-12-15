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
import { widgetOrigin, widgetReadToken, widgetSignature } from '../src/public/widget-access.ts'
import { createSite, issueSiteToken, issueWebhookSecret, setSigningKey, type SiteContext } from '../src/sites/sites.ts'
import { setWidgetKey, widgetKeyState } from '../src/sites/widget.ts'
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
    ctx = { db, encryptionKey, publicUrl: 'https://crm.test', production: true }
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
    const tokenHash = () => digest(token)
    const grant = (expires = Math.floor(Date.now() / 1000) + 600) => ({
      origin, 'x-widget-expires': String(expires), 'x-widget-signature': widgetSignature(tokenHash(), siteId, origin, String(expires)),
    })
    const widget = (method: string, path: string, options: Call = {}) => call(method, `/v1/widget/${siteId}${path}`, { token: null, ...options })

    it('CORS và quyền: sai origin bị chặn, lỗi vẫn có header CORS', async () => {
      expect(await widget('GET', '/models', { sign: false, headers: { origin: 'https://evil.vn' } })).toMatchObject({ status: 403, body: { error: { code: 'invalid_widget_origin' } } })
      const denied = await widget('GET', '/models', { sign: false, headers: { origin } })
      expect(denied).toMatchObject({ status: 401, headers: { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } })
      const preflight = await widget('OPTIONS', '/previews', { sign: false, headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, idempotency-key, x-site-proof' } })
      expect(preflight).toMatchObject({ status: 204, headers: { 'Access-Control-Allow-Origin': origin, 'Access-Control-Max-Age': '600', 'Access-Control-Allow-Methods': 'POST' } })
      expect(await widget('OPTIONS', '/previews', { sign: false, headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' } })).toMatchObject({ status: 403 })
      const expired = await widget('GET', '/models', { sign: false, headers: grant(Math.floor(Date.now() / 1000) - 1) })
      expect(expired).toMatchObject({ status: 401, body: { error: { code: 'widget_grant_expired' } } })
      const models = await widget('GET', '/models', { sign: false, headers: grant() })
      expect(models).toMatchObject({ status: 200, body: { key_mode: 'service', data: [{ model }], proof_required: true, grant_expires_at: expect.any(Number) } })
    })

    it('tạo bản xem trước bằng chữ ký website, đọc kết quả bằng read_token', async () => {
      const created = await widget('POST', '/previews', { body: writing(), idem: 'widget-1', headers: grant() })
      expect(created).toMatchObject({ status: 202, body: { status: 'queued', read_token: expect.stringMatching(/^[a-f0-9]{64}$/) } })
      const { job_id: jobId, read_token: readToken } = created.body as { job_id: string, read_token: string }
      expect(readToken).toBe(widgetReadToken(tokenHash(), siteId, customerId, origin, jobId))
      expect(await widget('GET', `/previews/${jobId}`, { sign: false, headers: { origin, 'x-widget-read-token': '0'.repeat(64) } })).toMatchObject({ status: 401 })
      expect(await write()).toBe('ready')
      const status = await widget('GET', `/previews/${jobId}`, { sign: false, headers: { origin, 'x-widget-read-token': readToken } })
      expect(status).toMatchObject({ status: 200, body: { status: 'ready', scheduled_at: null, delivery_status: null } })
      const result = await widget('GET', `/previews/${jobId}/result`, { sign: false, headers: { origin, 'x-widget-read-token': readToken } })
      expect(result).toMatchObject({ status: 200, headers: { 'Access-Control-Allow-Origin': origin } })
      // Bài tạo qua API máy chủ không đọc được qua widget.
      const server = await call('POST', '/v1/article-jobs', { body: writing(), idem: 'server-1' })
      const serverId = (server.body as { job_id: string }).job_id
      expect(await widget('GET', `/previews/${serverId}`, { sign: false, headers: { origin, 'x-widget-read-token': widgetReadToken(tokenHash(), siteId, customerId, origin, serverId) } })).toMatchObject({ status: 404 })
    })

    it('dùng key đã lưu trong CRM qua widget_key', async () => {
      await db.insertInto('users').values({ id: crypto.randomUUID(), customer_id: customerId, username: 'khach', display_name: 'Khách', role: 'customer', enabled: 1, password_hash: 'x' }).execute()
      const connection = await saveConnection({ db, encryptionKey, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }, 'company', customerId, 'u1',
        { name: 'Key', baseUrl: fake.baseUrl, apiKey: fake.apiKey, purpose: 'text', model: 'gpt-4o-mini' })
      const state = await widgetKeyState(db, 'company', customerId, siteId)
      await setWidgetKey(db, 'company', customerId, siteId, connection, state.revision)
      const models = await widget('GET', '/models', { sign: false, headers: grant() })
      const key = (models.body as { widget_key: { id: string, model: string } }).widget_key
      expect(key).toMatchObject({ model: 'gpt-4o-mini' })
      expect(await widget('POST', '/previews', { body: writing({ key_mode: 'own', widget_key: key.id, model: 'khac' }), idem: 'k1', headers: grant() }))
        .toMatchObject({ status: 403, body: { error: { code: 'widget_key_forbidden' } } })
      const created = await widget('POST', '/previews', { body: writing({ key_mode: 'own', widget_key: key.id, model: 'gpt-4o-mini' }), idem: 'k2', headers: grant() })
      expect(created.status).toBe(202)
      expect(await db.selectFrom('jobs').select('key_mode').where('id', '=', (created.body as { job_id: string }).job_id).executeTakeFirst()).toEqual({ key_mode: 'own' })
    })
  })
})
