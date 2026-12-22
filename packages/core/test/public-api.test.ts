import { generateKeyPairSync, randomBytes, randomUUID, sign, type KeyObject } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, test } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { saveConnection } from '../src/ai/connections.ts'
import { setCreditPrice } from '../src/ai/credits.ts'
import { addModels, connectProvider, type AiContext } from '../src/ai/providers.ts'
import { digest } from '../src/crypto.ts'
import { updateCustomer } from '../src/customers/customers.ts'
import { dateValue, vietnamDay } from '../src/customers/period.ts'
import { createJob } from '../src/jobs/create.ts'
import { claimJob, runJob, type WriterContext } from '../src/jobs/writer.ts'
import { siteProofMessage } from '../src/public/site-auth.ts'
import { handlePublic, type PublicContext } from '../src/public/v1.ts'
import { widgetOrigin } from '../src/public/widget-access.ts'
import { createSite, issueSiteToken, issueWebhookSecret, setSigningKey, type SiteContext } from '../src/sites/sites.ts'
import { applyMode } from '../src/system.ts'
import { startFakeOpenAi, type ChatBody, type FakeOpenAi } from './fake-openai.ts'
import { customerWithPackage, registerPackage } from './subscription-fixture.ts'

test('origin của widget phải khớp đúng tên miền website', () => {
  expect(widgetOrigin('https://anphat.vn', 'anphat.vn')).toBe('https://anphat.vn')
  expect(widgetOrigin('https://www.anphat.vn', 'anphat.vn')).toBeNull()
  expect(widgetOrigin('http://anphat.vn', 'anphat.vn')).toBeNull()
  expect(widgetOrigin('https://anphat.vn/', 'anphat.vn')).toBeNull()
  expect(widgetOrigin('http://localhost:8000', 'localhost:8000')).toBeNull()
  expect(widgetOrigin('http://localhost:8000', 'localhost:8000', true)).toBe('http://localhost:8000')
})

