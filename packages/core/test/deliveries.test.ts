import { createHmac, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it, test } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { addModels, connectProvider, type AiContext } from '../src/ai/providers.ts'
import { createCustomer } from '../src/customers/customers.ts'
import {
  cancelPublication, claimDelivery, getDelivery, listDeliveries, readyMaxAttempts, recoverExpiredDeliveries, runDelivery, sendArticle, sendUpdate,
  type DeliveryContext,
} from '../src/deliveries/deliveries.ts'
import { parseAcknowledgement, webhookSignature } from '../src/deliveries/webhook.ts'
import { createJob, type Actor, type CreateJobInput } from '../src/jobs/create.ts'
import { articleRevisions, editableArticle, editArticle, maxRevisions, restoreRevision } from '../src/jobs/edit.ts'
import { getJob, quoteRewrite, rewriteJob } from '../src/jobs/manage.ts'
import { deleteOldData } from '../src/settings/retention.ts'
import { retentionImpact } from '../src/settings/runtime.ts'
import { claimJob, runJob, type WriterContext } from '../src/jobs/writer.ts'
import { createSite, issueWebhookSecret, type SiteContext } from '../src/sites/sites.ts'
import { applyMode } from '../src/system.ts'
import { startFakeOpenAi, type ChatBody, type FakeOpenAi } from './fake-openai.ts'
import { customerWithPackage } from './subscription-fixture.ts'

test('chữ ký webhook khớp cách website PHP kiểm tra', () => {
  const message = { secret: 'khoa-webhook', timestamp: '1760000000', event: 'article.ready' as const, eventId: 'e1', jobId: 'j1', clientRequestId: 'r1', body: '[{"Title":"A"}]' }
  const expected = 'sha256=' + createHmac('sha256', 'khoa-webhook').update('1760000000\narticle.ready\ne1\nj1\nr1\n[{"Title":"A"}]').digest('hex')
  expect(webhookSignature(message)).toBe(expected)
})

test('xác nhận của website', () => {
  expect(parseAcknowledgement({ success: true, id_post: 12 })).toEqual({ success: true, id_post: 12 })
  expect(parseAcknowledgement({ success: true, id_post: ' abc ' })).toEqual({ success: true, id_post: 'abc' })
  for (const bad of [null, [], { success: 'true', id_post: 1 }, { success: true }, { success: true, id_post: 0 }, { success: true, id_post: 1.5 },
    { success: true, id_post: '' }, { success: true, id_post: 'a\nb' }, { success: true, id_post: 'x'.repeat(161) }, { success: false, id_post: 1 }]) {
    expect(parseAcknowledgement(bad)).toBeNull()
  }
})

const encryptionKey = Buffer.alloc(32, 9)

interface Received { headers: IncomingHttpHeaders, body: string }