const encryptionKey = Buffer.alloc(32, 3)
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
    customerId = await customerWithPackage(db, { kind: 'articles', dailyLimit: 5, quantity: 50, models: [model] })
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

  const addImageModel = async () => {
    const studio = await connectProvider(writer, { purpose: 'image', name: 'Studio', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    const [code] = await addModels(writer, studio.code, 'image', ['gpt-image-1'])
    // Gói theo số bài: chỉ được dùng model ảnh vừa thêm, không được dùng model "other-image".
    await db.insertInto('ai_models').values({ code: 'other-image', provider_code: studio.code, purpose: 'image', upstream_model: 'other-image', display_name: 'Khác' }).execute()
    await db.updateTable('subscriptions').set({ image_models: JSON.stringify([code]), image_limit: null }).where('customer_id', '=', customerId).execute()
    return code!
  }
  const holds = (jobId: string) => db.selectFrom('quota_reservations').select(['charge_key', 'quota_mode', 'status', 'amount', 'quota_day'])
    .where('job_id', '=', jobId).orderBy('charge_key').execute()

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
    const imageModel = await addImageModel()
    // Chỉ thấy và chỉ dùng được model ảnh đã chọn trong gói.
    expect((await call('GET', '/v1/models')).body).toMatchObject({ image_models: [{ model: imageModel }] })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ generate_images: true, image_model: 'other-image' }), idem: 'photo-0' }))
      .toMatchObject({ status: 403, body: { error: { code: 'model_not_allowed' } } })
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

  it('4 POST cùng lúc cùng mã trả về cùng bài, chỉ tạo một nhóm và giữ một lượt', async () => {
    const idem = 'parallel-1'
    const post = () => call('POST', '/v1/article-jobs', { body: writing(), idem })
    const results = await Promise.all(Array.from({ length: 4 }, post))
    const jobs = await db.selectFrom('jobs').select('id').execute()
    expect(jobs).toHaveLength(1)
    for (const result of results) expect(result).toMatchObject({ status: 202, body: { job_id: jobs[0]!.id } })
    expect(await db.selectFrom('article_groups').select('id').execute()).toHaveLength(1)
    expect(await holds(jobs[0]!.id)).toMatchObject([{ quota_mode: 'articles', status: 'reserved' }])
    await updateCustomer(db, 'company', customerId, { name: 'Khách', access: { kind: 'own' } })
    expect(await post()).toMatchObject({ status: 202, body: { job_id: jobs[0]!.id } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ keyword: 'khác' }), idem }))
      .toMatchObject({ status: 409, body: { error: { code: 'idempotency_conflict' } } })
  })

  it('gói đổi ngay trước khi khóa khách: cả hai chiều đều ghi đúng gói và chốt đúng số lượt', async () => {
    const actor = { mode: 'company', role: 'admin', customerId: null } as const
    const input = { siteId, keyword: 'đàn guitar', length: 800, autoDeliver: false, key: { source: 'service' as const, model } }
    for (const kind of ['unlimited', 'articles'] as const) {
      const { jobId } = await createJob(db, actor, input, new Date(), {
        guard: async tx => {
          await tx.updateTable('customers').set({ quota_mode: kind === 'articles' ? 'subscription' : kind }).where('id', '=', customerId).execute()
        },
      })
      expect(await db.selectFrom('jobs').select('quota_mode').where('id', '=', jobId).executeTakeFirst()).toEqual({ quota_mode: kind })
      expect(await write()).toBe('ready')
      expect(await holds(jobId)).toMatchObject(kind === 'unlimited' ? [] : [{ quota_mode: 'articles', status: 'used' }])
    }
  })

  it('single dùng model CRM không giới hạn, company giữ nguyên gói và kỳ hiệu lực cũ', async () => {
    const plans = {
      own: () => updateCustomer(db, 'company', customerId, { name: 'Khách', access: { kind: 'own' } }),
      none: async () => {
        await updateCustomer(db, 'company', customerId, { name: 'Khách', access: { kind: 'subscription' } })
        await db.deleteFrom('subscriptions').execute()
      },
      articles: () => registerPackage(db, customerId, { kind: 'articles', quantity: 1, models: [model] }, new Date('2020-01-01')),
      credits: () => registerPackage(db, customerId, { kind: 'credits', quantity: 10, creditValueVnd: 1000, maxLength: 600 }),
    }
    for (const [kind, setup] of Object.entries(plans)) {
      await setup()
      const stored = async () => [await db.selectFrom('customers').selectAll().where('id', '=', customerId).execute(), await db.selectFrom('subscriptions').selectAll().orderBy('starts_at').execute()]
      const original = await stored()
      await applyMode(db, 'single')
      ctx.mode = 'single'
      expect(await call('GET', '/v1/models')).toMatchObject({ status: 200, body: { key_mode: 'service', data: [{ model }] } })
      expect(await call('GET', '/v1/usage')).toMatchObject({
        status: 200, body: { key_mode: 'service', active: true, max_length: null, day: null, month: null },
      })
      expect(await call('GET', '/v1/widget/models', { sign: false, headers: { origin } }))
        .toMatchObject({ status: 200, body: { service: { quota_mode: 'unlimited', data: [{ model }] } } })
      const created = await call('POST', '/v1/article-jobs', {
        body: writing({ scheduled_at: new Date(Date.now() + 3600_000).toISOString() }), idem: kind,
      })
      expect(created.status).toBe(202)
      const jobId = (created.body as { job_id: string }).job_id
      expect(await call('PATCH', `/v1/schedules/${jobId}`, { body: { length: 1000 }, ifMatch: '"1"' })).toMatchObject({ status: 200 })
      expect(await call('POST', '/v1/widget/previews', { sign: false, headers: { origin }, body: writing(), idem: 'widget-' + kind }))
        .toMatchObject({ status: 202 })
      const crm = await createJob(db, { mode: 'single', role: 'admin', customerId: null },
        { siteId, keyword: 'đàn', length: 900, key: { source: 'service', model }, autoDeliver: false })
      expect(crm.status).toBe('queued')
      expect(await db.selectFrom('jobs').select('id').where('quota_mode', '<>', 'unlimited').execute()).toEqual([])
      expect(await db.selectFrom('quota_reservations').select('id').execute()).toEqual([])
      await applyMode(db, 'company')
      ctx.mode = 'company'
      expect(await stored()).toEqual(original)
    }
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
    await registerPackage(db, customerId, { kind: 'articles', quantity: 50, models: [model], maxLength: 700 }, new Date(), 'now')
    expect(await call('POST', '/v1/article-jobs', { body: writing(), idem: 'q10' })).toMatchObject({ status: 400, body: { error: { code: 'length_limit', details: { max_length: 700 } } } })
    expect(await call('POST', '/v1/article-jobs', { body: writing({ length: 700, mode: 'scheduled' }), idem: 'q11' })).toMatchObject({ status: 400, body: { error: { code: 'invalid_schedule_time' } } })
  })

  it('đổi lịch sang gói sau phải đủ cả lượt viết và ảnh, nếu thiếu thì giữ nguyên lịch và cả hai khoản cũ', async () => {
    const imageModels = [await addImageModel()]
    const content = { kind: 'articles' as const, quantity: 50, imageLimit: 3, models: [model], imageModels }
    await registerPackage(db, customerId, content, new Date(), 'now')
    await registerPackage(db, customerId, content, new Date(), 'after')
    const first = dateValue(vietnamDay(new Date(Date.now() + 10 * 86_400_000)))
    const later = dateValue(vietnamDay(new Date(Date.now() + 40 * 86_400_000)))
    const create = async (when: Date, idem: string) => {
      const response = await call('POST', '/v1/article-jobs', {
        body: writing({ scheduled_at: when.toISOString(), generate_images: true }), idem,
      })
      expect(response.status).toBe(202)
      return (response.body as { job_id: string }).job_id
    }
    const jobId = await create(first, 'early')
    const second = await create(later, 'late')
    const old = await holds(jobId)
    expect(old).toMatchObject([
      { charge_key: 'article', quota_mode: 'articles', quota_day: first },
      { charge_key: 'images', quota_mode: 'images', quota_day: first, amount: '3.00' },
    ])
    const change = () => call('PATCH', `/v1/schedules/${jobId}`, { ifMatch: '"1"', body: { scheduled_at: later.toISOString() } })
    expect(await change()).toMatchObject({ status: 429, body: { error: { code: 'images_exhausted' } } })
    expect(await holds(jobId)).toEqual(old)
    expect(await db.selectFrom('jobs').select(['scheduled_at', 'version']).where('id', '=', jobId).executeTakeFirst())
      .toEqual({ scheduled_at: first, version: 1 })
    expect(await call('DELETE', `/v1/schedules/${second}`)).toMatchObject({ status: 204 })
    expect(await change()).toMatchObject({ status: 200, body: { version: 2 } })
    expect(await holds(jobId)).toEqual(old.map(row => ({ ...row, quota_day: later })))
    const nextDay = new Date(later.getTime() + 86_400_000)
    expect(await call('PATCH', `/v1/schedules/${jobId}`, { ifMatch: '"2"', body: { scheduled_at: nextDay.toISOString() } }))
      .toMatchObject({ status: 200 })
    expect(await holds(jobId)).toEqual(old.map(row => ({ ...row, quota_day: nextDay })))
  })

  it('chữ dùng key riêng, ảnh dùng Credit: đổi lịch áp giá ảnh hiện tại và kỳ của giờ mới', async () => {
    const imageModel = await addImageModel()
    await registerPackage(db, customerId, { kind: 'credits', quantity: 100, creditValueVnd: 1000 }, new Date(), 'now')
    const at = new Date(Date.now() + 86_400_000)
    const later = new Date(at.getTime() + 2 * 86_400_000)
    await setCreditPrice(db, 'company', imageModel, '0.5')
    const response = await call('POST', '/v1/article-jobs', { idem: 'mixed', body: writing({
      key_mode: 'own', provider: 'openai', api_key: 'sk-website', model: 'my-model',
      scheduled_at: at.toISOString(), generate_images: true, image_model: imageModel,
    }) })
    expect(response.status).toBe(202)
    const jobId = (response.body as { job_id: string }).job_id
    expect(await holds(jobId)).toMatchObject([{ quota_mode: 'credits', amount: '2.00', quota_day: dateValue(vietnamDay(at)) }])
    await setCreditPrice(db, 'company', imageModel, '2')
    expect(await call('PATCH', `/v1/schedules/${jobId}`, { ifMatch: '"1"', body: { scheduled_at: later.toISOString() } }))
      .toMatchObject({ status: 200 })
    expect(await holds(jobId)).toMatchObject([{ quota_mode: 'credits', amount: '6.00', quota_day: dateValue(vietnamDay(later)) }])
  })

  it('use_extra_credits: chọn khi tạo, giữ khi đổi lịch và viết lại, sửa được qua PATCH', async () => {
    await setCreditPrice(db, 'company', model, '50')
    const { id: subscriptionId } = await registerPackage(db, customerId, { kind: 'credits', quantity: 1000, creditValueVnd: 1000 }, new Date(), 'now')
    const plan = (limit: number) => db.updateTable('subscriptions').set({ daily_limit: limit }).where('id', '=', subscriptionId).execute()
    await plan(1)
    await db.insertInto('credit_topups').values({ id: randomUUID(), customer_id: customerId, request_id: randomUUID(), credits: '100' }).execute()
    const at = new Date(Date.now() + 86_400_000)
    const body = (use?: boolean) => writing({ scheduled_at: at.toISOString(), ...(use === undefined ? {} : { use_extra_credits: use }) })
    const extra = async (jobId: string) => Number((await db.selectFrom('quota_reservations').select('extra_amount').where('job_id', '=', jobId).executeTakeFirstOrThrow()).extra_amount)
    expect(await call('POST', '/v1/article-jobs', { body: body(false), idem: 'extra-0' })).toMatchObject({ status: 429, body: { error: { code: 'quota_exhausted' } } })
    const created = await call('POST', '/v1/article-jobs', { body: body(), idem: 'extra-1' })
    expect(created.status).toBe(202)
    const jobId = (created.body as { job_id: string }).job_id
    const held = await extra(jobId)
    expect(held).toBeGreaterThan(0)
    const patch = (version: number, change: object) => call('PATCH', `/v1/schedules/${jobId}`, { ifMatch: `"${version}"`, body: change })
    // Gói không đủ thì không tắt được, khoản giữ cũ còn nguyên.
    expect(await patch(1, { use_extra_credits: false })).toMatchObject({ status: 429 })
    expect(await extra(jobId)).toBe(held)
    await plan(held + 1)
    expect(await patch(1, { use_extra_credits: false })).toMatchObject({ status: 200 })
    expect(await extra(jobId)).toBe(0)
    // Lần đổi sau không gửi lại lựa chọn thì vẫn giữ: bài dài hơn không được lấy Credit mua thêm.
    expect(await patch(2, { length: 1000 })).toMatchObject({ status: 429, body: { error: { code: 'quota_exhausted' } } })
    expect(await patch(2, { length: 700 })).toMatchObject({ status: 200 })
    expect(await db.selectFrom('jobs').select('use_extra_credits').where('id', '=', jobId).executeTakeFirst()).toEqual({ use_extra_credits: 0 })

    await db.updateTable('jobs').set({ status: 'ready', completed_at: new Date() }).where('id', '=', jobId).execute()
    await plan(1)
    const rewrite = (idem: string, change: object) => call('POST', `/v1/articles/${jobId}/rewrites`, { idem, body: change })
    expect(await rewrite('rewrite-0', {})).toMatchObject({ status: 429, body: { error: { code: 'quota_exhausted' } } })
    expect(await rewrite('rewrite-1', { use_extra_credits: true })).toMatchObject({ status: 202 })
  })

  it('lịch viết: tạo, xem, sửa với If-Match, hủy; đến giờ thì viết và gửi webhook', async () => {
    const at = new Date(Date.now() + 2 * 3600_000).toISOString()
    const created = await call('POST', '/v1/article-jobs', { body: writing({ mode: 'scheduled', scheduled_at: at }), idem: 's1' })
    expect(created).toMatchObject({ status: 202, body: { status: 'scheduled', version: 1 } })
    const jobId = (created.body as { job_id: string }).job_id
    const list = await call('GET', '/v1/schedules')
    expect(list).toMatchObject({ status: 200, body: { data: [{ job_id: jobId, status: 'scheduled', version: 1, keyword: 'đàn guitar', exclude_content_ids: [] }] } })
    expect(await call('GET', '/v1/schedules?q=guitar')).toMatchObject({ status: 200, body: { data: [{ job_id: jobId }] } })
    expect(await call('GET', '/v1/schedules?q=ukulele')).toMatchObject({ status: 200, body: { data: [], next_cursor: null } })
    const tooFar = new Date(Date.now() + 400 * 86_400_000).toISOString()
    expect(await call('PATCH', `/v1/schedules/${jobId}`, { body: { scheduled_at: tooFar }, ifMatch: '"1"' }))
      .toMatchObject({ status: 400, body: { error: { code: 'invalid_schedule_time' } } })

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

    const request = { body: writing({ mode: 'scheduled', scheduled_at: new Date(Date.now() + 1000).toISOString() }), idem: 's2' }
    const soon = await call('POST', '/v1/article-jobs', request)
    const soonId = (soon.body as { job_id: string }).job_id
    await new Promise(done => setTimeout(done, 1100))
    expect(await call('POST', '/v1/article-jobs', request)).toMatchObject({ status: 202, body: { job_id: soonId } })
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
      // Gói 0 ảnh: không được tạo. Gói có ảnh nhưng không còn model ảnh nào dùng được: chưa sẵn sàng.
      expect(await widget('POST', '/previews', { body: writing({ ...web, generate_images: true }), idem: 'w0' }))
        .toMatchObject({ status: 403, body: { error: { code: 'images_not_allowed' } } })
      await db.updateTable('subscriptions').set({ image_limit: 5 }).where('customer_id', '=', customerId).execute()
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