describeDb('gửi bài về website', () => {
  let db: Database
  let fake: FakeOpenAi
  let website: Server
  let hookUrl: string
  let mediaDir: string
  const received: Received[] = []
  let reply: (request: Received) => { status: number, body: string } = () => ({ status: 200, body: '{"success":true,"id_post":101}' })
  let writer: WriterContext
  let ctx: DeliveryContext
  let siteId: string
  let customerId: string
  let secret: string
  let failArticle = false

  beforeAll(async () => {
    fake = await startFakeOpenAi()
    mediaDir = await mkdtemp(join(tmpdir(), 'crm-media-'))
    website = createServer((request, response) => {
      const chunks: Buffer[] = []
      request.on('data', chunk => chunks.push(chunk as Buffer))
      request.on('end', () => {
        const item = { headers: request.headers, body: Buffer.concat(chunks).toString('utf8') }
        received.push(item)
        const { status, body } = reply(item)
        response.writeHead(status, { 'content-type': 'application/json' })
        response.end(body)
      })
    })
    await new Promise<void>(done => website.listen(0, '127.0.0.1', done))
    hookUrl = `http://127.0.0.1:${(website.address() as AddressInfo).port}/crm-hook`
  })
  afterAll(async () => {
    await db?.destroy()
    await fake.close()
    website.closeAllConnections()
    website.close()
    await rm(mediaDir, { recursive: true, force: true })
  })

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await applyMode(db, 'company')
    received.length = 0
    failArticle = false
    reply = () => ({ status: 200, body: '{"success":true,"id_post":101}' })
    fake.chat = body => {
      const system = body.messages[0]?.content ?? ''
      if (system.startsWith('Bạn là biên tập viên lập dàn ý')) return { content: JSON.stringify({ title: 'T', sections: ['Một', 'Hai', 'Ba'].map(heading => ({ heading })) }) }
      if (system.startsWith('Bạn là biên tập viên SEO')) return { content: '{}' }
      if (failArticle) return { status: 401, error: 'bad key' }
      return { content: JSON.stringify({ Title: 'Chọn đàn guitar', SeoTitle: 'Chọn đàn guitar', Content: '<h2>Một</h2><p>A</p><h2>Hai</h2><p>B</p><h2>Ba</h2><p>C</p>', Slug: 'chon-dan', Desc: 'd', Description: 'm', Keywords: ['đàn guitar'] }) }
    }
    const ai: AiContext = { db, encryptionKey, policy: { allowPrivate: true } }
    const provider = await connectProvider(ai, { name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    const [model] = await addModels(ai, provider.code, 'text', ['gpt-4o-mini'])
    const studio = await connectProvider(ai, { purpose: 'image', name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    const imageModels = await addModels(ai, studio.code, 'image', ['gpt-image-1'])
    customerId = await customerWithPackage(db, { kind: 'articles', quantity: 100, models: [model!], imageModels })
    const sites: SiteContext = { db, encryptionKey, sitePolicy: { allowPrivate: true } }
    siteId = await createSite(sites, { mode: 'company', customerId: null }, { customerId, name: 'Blog', domain: 'anphat.vn', webhookUrl: hookUrl })
    secret = await issueWebhookSecret(sites, { mode: 'company', customerId: null }, siteId)
    writer = { db, encryptionKey, mediaDir, policy: { allowPrivate: true }, imageRetryDelayMs: 0 }
    ctx = { db, encryptionKey, publicUrl: 'https://crm.test', mediaDir, sitePolicy: { allowPrivate: true } }
  })

  const admin: Actor = { mode: 'company', role: 'admin', customerId: null }
  const written = async (over: Partial<CreateJobInput> = {}, now?: Date) => {
    const { jobId } = await createJob(db, admin, { siteId, keyword: 'đàn guitar', length: 800, autoDeliver: false, key: { source: 'service' }, ...over }, now)
    const claim = await claimJob(writer, over.scheduleAt ?? undefined)
    if (claim) await runJob(writer, claim)
    return jobId
  }
  const deliverNext = async (now?: Date) => {
    const claim = await claimDelivery(ctx, now)
    return claim ? runDelivery(ctx, claim) : null
  }
  const delivery = (jobId: string) => db.selectFrom('deliveries').selectAll().where('job_id', '=', jobId).executeTakeFirstOrThrow()
  const later = (minutes: number) => new Date(Date.now() + minutes * 60_000)

  it.each([[30, 90], [90, 30], [30, 0]])('lưu bài %i ngày, lưu giao %i ngày, dự báo khớp và không gửi trùng', async (articleRetentionDays, deliveryRetentionDays) => {
    const jobId = await written({ autoDeliver: true })
    expect(await deliverNext()).toBe('delivered')
    const policy = { articleRetentionDays, deliveryRetentionDays }
    await db.insertInto('settings').values({ section: 'runtime', settings: JSON.stringify(policy) }).execute()
    const now = later(40 * 24 * 60)
    const expected = { articles: articleRetentionDays === 30 ? 1 : 0, deliveries: 1 }
    expect(await retentionImpact(db, policy, now)).toEqual(expected)
    expect(await deleteOldData(db, policy, now)).toEqual(expected)
    expect(await db.selectFrom('deliveries').select('id').execute()).toHaveLength(0)
    if (!expected.articles) {
      expect((await getJob(db, admin, jobId, 'https://crm.test')).sendAction).toBeNull()
      await expect(sendArticle(db, admin, jobId)).rejects.toMatchObject({ code: 'conflict' })
      expect(await deliverNext()).toBeNull()
    }
    expect(received).toHaveLength(1)
  })

  it('tự gửi khi viết xong: header, chữ ký, nội dung, lưu id_post', async () => {
    const jobId = await written({ autoDeliver: true, generateImages: true, clientRequestId: 'laravel-req-1' })
    expect(await deliverNext()).toBe('delivered')
    expect(received).toHaveLength(1)
    const [{ headers, body }] = received as [Received]
    const row = await delivery(jobId)
    expect(headers).toMatchObject({ 'x-article-event': 'article.ready', 'x-event-id': row.id, 'x-job-id': jobId, 'x-client-request-id': 'laravel-req-1', 'content-type': 'application/json' })
    const signed = [headers['x-timestamp'], 'article.ready', row.id, jobId, 'laravel-req-1', body].join('\n')
    expect(headers['x-signature']).toBe('sha256=' + createHmac('sha256', secret).update(signed).digest('hex'))
    const payload = JSON.parse(body)
    expect(payload).toHaveLength(1)
    expect(Object.keys(payload[0]).sort()).toEqual(['Content', 'Desc', 'Description', 'FocusKeyword', 'Image', 'Images', 'Keywords', 'SeoTitle', 'Slug', 'Title'])
    expect(payload[0].Image.Url).toMatch(/^https:\/\/crm\.test\/media\//)
    expect(payload[0].Content.match(/<figure>/g)).toHaveLength(2)
    expect(payload[0].Content.match(/<figcaption>[^<]+<\/figcaption><\/figure>/g)).toHaveLength(2)
    const files = await db.selectFrom('article_images as i').innerJoin('media_files as m', 'i.media_id', 'm.id')
      .select(['i.slot', 'i.alt', 'i.caption', 'm.id', 'm.file_path', 'm.width', 'm.height'])
      .where('i.job_id', '=', jobId).orderBy('i.slot').execute()
    expect(payload[0].Images).toHaveLength(3)
    for (const file of files) {
      const img = payload[0].Images[file.slot]
      const name = file.file_path.split('/').at(-1)!
      expect(name).toMatch(/^[a-z0-9-]+-[a-f0-9]{12}\.webp$/)
      expect(img).toEqual({
        Slot: file.slot, Role: file.slot === 0 ? 'cover' : 'inline', FileName: name, Url: `https://crm.test/media/${name}`,
        Alt: file.alt, Caption: file.caption, Width: file.width, Height: file.height, MimeType: 'image/webp',
        Base64: (await readFile(join(mediaDir, file.file_path))).toString('base64'),
      })
      if (!file.slot) {
        expect(payload[0].Image).toEqual({ Url: img.Url, Alt: img.Alt })
        expect(payload[0].Content).not.toContain(img.Url)
      } else {
        expect(payload[0].Content).toContain(`src="${img.Url}"`)
        expect(payload[0].Content).toContain(`<figcaption>${img.Caption}</figcaption>`)
      }
      expect(payload[0].Content).not.toContain(img.Base64)
    }
    expect(row).toMatchObject({ status: 'delivered', attempt_count: 1, http_status: 200, id_post: 101, lease_token: null })
    expect(await db.selectFrom('media_files').select('delivered_at').where('delivered_at', 'is', null).execute()).toEqual([])
    const detail = await getDelivery(db, admin, row.id)
    expect(detail.attempts).toMatchObject([{ httpStatus: 200, idPost: 101 }])
    expect((await listDeliveries(db, admin)).items).toMatchObject([{ jobId, siteName: 'Blog', status: 'delivered', idPost: 101 }])
    // Không gửi lại bài đã gửi.
    expect(await deliverNext(later(60))).toBeNull()
    expect(await sendArticle(db, admin, jobId, { retry: true })).toMatchObject({ changed: false, status: 'delivered' })
  })

  it('gửi thủ công giữ nguyên ảnh khi thử lại, bỏ ảnh đã gỡ và ảnh lỗi, dùng alt khi bài cũ thiếu caption', async () => {
    const jobId = await written({ generateImages: true })
    await db.updateTable('article_images').set({ status: 'removed' }).where('job_id', '=', jobId).where('slot', '=', 0).execute()
    await db.updateTable('article_images').set({ status: 'failed', media_id: null }).where('job_id', '=', jobId).where('slot', '=', 1).execute()
    await db.updateTable('article_images').set({ caption: null, alt: 'Ảnh trong bài' }).where('job_id', '=', jobId).where('slot', '=', 2).execute()
    await sendArticle(db, admin, jobId)
    reply = () => ({ status: 503, body: '' })
    expect(await deliverNext()).toBe('pending')
    const [article] = JSON.parse(received[0]!.body)
    expect(article).not.toHaveProperty('Image')
    expect(article.Images).toMatchObject([{ Role: 'inline', Slot: 2, Caption: 'Ảnh trong bài' }])
    expect(article.Content).toContain('<figcaption>Ảnh trong bài</figcaption>')
    expect(article.PublishAt).toBeTruthy()
    reply = () => ({ status: 200, body: '{"success":true,"id_post":123}' })
    expect(await deliverNext(later(6))).toBe('delivered')
    expect(received[1]!.body).toBe(received[0]!.body)
    expect(await db.selectFrom('media_files').select('id').where('delivered_at', 'is not', null).execute()).toHaveLength(1)
  })

  it('worker thiếu file WebP thì chờ thử lại, không gửi JSON thiếu ảnh', async () => {
    const jobId = await written({ generateImages: true, autoDeliver: true })
    const claim = (await claimDelivery(ctx))!
    expect(await runDelivery({ ...ctx, mediaDir: join(mediaDir, 'missing') }, claim)).toBe('pending')
    expect(received).toHaveLength(0)
    expect((await delivery(jobId)).error_message).toMatch(/ảnh đại diện.*MEDIA_DIR/)
    expect(await deliverNext(later(6))).toBe('delivered')
    expect(JSON.parse(received[0]!.body)[0].Images).toHaveLength(3)
  })

  it('website chưa xác nhận: gửi lại sau 5 phút, tối đa 4 lần, rồi gửi lại thủ công', async () => {
    reply = () => ({ status: 200, body: '<html>OK</html>' })
    const jobId = await written({ autoDeliver: true })
    expect(await deliverNext()).toBe('pending')
    const first = await delivery(jobId)
    expect(JSON.parse(received[0]!.body)[0]).not.toHaveProperty('Images')
    expect(first).toMatchObject({ status: 'pending', attempt_count: 1, http_status: 200 })
    expect(first.error_message).toMatch(/success/)
    expect(first.next_attempt_at!.getTime() - Date.now()).toBeGreaterThan(4.9 * 60_000)
    expect(await deliverNext()).toBeNull()
    await db.insertInto('settings').values({ section: 'runtime', settings: JSON.stringify({ webhookRetryMinutes: 1 }) }).execute()
    reply = () => ({ status: 503, body: '' })
    expect(await deliverNext(later(10))).toBe('pending')
    expect((await delivery(jobId)).next_attempt_at!.getTime() - Date.now()).toBeLessThan(61_000)
    expect(await deliverNext(later(10))).toBe('pending')
    expect(await deliverNext(later(10))).toBe('failed')
    expect(await delivery(jobId)).toMatchObject({ status: 'failed', attempt_count: readyMaxAttempts, http_status: 503, next_attempt_at: null })
    expect(new Set(received.map(item => item.headers['x-event-id'])).size).toBe(1)
    expect((await getJob(db, admin, jobId, 'https://crm.test')).sendAction).toBe('retry')

    reply = () => ({ status: 201, body: '{"success":true,"id_post":"bai-77"}' })
    expect(await sendArticle(db, admin, jobId, { retry: true })).toMatchObject({ changed: true, status: 'pending' })
    expect(await deliverNext()).toBe('delivered')
    expect(await delivery(jobId)).toMatchObject({ status: 'delivered', attempt_count: 1, id_post: 'bai-77' })
    expect(await db.selectFrom('delivery_attempts').select('id').execute()).toHaveLength(5)
  })

  it('bài lỗi không gửi webhook; lượt article.failed cũ còn chờ cũng không gửi', async () => {
    failArticle = true
    const jobId = await written({ autoDeliver: true })
    expect(await db.selectFrom('deliveries').select('id').where('job_id', '=', jobId).execute()).toEqual([])
    await db.insertInto('deliveries').values({ id: randomUUID(), job_id: jobId, event: 'article.failed', status: 'pending', next_attempt_at: new Date() }).execute()
    expect(await deliverNext()).toBeNull()
    expect(received).toEqual([])
  })

  it('"Gửi bài" cho bài viết ngay: ghi PublishAt một lần, bấm lại không gửi trùng', async () => {
    const jobId = await written()
    expect((await getJob(db, admin, jobId, 'https://crm.test')).sendAction).toBe('send')
    expect(await db.selectFrom('deliveries').select('id').execute()).toEqual([])
    const other: Actor = { mode: 'company', role: 'customer', customerId: await createCustomer(db, 'company', { name: 'Khác', access: { kind: 'own' } }) }
    await expect(sendArticle(db, other, jobId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(sendArticle(db, admin, jobId, { retry: true })).rejects.toMatchObject({ code: 'conflict' })
    const sent = await sendArticle(db, admin, jobId)
    expect(sent).toMatchObject({ changed: true, status: 'pending' })
    expect(await sendArticle(db, admin, jobId)).toEqual({ deliveryId: sent.deliveryId, status: 'pending', changed: false })
    reply = () => ({ status: 500, body: '' })
    expect(await deliverNext()).toBe('pending')
    reply = () => ({ status: 200, body: '{"success":true,"id_post":5}' })
    expect(await deliverNext(later(6))).toBe('delivered')
    const [a, b] = received.map(item => JSON.parse(item.body)[0].PublishAt)
    expect(a).toBe(b)
    expect(new Date(a).getTime()).toBeLessThanOrEqual(Date.now())

    const unready = await createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId, name: 'B', domain: 'b.vn' })
    const job2 = await written({ siteId: unready })
    expect((await getJob(db, admin, job2, 'https://crm.test')).sendAction).toBe('configure')
    await expect(sendArticle(db, admin, job2)).rejects.toMatchObject({ code: 'not_available' })
  })

  it('hủy lịch đăng: chưa viết thì hủy bài; đã viết thì không gửi; đã gửi thì không hủy được', async () => {
    const at = later(120)
    const scheduled = await createJob(db, admin, { siteId, keyword: 'đàn', length: 800, autoDeliver: true, key: { source: 'service' }, scheduleAt: at })
    expect(await cancelPublication(db, admin, scheduled.jobId)).toBe('job_canceled')
    expect(await db.selectFrom('quota_reservations').select('status').where('job_id', '=', scheduled.jobId).execute()).toEqual([{ status: 'released' }])

    const ready = await written({ autoDeliver: true, scheduleAt: at })
    expect((await delivery(ready)).next_attempt_at!.getTime()).toBe(at.getTime())
    expect(await deliverNext()).toBeNull()
    expect(await cancelPublication(db, admin, ready)).toBe('publication_canceled')
    expect(await db.selectFrom('deliveries').select('id').where('job_id', '=', ready).execute()).toEqual([])
    expect((await getJob(db, admin, ready, 'https://crm.test'))).toMatchObject({ publicationCanceled: true, sendAction: null })
    await expect(sendArticle(db, admin, ready)).rejects.toMatchObject({ code: 'conflict' })

    // Hủy lúc đang viết: viết xong vẫn giữ bài nhưng không tạo lệnh gửi.
    const writingId = (await createJob(db, admin, { siteId, keyword: 'đàn', length: 800, autoDeliver: true, key: { source: 'service' }, scheduleAt: at })).jobId
    const claim = (await claimJob(writer, at))!
    expect(await cancelPublication(db, admin, writingId)).toBe('publication_canceled')
    expect((await runJob(writer, claim)).outcome).toBe('ready')
    expect(await db.selectFrom('deliveries').select('id').where('job_id', '=', writingId).execute()).toEqual([])

    const sentId = await written({ autoDeliver: true, scheduleAt: at })
    reply = () => ({ status: 500, body: '' })
    expect(await deliverNext(at)).toBe('pending')
    await expect(cancelPublication(db, admin, sentId)).rejects.toThrow(/đã bắt đầu gửi/)
  })

  it('worker dừng giữa lúc gửi: ghi gián đoạn và gửi lại; worker cũ không ghi đè', async () => {
    const jobId = await written({ autoDeliver: true })
    const claim = (await claimDelivery(ctx))!
    expect(await recoverExpiredDeliveries(ctx)).toBe(0)
    expect(await recoverExpiredDeliveries(ctx, later(2))).toBe(1)
    expect(await delivery(jobId)).toMatchObject({ status: 'pending', lease_token: null, error_message: expect.stringMatching(/gián đoạn/) })
    expect(await db.selectFrom('delivery_attempts').select('finished_at').where('finished_at', 'is', null).execute()).toEqual([])
    expect(await runDelivery(ctx, claim)).toBe('lost')
    expect(received).toHaveLength(0)
  })

  it('mặc định chặn webhook ở http hoặc mạng nội bộ, không tự gửi lặp', async () => {
    const jobId = await written({ autoDeliver: true })
    const strict = { ...ctx, sitePolicy: { allowPrivate: false } }
    const claim = (await claimDelivery(strict))!
    expect(await runDelivery(strict, claim)).toBe('failed')
    expect((await delivery(jobId)).error_message).toMatch(/không được phép/)
    expect(received).toHaveLength(0)
  })

  const edited = async (jobId: string, change: Partial<Awaited<ReturnType<typeof editableArticle>>>, actor = admin) => {
    const current = await editableArticle(db, actor, jobId)
    return editArticle(db, actor, jobId, { ...current, ...change }, null)
  }

  it('sửa bài: lọc HTML, chấm lại SEO, giữ bản trước và khôi phục được', async () => {
    const jobId = await written()
    const before = await db.selectFrom('articles').selectAll().where('job_id', '=', jobId).executeTakeFirstOrThrow()
    const current = await editableArticle(db, admin, jobId)
    expect(current).toMatchObject({ title: 'Chọn đàn guitar', slug: 'chon-dan', keywords: ['đàn guitar'], editedAt: null })

    // Không đổi gì thì không tạo bản lưu.
    expect(await editArticle(db, admin, jobId, current, null)).toEqual({ version: current.version, changed: false })
    expect(await articleRevisions(db, admin, jobId)).toEqual([])

    const content = '<h2>Một</h2><div>Đoạn <b>mới</b> về đàn guitar<script>alert(1)</script></div><p onclick="x()">Hai <a href="https://anphat.vn/day-dan">dây đàn</a><img src="https://evil.example/a.png"></p>'
    const saved = await editArticle(db, admin, jobId, { ...current, title: '  Chọn đàn guitar   cho người mới ', slug: 'Chọn đàn Guitar!', keywords: ['đàn guitar', ' dây đàn ', 'đàn guitar'], content }, null)
    expect(saved.changed).toBe(true)
    const after = await db.selectFrom('articles').selectAll().where('job_id', '=', jobId).executeTakeFirstOrThrow()
    expect(after).toMatchObject({ title: 'Chọn đàn guitar cho người mới', slug: 'chon-dan-guitar', keywords: ['đàn guitar', 'dây đàn'] })
    expect(after.content).toBe('<h2>Một</h2><p>Đoạn <b>mới</b> về đàn guitar</p><p>Hai <a href="https://anphat.vn/day-dan">dây đàn</a></p>')
    expect(after.edited_at).toBeInstanceOf(Date)
    expect((after.seo_report as { metrics: { titleCharacters: number } }).metrics.titleCharacters).toBe('Chọn đàn guitar'.length)
    expect((after.seo_report as { metrics: { words: number } }).metrics.words).not.toBe((before.seo_report as { metrics: { words: number } }).metrics.words)
    expect((await getJob(db, admin, jobId, 'https://crm.test')).article).toMatchObject({ Title: 'Chọn đàn guitar cho người mới', Slug: 'chon-dan-guitar' })

    // Dấu phiên bản cũ: người khác đã sửa trước.
    await expect(editArticle(db, admin, jobId, { ...current, title: 'Bản của người đến sau' }, null)).rejects.toMatchObject({ code: 'conflict' })
    await expect(edited(jobId, { title: '' })).rejects.toThrow(/Tiêu đề/)
    await expect(edited(jobId, { content: '<p> </p>' })).rejects.toThrow(/không được để trống/)
    await expect(edited(jobId, { keywords: [] })).rejects.toThrow(/từ khóa liên quan/)

    const [revision] = await articleRevisions(db, admin, jobId)
    expect(revision).toMatchObject({ title: 'Chọn đàn guitar', original: true, words: 6 })
    await restoreRevision(db, admin, jobId, revision!.id, null)
    expect(await db.selectFrom('articles').select(['title', 'content', 'slug']).where('job_id', '=', jobId).executeTakeFirstOrThrow())
      .toEqual({ title: before.title, content: before.content, slug: before.slug })
    // Bản vừa bị thay cũng được giữ, bản AI viết vẫn là bản gốc.
    expect((await articleRevisions(db, admin, jobId)).map(item => [item.title, item.original])).toEqual([['Chọn đàn guitar cho người mới', false], ['Chọn đàn guitar', true]])
  })

  it('sửa bài: chỉ bài đã viết xong của mình, không sửa khi đang gửi, giữ bản AI viết khi sửa nhiều lần', async () => {
    const jobId = await written()
    const other = await createCustomer(db, 'company', { name: 'Khách khác', access: { kind: 'own' } })
    await expect(editableArticle(db, { mode: 'company', role: 'customer', customerId: other }, jobId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(articleRevisions(db, { mode: 'company', role: 'customer', customerId: other }, jobId)).rejects.toMatchObject({ code: 'not_found' })
    expect((await edited(jobId, { summary: 'Tóm tắt của khách' }, { mode: 'company', role: 'customer', customerId })).changed).toBe(true)

    const waiting = await createJob(db, admin, { siteId, keyword: 'chưa viết', length: 800, autoDeliver: false, key: { source: 'service' }, scheduleAt: later(60) })
    await expect(editableArticle(db, admin, waiting.jobId)).rejects.toMatchObject({ code: 'conflict' })

    for (let index = 0; index < maxRevisions + 3; index += 1) await edited(jobId, { summary: `Tóm tắt ${index}` })
    const revisions = await articleRevisions(db, admin, jobId)
    expect(revisions).toHaveLength(maxRevisions)
    expect(revisions.at(-1)).toMatchObject({ original: true })
    expect((await db.selectFrom('article_revisions').select('summary').where('id', '=', revisions.at(-1)!.id).executeTakeFirstOrThrow()).summary).toBe('d')

    // Bài chờ tới giờ đăng vẫn sửa được, website nhận bản đã sửa. Đang gửi dở thì không.
    await sendArticle(db, admin, jobId)
    await edited(jobId, { title: 'Tiêu đề sửa trước khi gửi' })
    const claim = (await claimDelivery(ctx))!
    await expect(edited(jobId, { title: 'Sửa lúc đang gửi' })).rejects.toThrow(/đang được gửi/)
    expect(await runDelivery(ctx, claim)).toBe('delivered')
    expect(JSON.parse(received[0]!.body)[0].Title).toBe('Tiêu đề sửa trước khi gửi')
  })

  it('gửi bản cập nhật sau khi sửa: sự kiện article.updated kèm IdPost, mỗi lần một mã sự kiện mới', async () => {
    const jobId = await written()
    await expect(sendUpdate(db, admin, jobId)).rejects.toThrow(/chưa có trên website/)
    await sendArticle(db, admin, jobId)
    await expect(sendUpdate(db, admin, jobId)).rejects.toThrow(/chưa có trên website/)
    expect(await deliverNext()).toBe('delivered')
    expect(await getJob(db, admin, jobId, 'https://crm.test')).toMatchObject({ publishedId: 101, unsentEdits: false, canSendUpdate: true })

    await edited(jobId, { title: 'Tiêu đề đã sửa' })
    expect(await getJob(db, admin, jobId, 'https://crm.test')).toMatchObject({ unsentEdits: true, canSendUpdate: true })
    const first = await sendUpdate(db, admin, jobId)
    expect(await getJob(db, admin, jobId, 'https://crm.test')).toMatchObject({ canSendUpdate: false, sendAction: null })
    await expect(sendUpdate(db, admin, jobId)).rejects.toThrow(/đang chờ giao/)
    expect(await deliverNext()).toBe('delivered')
    const update = received[1]!
    expect(update.headers['x-article-event']).toBe('article.updated')
    expect(update.headers['x-event-id']).toBe(first.deliveryId)
    expect(update.headers['x-signature']).toBe(webhookSignature({
      secret, event: 'article.updated', eventId: first.deliveryId, jobId, clientRequestId: String(update.headers['x-client-request-id']),
      body: update.body, timestamp: String(update.headers['x-timestamp']),
    }))
    expect(JSON.parse(update.body)[0]).toMatchObject({ Title: 'Tiêu đề đã sửa', IdPost: 101 })
    expect(JSON.parse(received[0]!.body)[0]).not.toHaveProperty('IdPost')
    const job = await getJob(db, admin, jobId, 'https://crm.test')
    expect(job).toMatchObject({ unsentEdits: false, canSendUpdate: true })
    expect(job.deliveries.map(item => [item.event, item.status, item.targetIdPost])).toEqual([['article.ready', 'delivered', null], ['article.updated', 'delivered', 101]])

    // Lần sau thay lượt cập nhật cũ bằng lượt mới, lượt giao đầu tiên giữ nguyên.
    const second = await sendUpdate(db, admin, jobId)
    expect(second.deliveryId).not.toBe(first.deliveryId)
    expect(await deliverNext()).toBe('delivered')
    expect((await db.selectFrom('deliveries').select('event').where('job_id', '=', jobId).orderBy('created_at').execute()).map(row => row.event)).toEqual(['article.ready', 'article.updated'])
    expect((await listDeliveries(db, admin)).items.find(item => item.id === second.deliveryId)).toMatchObject({ event: 'article.updated', targetIdPost: 101, idPost: 101 })

    // Lịch sử giao đã dọn vẫn gửi được bản cập nhật, vì mã bài nằm ở bài viết.
    await db.deleteFrom('deliveries').where('job_id', '=', jobId).execute()
    await sendUpdate(db, admin, jobId)
    expect(await deliverNext()).toBe('delivered')
    expect(JSON.parse(received.at(-1)!.body)[0].IdPost).toBe(101)
  })

  it('website chưa xử lý article.updated: dừng ngay, không gửi lặp, bài vẫn là đã giao', async () => {
    const jobId = await written({ autoDeliver: true })
    expect(await deliverNext()).toBe('delivered')
    reply = request => request.headers['x-article-event'] === 'article.updated'
      ? { status: 400, body: '{"success":false,"error":"Sự kiện không hỗ trợ."}' } : { status: 200, body: '{"success":true,"id_post":101}' }
    const { deliveryId } = await sendUpdate(db, admin, jobId)
    expect(await deliverNext()).toBe('failed')
    expect(await getDelivery(db, admin, deliveryId)).toMatchObject({ status: 'failed', attemptCount: 1, httpStatus: 400, errorMessage: expect.stringMatching(/code nhận bài bản mới/) })
    expect(await deliverNext(later(600))).toBeNull()
    expect((await db.selectFrom('deliveries').select('status').where('job_id', '=', jobId).where('event', '=', 'article.ready').executeTakeFirstOrThrow()).status).toBe('delivered')
    // Lỗi tạm thời của website thì vẫn gửi lại như lượt giao thường.
    reply = () => ({ status: 503, body: '' })
    await sendUpdate(db, admin, jobId)
    expect(await deliverNext()).toBe('pending')
  })

  it('làm mới bài đã đăng: giữ đường dẫn, AI nhận tác vụ làm mới, gửi đè lên bài cũ', async () => {
    const jobId = await written({ autoDeliver: true })
    expect(await deliverNext()).toBe('delivered')
    const prompts: string[] = []
    const base = fake.chat!
    fake.chat = body => {
      prompts.push(body.messages.map(message => message.content).join('\n'))
      const system = body.messages[0]?.content ?? ''
      if (system.startsWith('Bạn là biên tập viên lập dàn ý') || system.startsWith('Bạn là biên tập viên SEO')) return base(body)
      return { content: JSON.stringify({ Title: 'Chọn đàn guitar năm nay', SeoTitle: 'Chọn đàn guitar năm nay', Content: '<h2>Một</h2><p>A mới</p><h2>Hai</h2><p>B</p><h2>Ba</h2><p>C</p>', Slug: 'duong-dan-khac', Desc: 'd', Description: 'm', Keywords: ['đàn guitar'] }) }
    }
    expect(await quoteRewrite(db, admin, jobId, false, undefined, true)).toMatchObject({ publishedId: 101, canAutoDeliver: true })
    expect(await quoteRewrite(db, admin, jobId, false)).toMatchObject({ publishedId: null, canAutoDeliver: false })
    const fresh = await rewriteJob(db, admin, jobId, { autoDeliver: true, refresh: true })
    expect(await db.selectFrom('job_inputs').select(['refresh', 'update_id_post']).where('job_id', '=', fresh.jobId).executeTakeFirstOrThrow()).toEqual({ refresh: 1, update_id_post: 101 })
    await runJob(writer, (await claimJob(writer))!)
    expect(prompts.filter(prompt => prompt.includes('làm mới một bài đã đăng'))).toHaveLength(2)
    expect(prompts.some(prompt => prompt.includes('"tác_vụ":"Làm mới bài đã đăng"'))).toBe(true)
    expect((await db.selectFrom('articles').select(['title', 'slug']).where('job_id', '=', fresh.jobId).executeTakeFirstOrThrow())).toEqual({ title: 'Chọn đàn guitar năm nay', slug: 'chon-dan' })

    expect(await deliverNext()).toBe('delivered')
    const update = received[1]!
    expect(update.headers['x-article-event']).toBe('article.updated')
    expect(update.headers['x-job-id']).toBe(fresh.jobId)
    expect(JSON.parse(update.body)[0]).toMatchObject({ Title: 'Chọn đàn guitar năm nay', Slug: 'chon-dan', IdPost: 101 })
    expect(await getJob(db, admin, fresh.jobId, 'https://crm.test')).toMatchObject({ publishedId: 101, deliveries: [{ event: 'article.ready', status: 'delivered', targetIdPost: 101, idPost: 101 }] })

    // Viết lại thường thì không ghi đè và không dùng quy tắc làm mới.
    prompts.length = 0
    const rewritten = await rewriteJob(db, admin, jobId, { autoDeliver: false })
    await runJob(writer, (await claimJob(writer))!)
    expect(prompts.some(prompt => prompt.includes('làm mới một bài đã đăng'))).toBe(false)
    expect(await db.selectFrom('job_inputs').select(['refresh', 'update_id_post']).where('job_id', '=', rewritten.jobId).executeTakeFirstOrThrow()).toEqual({ refresh: 0, update_id_post: null })
    expect((await db.selectFrom('articles').select('slug').where('job_id', '=', rewritten.jobId).executeTakeFirstOrThrow()).slug).toBe('duong-dan-khac')
  })

  it('làm mới bài chưa lên website thì gửi như bài mới; bản làm mới lỗi viết lại vẫn ghi đè đúng bài', async () => {
    const draft = await written()
    expect(await quoteRewrite(db, admin, draft, false, undefined, true)).toMatchObject({ publishedId: null, canAutoDeliver: false })
    const fresh = await rewriteJob(db, admin, draft, { autoDeliver: false, refresh: true })
    await runJob(writer, (await claimJob(writer))!)
    await sendArticle(db, admin, fresh.jobId)
    expect(await deliverNext()).toBe('delivered')
    expect(received[0]!.headers['x-article-event']).toBe('article.ready')
    expect(JSON.parse(received[0]!.body)[0]).not.toHaveProperty('IdPost')

    // Bản vừa lên website: lần làm mới sau ghi đè bài đó, kể cả khi làm mới từ lần viết cũ hơn trong cùng nhóm.
    expect(await quoteRewrite(db, admin, draft, false, undefined, true)).toMatchObject({ publishedId: 101 })
    failArticle = true
    const broken = await rewriteJob(db, admin, draft, { autoDeliver: false, refresh: true })
    for (let attempt = 0; attempt < 5 && (await db.selectFrom('jobs').select('status').where('id', '=', broken.jobId).executeTakeFirstOrThrow()).status !== 'failed'; attempt += 1) {
      const claim = await claimJob(writer, later(attempt * 60))
      if (claim) await runJob(writer, claim)
    }
    expect((await db.selectFrom('jobs').select('status').where('id', '=', broken.jobId).executeTakeFirstOrThrow()).status).toBe('failed')
    await expect(rewriteJob(db, admin, broken.jobId, { autoDeliver: false, refresh: true })).rejects.toThrow(/đã viết xong/)
    failArticle = false
    const retried = await rewriteJob(db, admin, broken.jobId, { autoDeliver: false })
    expect(await db.selectFrom('job_inputs').select(['refresh', 'update_id_post']).where('job_id', '=', retried.jobId).executeTakeFirstOrThrow()).toEqual({ refresh: 1, update_id_post: 101 })
    await runJob(writer, (await claimJob(writer, later(600)))!)
    await sendArticle(db, admin, retried.jobId)
    expect(await deliverNext(later(601))).toBe('delivered')
    expect(received.at(-1)!.headers['x-article-event']).toBe('article.updated')
    expect(JSON.parse(received.at(-1)!.body)[0].IdPost).toBe(101)
  })
})
