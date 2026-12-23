import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, truncate } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { withTransaction, type Database } from '@crm/db'
import { registerCall } from '../src/ai/limits.ts'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { createAdmin } from '../src/accounts.ts'
import { confirmPassword, login, readSession } from '../src/auth.ts'
import { deleteOldData, runScheduledRetention } from '../src/settings/retention.ts'
import { saveRetention } from '../src/settings/runtime.ts'
import { resultsPage } from './research-fixture.ts'
import { saveConnection } from '../src/ai/connections.ts'
import { setCreditPrice } from '../src/ai/credits.ts'
import { addPrice } from '../src/ai/pricing.ts'
import { addModels, connectProvider, setDefaultModel, updateModel, type AiContext } from '../src/ai/providers.ts'
import { createCustomer } from '../src/customers/customers.ts'
import { imageBalance, imagePlanTokenLimit, outlineRetryTokenLimit, outlineTokenLimit } from '../src/customers/quota.ts'
import { customerResearchKeys, researchAccess, researchChoices, saveCustomerResearchKeys } from '../src/customers/research.ts'
import { cancelJob, createJob, createJobs, customerLeadMs, maxBulkJobs, type Actor, type CreateJobInput } from '../src/jobs/create.ts'
import { composeArticle, deleteJob, getJob, listJobs, rewriteJob } from '../src/jobs/manage.ts'
import { jobCostVnd } from '../src/jobs/cost.ts'
import { claimImage, claimJob, defaultLeaseMs, recoverExpiredImages, recoverExpiredJobs, runImage, runJob, type WriterContext } from '../src/jobs/writer.ts'
import { sendArticle } from '../src/deliveries/deliveries.ts'
import { regenerateImage } from '../src/jobs/images.ts'
import { createSite, issueWebhookSecret, type SiteContext } from '../src/sites/sites.ts'
import { applyMode } from '../src/system.ts'
import { serveImage, storeImage } from '../src/media/media.ts'
import { startFakeOpenAi, type ChatBody, type FakeOpenAi } from './fake-openai.ts'
import { customerWithPackage, type PackageFixture } from './subscription-fixture.ts'

const encryptionKey = Buffer.alloc(32, 7)
const publicUrl = 'https://crm.test'

type Stage = 'outline' | 'article' | 'repair' | 'images'
const stageOf = (body: ChatBody): Stage => {
  const system = body.messages[0]?.content ?? ''
  if (system.startsWith('Bạn là biên tập viên lập dàn ý')) return 'outline'
  if (system.startsWith('Bạn là biên tập viên ảnh')) return 'images'
  if (system.startsWith('Bạn là biên tập viên SEO')) return 'repair'
  return 'article'
}

const outlineReply = {
  title: 'Cách chọn đàn guitar cho người mới', searchIntent: 'Chọn đàn', audience: 'Người mới', angle: 'Thực tế', questions: [],
  sections: ['Chọn kích thước đàn', 'Chọn dây đàn', 'Thử đàn tại cửa hàng', 'Bảo quản đàn'].map(heading => ({ heading, purpose: 'p', estimatedWords: 250 })),
}

const paragraph = (topic: string) => `<p>${`Khi chọn đàn guitar cho người mới, ${topic} là điều cần xem kỹ. `.repeat(6)}</p>`

/** Mô tả ảnh soạn sau khi bài viết xong: mỗi ảnh trong bài trích một câu có thật trong phần được minh họa. */
const imageReply = {
  images: {
    cover: { prompt: 'A wooden acoustic guitar resting on a stand in a bright, calm music room with soft daylight', alt: 'Cây đàn guitar gỗ trên giá' },
    inline: [
      { sectionIndex: 2, quote: 'Khi chọn đàn guitar cho người mới, Chọn dây đàn là điều cần xem kỹ.',
        prompt: 'Close-up of hands changing steel strings on an acoustic guitar on a wooden table, soft daylight',
        subject: 'Thay dây đàn guitar tại nhà', alt: 'Thay dây đàn', caption: 'Kiểm tra chốt giữ dây trước khi lên dây đàn.' },
      { sectionIndex: 3, quote: 'Khi chọn đàn guitar cho người mới, Thử đàn tại cửa hàng là điều cần xem kỹ.',
        prompt: 'An acoustic guitar inside an open padded case next to a small humidity pack, soft daylight',
        alt: 'Đàn trong hộp', caption: 'Hộp có đệm giúp bảo vệ đàn khi di chuyển.' },
    ],
  },
}

const articleReply = (title = 'Cách chọn đàn guitar cho người mới bắt đầu học') => ({
  Title: title, SeoTitle: title,
  Content: [paragraph('mở bài'), ...outlineReply.sections.flatMap(section => [`<h2>${section.heading}</h2>`, paragraph(section.heading), paragraph('ví dụ')]),
    '<p><a href="https://evil.example/x">liên kết lạ</a></p><img src="https://evil.example/a.png">'].join(''),
  Slug: 'chon-dan-guitar', Desc: 'Tóm tắt bài', Description: 'Hướng dẫn chọn đàn guitar cho người mới.', Keywords: ['đàn guitar'],
})

describeDb('viết bài', () => {
  let db: Database
  let fake: FakeOpenAi
  let mediaDir: string
  let writer: WriterContext
  let textModel: string
  let imageModel: string
  let siteId: string
  let customerId: string
  const calls: Stage[] = []
  let failStage: { stage: Stage, status: number, times: number } | null = null

  beforeAll(async () => {
    fake = await startFakeOpenAi()
    mediaDir = await mkdtemp(join(tmpdir(), 'crm-media-'))
  })
  afterAll(async () => { await db?.destroy(); await fake.close(); await rm(mediaDir, { recursive: true, force: true }) })

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await applyMode(db, 'company')
    fake.apiKey = 'sk-test-key-123'
    fake.image = null
    calls.length = 0
    failStage = null
    fake.chat = body => {
      const stage = stageOf(body)
      calls.push(stage)
      if (failStage?.stage === stage && failStage.times > 0) {
        failStage.times -= 1
        return { status: failStage.status, error: 'Lỗi giả lập' }
      }
      const content = stage === 'outline' ? outlineReply : stage === 'article' ? articleReply() : stage === 'images' ? imageReply : {}
      return { content: JSON.stringify(content), usage: { prompt_tokens: 1000, completion_tokens: 2000 } }
    }
    const ai: AiContext = { db, encryptionKey, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }
    const provider = await connectProvider(ai, { name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    ;[textModel] = await addModels(ai, provider.code, 'text', ['gpt-4o-mini']) as [string]
    const studio = await connectProvider(ai, { purpose: 'image', name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    ;[imageModel] = await addModels(ai, studio.code, 'image', ['gpt-image-1'], { imageSize: '1536x1024' }) as [string]
    customerId = await customer({ kind: 'articles', dailyLimit: 10, quantity: 100, models: [textModel], imageModels: [imageModel] })
    const sites: SiteContext = { db, encryptionKey, sitePolicy: { allowPrivate: true } }
    siteId = await createSite(sites, { mode: 'company', customerId: null }, { customerId, name: 'Blog', domain: 'anphat.vn', webhookUrl: 'https://anphat.vn/hook' })
    await issueWebhookSecret(sites, { mode: 'company', customerId: null }, siteId)
    writer = { db, encryptionKey, mediaDir, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true }, imageRetryDelayMs: 0 }
  })

  const customer = (content: PackageFixture) => customerWithPackage(db, content)
  const admin: Actor = { mode: 'company', role: 'admin', customerId: null }
  const job = (over: Partial<CreateJobInput> = {}, actor = admin, now?: Date) =>
    createJob(db, actor, { siteId, keyword: 'đàn guitar', length: 1000, autoDeliver: false, key: { source: 'service' }, ...over }, now)
  const runNext = async (now?: Date) => {
    const claim = await claimJob(writer, now)
    if (!claim) return null
    return (await runJob(writer, claim)).outcome
  }
  const reservations = (jobId: string) => db.selectFrom('quota_reservations').selectAll().where('job_id', '=', jobId).execute()

  it('tạo nhiều bài một lần: được hết hoặc không bài nào, lỗi ghi rõ bài thứ mấy, gửi lại không tạo trùng', async () => {
    const small = await customer({ kind: 'articles', quantity: 5, models: [textModel] })
    const site = await createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId: small, name: 'Nhỏ', domain: 'nho.vn' })
    const batch = (request: string, keywords: string[]): CreateJobInput[] => keywords.map((keyword, index) => ({
      siteId: site, keyword, length: 1000, autoDeliver: false, key: { source: 'service' }, clientRequestId: `${request}:${index + 1}`,
      scheduleAt: new Date(Date.now() + (index + 1) * 3_600_000),
    }))
    const count = async () => Number((await db.selectFrom('jobs').select(eb => eb.fn.countAll<number>().as('n')).where('site_id', '=', site).executeTakeFirstOrThrow()).n)
    const held = async () => Number((await db.selectFrom('quota_reservations').select(eb => eb.fn.countAll<number>().as('n')).where('customer_id', '=', small).executeTakeFirstOrThrow()).n)

    const inputs = batch('lo-1', ['dây đàn', 'capo', 'máy lên dây'])
    const created = await createJobs(db, admin, inputs)
    expect(created.map(item => [item.status, item.replayed])).toEqual([['scheduled', false], ['scheduled', false], ['scheduled', false]])
    const rows = await db.selectFrom('jobs').select(['keyword', 'scheduled_at']).where('site_id', '=', site).orderBy('scheduled_at').execute()
    expect(rows.map(row => [row.keyword, row.scheduled_at?.getTime()])).toEqual(inputs.map(input => [input.keyword, input.scheduleAt!.getTime()]))
    expect(await held()).toBe(3)

    // Mất kết nối rồi bấm lại: trả về đúng các bài đã tạo.
    expect((await createJobs(db, admin, inputs)).map(item => [item.jobId, item.replayed])).toEqual(created.map(item => [item.jobId, true]))
    expect(await count()).toBe(3)

    // Gói còn 2 bài: lô 3 bài không tạo bài nào, kể cả 2 bài đầu.
    await expect(createJobs(db, admin, batch('lo-2', ['bài một', 'bài hai', 'bài ba']))).rejects.toThrow(/^Bài 3 "bài ba": /)
    // Một từ khóa hỏng cũng dừng cả lô trước khi ghi.
    await expect(createJobs(db, admin, batch('lo-3', ['bài một', '   ']))).rejects.toThrow(/^Bài 2 "": Nhập từ khóa chính\./)
    expect([await count(), await held()]).toEqual([3, 3])
    expect((await createJobs(db, admin, batch('lo-4', ['bài một', 'bài hai']))).every(item => !item.replayed)).toBe(true)
    expect([await count(), await held()]).toEqual([5, 5])

    await expect(createJobs(db, admin, [])).rejects.toThrow(/từ 1 đến 50 bài/)
    await expect(createJobs(db, admin, batch('lo-5', Array.from({ length: maxBulkJobs + 1 }, (_, index) => `từ khóa ${index}`)))).rejects.toThrow(/từ 1 đến 50 bài/)
  })
  const row = (jobId: string) => db.selectFrom('jobs').selectAll().where('id', '=', jobId).executeTakeFirstOrThrow()

  it('viết ngay: dàn ý, bài, SEO, 3 ảnh; trừ lượt và tạo lệnh gửi', async () => {
    const { jobId, status } = await job({ generateImages: true, autoDeliver: true })
    expect(status).toBe('queued')
    expect(await reservations(jobId)).toMatchObject([{ status: 'reserved', amount: '1.00' }])
    expect(await runNext()).toBe('ready')

    const done = await row(jobId)
    expect(done).toMatchObject({ status: 'ready', lease_token: null, connection_encrypted: null, attempt_count: 1 })
    expect(await reservations(jobId)).toMatchObject([{ status: 'used' }])
    expect(calls[0]).toBe('outline')
    expect(calls[1]).toBe('article')
    // Dàn ý không còn soạn ảnh, prompt bài dặn không tự chèn ảnh. Mô tả ảnh soạn sau cùng, từ nội dung bài đã viết.
    const chats = fake.requests.filter(request => request.path === '/chat/completions').map(request => request.body as ChatBody)
    expect(chats[0]!.messages[0]!.content).not.toContain('Trả trường images')
    expect(chats[0]!.max_tokens).toBe(outlineTokenLimit)
    expect(chats[1]!.messages[0]!.content).toContain('Không viết thẻ img hoặc figure')
    expect(JSON.parse(chats[1]!.messages[1]!.content)).not.toHaveProperty('ảnh_trong_bài')
    expect(calls.at(-1)).toBe('images')
    expect(calls.filter(stage => stage === 'images')).toHaveLength(1)
    const planning = chats.at(-1)!
    expect(planning.max_tokens).toBe(imagePlanTokenLimit(3))
    expect(planning.messages[0]!.content).toContain('Trả trường images gồm đúng 3 ảnh')
    const read = JSON.parse(planning.messages[1]!.content)
    expect(read.tiêu_đề).toBe('Cách chọn đàn guitar cho người mới bắt đầu học')
    expect(read.các_phần.map((part: { sectionIndex: number, heading: string }) => [part.sectionIndex, part.heading]))
      // Phần khép lại bài không gửi đi, để ảnh không rơi xuống cuối bài.
      .toEqual(outlineReply.sections.slice(0, -1).map((section, index) => [index + 1, section.heading]))
    expect(read.các_phần[1].nội_dung).toContain('Chọn dây đàn là điều cần xem kỹ.')
    const stored = await db.selectFrom('job_progress').select('outline').where('job_id', '=', jobId).executeTakeFirstOrThrow()
    expect((stored.outline as { images: unknown[] }).images).toMatchObject([
      { slot: 0, sectionIndex: null },
      { slot: 1, sectionIndex: 2, heading: 'Chọn dây đàn', anchor: imageReply.images.inline[0]!.quote },
      { slot: 2, sectionIndex: 3, heading: 'Thử đàn tại cửa hàng', anchor: imageReply.images.inline[1]!.quote },
    ])
    expect(chats[0]!.response_format).toEqual({ type: 'json_object' })

    const aiCalls = await db.selectFrom('ai_calls').selectAll().where('job_id', '=', jobId).orderBy('requested_at').execute()
    expect(aiCalls.filter(call => call.stage === 'image')).toHaveLength(3)
    expect(aiCalls.filter(call => call.stage === 'image_plan')).toMatchObject([{ output_limit: imagePlanTokenLimit(3), input_tokens: 1000, output_tokens: 2000 }])
    expect(aiCalls.every(call => call.status === 'succeeded' && call.key_mode === 'service')).toBe(true)
    // Chưa có bảng giá: ghi nhận là chưa tính được chi phí, không phải 0.
    expect(aiCalls[0]).toMatchObject({ input_tokens: 1000, output_tokens: 2000, cost_usd: null, cost_source: 'pending' })

    const composed = (await composeArticle(db, jobId, publicUrl))!
    expect(composed.article.Content.match(/<figure>/g)).toHaveLength(2)
    expect(composed.article.Content.match(/<figcaption>/g)).toHaveLength(2)
    expect(composed.images.map(image => image.caption)).toEqual([null, ...imageReply.images.inline.map(i => i.caption)])
    for (const image of imageReply.images.inline) {
      expect(composed.article.Content).toContain(`<figcaption>${image.caption}</figcaption></figure>`)
    }
    const savedBody = await db.selectFrom('articles').select('content').where('job_id', '=', jobId).executeTakeFirstOrThrow()
    expect(savedBody.content).not.toContain('<figcaption>')
    expect(composed.article.Content).not.toContain('evil.example')
    expect(composed.article.Image?.Url).toMatch(/^https:\/\/crm\.test\/media\/chon-dan-guitar-[a-f0-9]{12}\.webp$/)
    expect(composed.images.map(image => image.fileName)).toEqual([
      expect.stringMatching(/^chon-dan-guitar-[a-f0-9]{12}\.webp$/),
      expect.stringMatching(/^thay-day-dan-guitar-tai-nha-[a-f0-9]{12}\.webp$/),
      expect.stringMatching(/^dan-trong-hop-[a-f0-9]{12}\.webp$/),
    ])
    const inline = composed.article.Content.indexOf('<figure>')
    expect(inline).toBeGreaterThan(composed.article.Content.indexOf('<h2>Chọn dây đàn</h2>'))
    expect(inline).toBeLessThan(composed.article.Content.indexOf('<h2>Thử đàn'))
    const media = await db.selectFrom('media_files').selectAll().execute()
    expect(media).toHaveLength(3)
    expect(media.every(m => m.width === 96 && m.height === 54 && m.mime_type === 'image/webp')).toBe(true)
    expect(composed.article.Content.match(/width="96" height="54"/g)).toHaveLength(2)
    for (const image of composed.images) {
      const stored = media.find(file => file.id === image.mediaId)!
      expect(existsSync(join(mediaDir, stored.file_path))).toBe(true)
      expect(stored.file_path.split('/').at(-1)).toBe(image.fileName)
      expect(image.url).toBe(publicUrl + '/media/' + image.fileName)
      if (image.slot) expect(composed.article.Content).toContain(`src="${image.url}"`)
    }
    const filename = media[0]!.file_path.split('/').at(-1)!
    const url = publicUrl + '/media/' + filename
    const image = await serveImage(db, mediaDir, filename, new Request(url))
    expect(image.headers.get('content-type')).toBe('image/webp')
    expect((await image.arrayBuffer()).byteLength).toBe(media[0]!.byte_size)
    expect((await serveImage(db, mediaDir, filename, new Request(url, { method: 'HEAD' }))).status).toBe(200)
    expect((await serveImage(db, mediaDir, filename, new Request(url, { headers: { 'If-None-Match': image.headers.get('etag')! } }))).status).toBe(304)
    expect((await serveImage(db, mediaDir, '../' + filename, new Request(url))).status).toBe(404)
    expect((await serveImage(db, mediaDir, 'khac-' + filename, new Request(url))).status).toBe(404)
    expect((await serveImage(db, mediaDir, randomUUID() + '.webp', new Request(url))).status).toBe(404)

    expect(await db.selectFrom('deliveries').select(['event', 'status']).where('job_id', '=', jobId).execute()).toEqual([{ event: 'article.ready', status: 'pending' }])
    const detail = await getJob(db, admin, jobId, publicUrl)
    expect(detail).toMatchObject({ status: 'ready', missingImages: 0, generateImages: true })
    expect(detail.article?.seoScore).toEqual(expect.any(Number))
    expect((await listJobs(db, admin)).items.map(item => item.id)).toEqual([jobId])
  })

  it('giữ bài hẹn gửi có cam kết thiếu căn cứ, vẫn cho người biên tập gửi thủ công sau khi duyệt', async () => {
    const when = new Date(Date.now() + 3_600_000)
    fake.chat = body => {
      const stage = stageOf(body)
      const article = { ...articleReply(), Description: 'Đàn guitar chắc chắn tăng doanh thu 999%.' }
      return { content: JSON.stringify(stage === 'outline' ? outlineReply : stage === 'article' ? article : {}) }
    }
    const { jobId } = await job({ scheduleAt: when, autoDeliver: true })
    expect(await runNext(when)).toBe('ready')
    expect(await row(jobId)).toMatchObject({ status: 'ready', auto_deliver: 0, publish_at: null })
    const report = await db.selectFrom('articles').select('seo_report').where('job_id', '=', jobId).executeTakeFirstOrThrow()
    expect(report.seo_report).toMatchObject({ reviewRequired: true, autoDeliveryHeld: true, geo: { warnings: [expect.objectContaining({ kind: 'promise' })] } })
    const delivery = () => db.selectFrom('deliveries').select('status').where('job_id', '=', jobId).execute()
    expect(await delivery()).toEqual([])
    expect((await getJob(db, admin, jobId, publicUrl)).sendAction).toBe('send')
    await sendArticle(db, admin, jobId)
    expect(await delivery()).toEqual([{ status: 'pending' }])
  })

  it('một bản sửa tăng điểm không được thay số và bỏ điều kiện trong câu trả lời', async () => {
    const draft = articleReply()
    draft.Slug = 'test'
    draft.Content = '<p>Chọn đàn guitar chỉ khi đã thử dây trong 10 phút.</p>' + draft.Content
    fake.chat = body => {
      const stage = stageOf(body)
      const patch = { Slug: 'chon-dan-guitar', Content: draft.Content.replace('chỉ khi đã thử dây trong 10 phút', 'sau 20 phút') }
      return { content: JSON.stringify(stage === 'outline' ? outlineReply : stage === 'article' ? draft : patch) }
    }
    const { jobId } = await job()
    expect(await runNext()).toBe('ready')
    const final = await getJob(db, admin, jobId, publicUrl)
    expect(final.article?.Content).toContain('chỉ khi đã thử dây trong 10 phút')
    expect(final.article?.seoRepairStatus).toBe('kept_draft')
  })

  it('giữ URL và tệp UUID của bài cũ, đề xuất tên theo bài cho bản tải xuống', async () => {
    const { jobId } = await job({ generateImages: true })
    expect(await runNext()).toBe('ready')
    const file = await db.selectFrom('article_images as i').innerJoin('media_files as m', 'm.id', 'i.media_id')
      .select(['m.id', 'm.file_path', 'm.byte_size']).where('i.job_id', '=', jobId).where('i.slot', '=', 0).executeTakeFirstOrThrow()
    const filename = file.id + '.webp'
    await mkdir(join(mediaDir, '2026', '12'), { recursive: true })
    await rename(join(mediaDir, file.file_path), join(mediaDir, '2026', '12', filename))
    await db.updateTable('media_files').set({ file_path: '2026\\12\\' + filename }).where('id', '=', file.id).execute()
    const composed = (await composeArticle(db, jobId, publicUrl))!
    const url = publicUrl + '/media/' + filename
    expect(composed.article.Image?.Url).toBe(url)
    expect(composed.images[0]!.fileName).toBe('chon-dan-guitar-' + file.id.slice(-12) + '.webp')
    const response = await serveImage(db, mediaDir, filename, new Request(url))
    expect(response.status).toBe(200)
    // Ảnh đã đọc xong và tệp đã đóng trước khi trả về, nên không phụ thuộc vào việc bên nhận có đọc hết phản hồi hay không.
    await truncate(join(mediaDir, '2026', '12', filename), 0)
    expect((await response.arrayBuffer()).byteLength).toBe(file.byte_size)
  })

  it('lưu WebP đúng 16:9 theo chiều EXIF, không phóng to hay vượt 1024x576', async () => {
    for (const [width, height, orientation, outWidth, outHeight] of [
      [1024, 1024, 1, 1024, 576],
      [1920, 1080, 1, 1024, 576],
      [603, 800, 1, 592, 333],
      [1400, 360, 1, 640, 360],
      [360, 640, 6, 640, 360],
    ] as const) {
      const source = await sharp({ create: { width, height, channels: 3, background: '#436754' } })
        .withMetadata({ orientation }).jpeg().toBuffer()
      const stored = await storeImage(db, mediaDir, { kind: 'base64', data: source.toString('base64') }, { policy: writer.policy })
      const row = await db.selectFrom('media_files').selectAll().where('id', '=', stored.id).executeTakeFirstOrThrow()
      const expected = { width: outWidth, height: outHeight }
      expect(stored).toMatchObject(expected)
      expect(row).toMatchObject({ ...expected, byte_size: stored.byteSize })
      const actual = await sharp(join(mediaDir, row.file_path)).metadata()
      expect(actual).toMatchObject({ ...expected, format: 'webp' })
      expect(actual.exif).toBeUndefined()
    }
  })

  it('khi xuất lại bài đã biên tập, ảnh đi theo nội dung mới và giữ nguyên chỉ mục dàn ý', async () => {
    const { jobId } = await job({ generateImages: true })
    expect(await runNext()).toBe('ready')
    const edited = '<h2>Sau buổi tập</h2><p>Chờ đàn khô.</p><p>Đặt đàn trong hộp.</p>' +
      '<h2>Khi dây bị mòn</h2><p>Quan sát dây.</p><p>Thay dây đàn đúng cách.</p>'
    await db.updateTable('articles').set({ content: edited }).where('job_id', '=', jobId).execute()
    // Ảnh cũ chưa có chú thích dùng alt, ảnh có chú thích vẫn đi theo đúng phần sau khi đảo thứ tự.
    await db.updateTable('article_images').set({ caption: null }).where('job_id', '=', jobId).where('slot', '=', 1).execute()
    const detail = await getJob(db, admin, jobId, publicUrl)
    expect(detail.images.map(image => image.sectionIndex)).toEqual([null, 2, 1])
    expect(detail.article?.Content).toContain('Đặt đàn trong hộp.</p><figure><img src="' + detail.images[2]!.url + '"')
    // Đoạn khớp là đoạn khép lại bài: ảnh nằm ngay trên đoạn, bài không kết thúc bằng ảnh.
    expect(detail.article?.Content).toContain('Quan sát dây.</p><figure><img src="' + detail.images[1]!.url + '"')
    expect(detail.article?.Content.endsWith('</figure><p>Thay dây đàn đúng cách.</p>')).toBe(true)
    expect(detail.article?.Content).toContain('<figcaption>Hộp có đệm giúp bảo vệ đàn khi di chuyển.</figcaption></figure><h2>Khi dây bị mòn')
    expect(detail.article?.Content).toContain('<figcaption>Thay dây đàn</figcaption></figure>')
    expect(detail.article?.Image?.Url).toBe(detail.images[0]!.url)
    expect((await composeArticle(db, jobId, publicUrl))?.article.Content).toBe(detail.article?.Content)
    const saved = await db.selectFrom('article_images').select('section_index').where('job_id', '=', jobId).orderBy('slot').execute()
    expect(saved.map(row => row.section_index)).toEqual([null, 2, 3])
  })

  it('single dùng hai API và key độc lập, giữ nhà cung cấp ảnh đã chọn khi xếp bài', async () => {
    await applyMode(db, 'single')
    const images = await startFakeOpenAi({ apiKey: 'sk-studio-2', models: ['gpt-image-1'] })
    try {
      const studio = await connectProvider(writer, { purpose: 'image', name: 'Studio', baseUrl: images.baseUrl, apiKey: images.apiKey })
      const [model] = await addModels(writer, studio.code, 'image', ['gpt-image-1'], { imageSize: '1024x1024' })
      expect(model).not.toBe(imageModel)
      await setDefaultModel(db, model!)
      const start = fake.requests.length
      const { jobId } = await job({ generateImages: true }, { ...admin, mode: 'single' })
      const saved = await row(jobId)
      expect(saved).toMatchObject({ model_code: textModel, image_provider_code: studio.code, image_model_code: model })
      expect(saved.provider_code).not.toBe(studio.code)
      await setDefaultModel(db, imageModel)
      expect(await runNext()).toBe('ready')
      const chats = fake.requests.slice(start).filter(r => r.method === 'POST')
      expect(chats.length).toBeGreaterThanOrEqual(2)
      for (const chat of chats) expect(chat).toMatchObject({ path: '/chat/completions', authorization: 'Bearer ' + fake.apiKey })
      const photos = images.requests.filter(r => r.method === 'POST')
      expect(photos).toHaveLength(3)
      for (const photo of photos) expect(photo).toMatchObject({
        path: '/images/generations', authorization: 'Bearer ' + images.apiKey,
        body: { model: 'gpt-image-1', size: '1024x1024', prompt: expect.stringContaining('photorealistic snapshot in landscape 16:9') },
      })
    } finally { await images.close() }
  })

  it('kiểm tra khi tạo: độ dài, model ngoài gói, website chưa sẵn sàng nhận bài, Idempotency-Key', async () => {
    await expect(job({ length: 300 })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(job({ key: { source: 'service', model: imageModel } })).rejects.toMatchObject({ code: 'not_available' })
    await expect(job({ key: { source: 'own' } })).rejects.toThrow(/chưa có API key riêng/)
    const bare = await createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId, name: 'B', domain: 'b.vn' })
    await expect(job({ siteId: bare, autoDeliver: true })).rejects.toThrow(/chưa sẵn sàng nhận bài/)
    const first = await job({ clientRequestId: 'request-0001' })
    expect(await job({ clientRequestId: 'request-0001' })).toEqual({ ...first, replayed: true })
    await expect(job({ clientRequestId: 'request-0001', keyword: 'khác' })).rejects.toMatchObject({ code: 'conflict' })
    // Khách không tạo bài trên website của khách khác.
    const other = await createCustomer(db, 'company', { name: 'Khác', access: { kind: 'unlimited', maxLength: null, startsAt: null, endsAt: null } })
    await expect(job({}, { mode: 'company', role: 'customer', customerId: other })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('lên lịch: khách viết sớm 15 phút; hủy thì hoàn lượt', async () => {
    const now = new Date()
    const at = new Date(now.getTime() + 60 * 60_000)
    const customerActor: Actor = { mode: 'company', role: 'customer', customerId }
    const { jobId, status } = await job({ scheduleAt: at, autoDeliver: true }, customerActor, now)
    expect(status).toBe('scheduled')
    expect((await row(jobId)).available_at.getTime()).toBe(at.getTime() - customerLeadMs)
    expect((await row(jobId)).publish_at?.getTime()).toBe(at.getTime())
    expect(await claimJob(writer, now)).toBeNull()
    expect(await runNext(new Date(at.getTime() - customerLeadMs))).toBe('ready')
    // Lệnh gửi chờ tới đúng giờ hẹn.
    const delivery = await db.selectFrom('deliveries').selectAll().where('job_id', '=', jobId).executeTakeFirstOrThrow()
    expect(delivery.next_attempt_at?.getTime()).toBe(at.getTime())

    const other = await job({ scheduleAt: at }, admin, now)
    expect((await row(other.jobId)).available_at.getTime()).toBe(at.getTime())
    await cancelJob(db, admin, other.jobId)
    expect(await reservations(other.jobId)).toMatchObject([{ status: 'released' }])
    await expect(cancelJob(db, admin, other.jobId)).rejects.toMatchObject({ code: 'conflict' })
  })

  it('lỗi tạm thời: thử lại, dùng lại dàn ý; hết 3 lần thì lỗi, hoàn lượt và báo website', async () => {
    failStage = { stage: 'article', status: 503, times: 10 }
    const { jobId } = await job({ autoDeliver: true })
    expect(await runNext()).toBe('queued')
    const first = await row(jobId)
    expect(first).toMatchObject({ status: 'queued', attempt_count: 1, error_code: 'ai_provider_error' })
    expect(first.available_at.getTime()).toBeGreaterThan(Date.now() + 20_000)
    expect(await claimJob(writer)).toBeNull()
    const later = new Date(Date.now() + 60 * 60_000)
    expect(await runNext(later)).toBe('queued')
    expect(await runNext(later)).toBe('failed')
    expect(calls.filter(stage => stage === 'outline')).toHaveLength(1)
    expect(calls.filter(stage => stage === 'article')).toHaveLength(3)
    expect(await row(jobId)).toMatchObject({ status: 'failed', attempt_count: 3, lease_token: null })
    expect(await reservations(jobId)).toMatchObject([{ status: 'released' }])
    // Bài lỗi không gửi webhook.
    expect(await db.selectFrom('deliveries').select('event').where('job_id', '=', jobId).execute()).toEqual([])
    expect(await db.selectFrom('articles').select('job_id').where('job_id', '=', jobId).execute()).toEqual([])
  })

  it('key bị từ chối thì lỗi ngay, không thử lại', async () => {
    const { jobId } = await job()
    fake.apiKey = 'sk-doi-key'
    expect(await runNext()).toBe('failed')
    expect(await row(jobId)).toMatchObject({ attempt_count: 1, error_code: 'ai_unauthorized' })
    expect((await row(jobId)).error_message).not.toContain('sk-test-key-123')
  })

  it('AI trả JSON hỏng hoặc bị cắt: thử lại; dàn ý hỏng thì dùng dàn ý dự phòng', async () => {
    let article = 0
    fake.chat = body => {
      const stage = stageOf(body)
      if (stage === 'outline') return { content: 'không phải JSON' }
      if (stage === 'article') {
        article += 1
        if (article === 1) return { content: '{"Title": "dở', finishReason: 'length' }
        if (article === 2) return { content: 'xin lỗi' }
        return { content: JSON.stringify(articleReply()) }
      }
      return { content: '{}' }
    }
    const { jobId } = await job()
    const later = new Date(Date.now() + 60 * 60_000)
    expect(await runNext()).toBe('queued')
    expect((await row(jobId)).error_code).toBe('ai_truncated')
    expect(await runNext(later)).toBe('queued')
    expect((await row(jobId)).error_code).toBe('ai_invalid_json')
    expect(await runNext(later)).toBe('ready')
    const progress = await db.selectFrom('job_progress').select('outline').where('job_id', '=', jobId).executeTakeFirstOrThrow()
    expect((progress.outline as { outline: { sections: unknown[] } }).outline.sections).toHaveLength(4)
  })

  it('dàn ý bị cắt vì model suy luận dùng hết token: gọi lại một lần với giới hạn lớn hơn', async () => {
    const limits: number[] = []
    fake.chat = body => {
      const stage = stageOf(body)
      if (stage === 'outline') {
        limits.push(body.max_tokens!)
        // Lần đầu model dùng hết token cho phần suy luận, chưa trả chữ nào.
        if (limits.length === 1) return { content: '', finishReason: 'length', usage: { prompt_tokens: 1000, completion_tokens: body.max_tokens! } }
        return { content: JSON.stringify(outlineReply) }
      }
      return { content: JSON.stringify(stage === 'article' ? articleReply() : {}) }
    }
    const { jobId } = await job()
    expect(await runNext()).toBe('ready')
    expect(limits).toEqual([outlineTokenLimit, outlineRetryTokenLimit(outlineTokenLimit, 1000)])
    expect(limits[1]).toBeGreaterThan(limits[0]! * 2)
    const progress = await db.selectFrom('job_progress').select('outline').where('job_id', '=', jobId).executeTakeFirstOrThrow()
    expect((progress.outline as { outline: { sections: { heading: string }[] } }).outline.sections.map(section => section.heading))
      .toEqual(outlineReply.sections.map(section => section.heading))
    const outlines = await db.selectFrom('ai_calls').select(['status', 'output_limit']).where('job_id', '=', jobId).where('stage', '=', 'outline').orderBy('requested_at').execute()
    expect(outlines).toMatchObject([{ status: 'succeeded', output_limit: limits[0] }, { status: 'succeeded', output_limit: limits[1] }])
  })

  it('giới hạn token dàn ý đặt riêng cho model được dùng khi lập dàn ý và nới thêm cho bước soạn mô tả ảnh', async () => {
    const limits: number[] = []
    const plans: number[] = []
    const chat = fake.chat!
    fake.chat = body => {
      if (stageOf(body) === 'outline') limits.push(body.max_tokens!)
      if (stageOf(body) === 'images') plans.push(body.max_tokens!)
      return chat(body)
    }
    await job()
    expect(await runNext()).toBe('ready')
    await job({ keyword: 'đàn bầu', generateImages: true })
    expect(await runNext()).toBe('ready')
    await updateModel(db, textModel, { outlineTokens: 8192 })
    await job({ keyword: 'đàn piano' })
    expect(await runNext()).toBe('ready')
    await job({ keyword: 'đàn tranh', generateImages: true })
    expect(await runNext()).toBe('ready')
    // Dàn ý không còn phần cộng thêm cho ảnh; phần nới của model chuyển sang bước soạn mô tả ảnh.
    expect(limits).toEqual([outlineTokenLimit, outlineTokenLimit, 8192, 8192])
    expect(plans).toEqual([imagePlanTokenLimit(), imagePlanTokenLimit() + 8192 - outlineTokenLimit])
  })

  it('soạn mô tả ảnh bị cắt thì gọi lại một lần; vẫn hỏng hoặc lỗi thì dùng mô tả theo nội dung từng phần, bài vẫn xong', async () => {
    const limits: number[] = []
    let mode: 'truncated' | 'garbage' | 'down' = 'truncated'
    const chat = fake.chat!
    fake.chat = body => {
      if (stageOf(body) !== 'images') return chat(body)
      limits.push(body.max_tokens!)
      if (mode === 'down') return { status: 503, error: 'Quá tải' }
      if (mode === 'garbage') return { content: 'xin lỗi' }
      // Lần đầu model dùng hết token, chưa trả chữ nào.
      return limits.length === 1 ? { content: '', finishReason: 'length' } : { content: JSON.stringify(imageReply) }
    }
    const prompts = async (jobId: string) => (await db.selectFrom('article_images').select(['prompt', 'status', 'section_index'])
      .where('job_id', '=', jobId).orderBy('slot').execute())
    const first = await job({ generateImages: true })
    expect(await runNext()).toBe('ready')
    expect(limits).toEqual([imagePlanTokenLimit(), outlineRetryTokenLimit(imagePlanTokenLimit(), 1000)])
    expect((await prompts(first.jobId))[1]!.prompt).toContain('changing steel strings')

    for (mode of ['garbage', 'down'] as const) {
      limits.length = 0
      const { jobId } = await job({ keyword: 'đàn ' + mode, generateImages: true })
      expect(await runNext()).toBe('ready')
      // Trả sai định dạng hoặc lỗi mạng: không gọi lại, không làm hỏng bài.
      expect(limits).toHaveLength(1)
      const images = await prompts(jobId)
      expect(images.map(image => [image.status, image.section_index])).toEqual([['ready', null], ['ready', 2], ['ready', 3]])
      expect(images[1]!.prompt).toContain('Chọn dây đàn')
      expect(images[1]!.prompt).toContain('Khi chọn đàn guitar cho người mới, Chọn dây đàn là điều cần xem kỹ.')
      expect((await row(jobId)).status).toBe('ready')
    }
    const failed = await db.selectFrom('ai_calls').select('status').where('stage', '=', 'image_plan').where('status', '=', 'failed').execute()
    expect(failed).toHaveLength(1)
  })

  it('bài viết dở từ bản cũ đã có mô tả ảnh trong dàn ý: dùng lại, không soạn lần nữa', async () => {
    const { jobId } = await job({ generateImages: true, images: { cover: true, inline: 1 } })
    const outline = { ...outlineReply, sections: outlineReply.sections.map(section => ({ ...section, subheadings: [] })) }
    const old = [
      { slot: 0, sectionIndex: null, prompt: 'A wooden acoustic guitar on a stand in a music room, old outline prompt', alt: 'Đàn guitar', caption: null },
      { slot: 1, sectionIndex: 2, prompt: 'Hands changing strings on an acoustic guitar, old outline prompt', alt: 'Thay dây đàn', caption: 'Thay dây.' },
    ]
    await db.insertInto('job_progress').values({ job_id: jobId, outline: JSON.stringify({ outline, images: old }) }).execute()
    for (const plan of old) {
      await db.insertInto('article_images').values({ id: randomUUID(), job_id: jobId, slot: plan.slot, section_index: plan.sectionIndex,
        prompt: plan.prompt, alt: plan.alt, caption: plan.caption, status: 'pending' }).execute()
    }
    expect(await runNext()).toBe('ready')
    expect(calls).toContain('article')
    expect(calls).not.toContain('outline')
    expect(calls).not.toContain('images')
    const saved = await db.selectFrom('article_images').select(['prompt', 'status']).where('job_id', '=', jobId).orderBy('slot').execute()
    expect(saved).toEqual(old.map(plan => ({ prompt: plan.prompt, status: 'ready' })))
    // Chỉ mục của bài cũ vẫn trỏ về dàn ý: ảnh nằm trong phần "Chọn dây đàn".
    const composed = (await composeArticle(db, jobId, publicUrl))!
    const figure = composed.article.Content.indexOf('<figure>')
    expect(figure).toBeGreaterThan(composed.article.Content.indexOf('<h2>Chọn dây đàn</h2>'))
    expect(figure).toBeLessThan(composed.article.Content.indexOf('<h2>Thử đàn'))
  })

  it('dàn ý gọi lại vẫn bị cắt hoặc lỗi mạng: dùng dàn ý dự phòng, bài vẫn viết xong', async () => {
    let outlines = 0
    fake.chat = body => {
      const stage = stageOf(body)
      if (stage === 'outline') {
        outlines += 1
        if (outlines === 1 || outlines === 2) return { content: '{"title": "dở', finishReason: 'length' }
        if (outlines === 3) return { content: '', finishReason: 'length' }
        return { status: 503, error: 'Quá tải' }
      }
      return { content: JSON.stringify(stage === 'article' ? articleReply() : {}) }
    }
    const first = await job()
    expect(await runNext()).toBe('ready')
    expect(outlines).toBe(2)
    const second = await job({ keyword: 'đàn piano' })
    expect(await runNext()).toBe('ready')
    expect(outlines).toBe(4)
    for (const { jobId } of [first, second]) {
      const progress = await db.selectFrom('job_progress').select('outline').where('job_id', '=', jobId).executeTakeFirstOrThrow()
      expect((progress.outline as { outline: { sections: unknown[] } }).outline.sections).toHaveLength(4)
    }
  })

  /** Model viết 100 Credit cho 1 triệu token, model ảnh 10 Credit mỗi ảnh. */
  const creditPriced = async () => {
    await setCreditPrice(db, 'company', textModel, '100')
    await setCreditPrice(db, 'company', imageModel, '10')
  }

  it('gói Credit: giữ trước theo trần, chốt theo token và số ảnh thật', async () => {
    await creditPriced()
    const day = new Date(Date.now() - 86_400_000)
    await addPrice(db, 'company', { modelCode: textModel, effectiveAt: day, mode: 'split', currency: 'USD', inputPrice: '0.15', outputPrice: '0.6', usdToVnd: '26000' })
    await addPrice(db, 'company', { modelCode: imageModel, effectiveAt: day, mode: 'image', currency: 'USD', imagePrice: '0.04', usdToVnd: '26000' })
    const credits = await customer({ kind: 'credits', quantity: 10000 })
    const site = await createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId: credits, name: 'C', domain: 'c.vn' })
    const { jobId } = await job({ siteId: site, generateImages: true })
    const [hold] = await reservations(jobId)
    expect(hold).toMatchObject({ quota_mode: 'credits', status: 'reserved' })
    expect(await runNext()).toBe('ready')
    const actual = (await jobCostVnd(db, jobId))!
    // 2 lần gọi chữ × (1000 × 0,15 + 2000 × 0,6) / 1 triệu USD, cộng 3 ảnh × 0,04 USD; tỷ giá 26.000.
    const textCalls = (await db.selectFrom('ai_calls').select('id').where('job_id', '=', jobId).where('stage', '<>', 'image').execute()).length
    expect(Number(actual)).toBeCloseTo(textCalls * 0.00135 * 26000 + 3 * 0.04 * 26000, 6)
    const [settled] = await reservations(jobId)
    expect(settled).toMatchObject({ status: 'used', held_amount: hold!.amount })
    // Mỗi lần gọi chữ 3.000 token × 100 / 1 triệu, cộng 3 ảnh × 10. Chi phí đồng chỉ để đối chiếu.
    expect(Number(settled!.amount)).toBeCloseTo(textCalls * 0.3 + 30, 6)
    expect(Number(settled!.actual_vnd)).toBeCloseTo(Number(actual), 6)
    const priced = await db.selectFrom('ai_calls').select(['cost_source', 'price_id']).where('job_id', '=', jobId).execute()
    expect(priced.every(call => call.cost_source === 'provider' && call.price_id)).toBe(true)
  })

  it('chọn ảnh: giữ Credit và tạo đúng số ảnh đã chọn, từ chối khi không còn ảnh nào', async () => {
    await creditPriced()
    const credits = await customer({ kind: 'credits', quantity: 10000 })
    const site = await createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId: credits, name: 'C', domain: 'c.vn' })
    const held = async (over: Partial<CreateJobInput>) => {
      const { jobId } = await job({ siteId: site, ...over })
      const [hold] = await reservations(jobId)
      return { jobId, amount: Number(hold!.amount) }
    }
    const one = await held({ generateImages: true, images: { cover: false, inline: 1 } })
    const standard = await held({ generateImages: true })
    const six = await held({ generateImages: true, images: { cover: true, inline: 5 } })
    expect(one.amount).toBeLessThan(standard.amount)
    expect(standard.amount).toBeLessThan(six.amount)
    expect(await row(one.jobId)).toMatchObject({ generate_images: 1, image_cover: 0, inline_images: 1 })
    expect(await row(standard.jobId)).toMatchObject({ image_cover: 1, inline_images: 2 })

    expect(await runNext()).toBe('ready')
    const images = await db.selectFrom('article_images').select(['slot', 'status']).where('job_id', '=', one.jobId).execute()
    expect(images).toEqual([{ slot: 1, status: 'ready' }])
    const composed = (await composeArticle(db, one.jobId, publicUrl))!
    expect(composed.article.Image).toBeFalsy()
    expect(composed.article.Content.match(/<figure/g)).toHaveLength(1)

    await expect(job({ siteId: site, generateImages: true, images: { cover: false, inline: 0 } })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(job({ siteId: site, generateImages: true, images: { cover: true, inline: 6 } })).rejects.toMatchObject({ code: 'invalid_input' })
    // Viết lại giữ lựa chọn ảnh của bài gốc.
    const again = await rewriteJob(db, admin, one.jobId, { autoDeliver: false })
    expect(await row(again.jobId)).toMatchObject({ image_cover: 0, inline_images: 1 })
  })

  it('hạn mức ảnh: gói theo số bài có N ảnh, trừ đúng số ảnh tạo được, hết thì từ chối', async () => {
    await db.updateTable('subscriptions').set({ image_limit: 4 }).where('customer_id', '=', customerId).execute()
    fake.image = body => body.prompt.includes('changing steel strings') ? { status: 400, error: 'content policy' } : undefined
    const { jobId } = await job({ generateImages: true })
    expect((await reservations(jobId)).map(r => [r.charge_key, r.quota_mode, r.status, Number(r.amount)]))
      .toEqual(expect.arrayContaining([['article', 'articles', 'reserved', 1], ['images', 'images', 'reserved', 3]]))
    expect(await imageBalance(db, 'company', customerId)).toMatchObject({ limit: 4, reserved: 3, remaining: 1 })
    expect(await runNext()).toBe('ready')
    // 1 ảnh bị từ chối: chỉ trừ 2 ảnh.
    const images = (await reservations(jobId)).find(r => r.charge_key === 'images')!
    expect({ status: images.status, amount: Number(images.amount) }).toEqual({ status: 'used', amount: 2 })
    expect(await imageBalance(db, 'company', customerId)).toMatchObject({ used: 2, remaining: 2 })
    await expect(job({ generateImages: true })).rejects.toMatchObject({ apiCode: 'images_exhausted' })
    const two = await job({ generateImages: true, images: { cover: true, inline: 1 } })
    await cancelJob(db, admin, two.jobId)
    expect((await reservations(two.jobId)).find(r => r.charge_key === 'images')).toMatchObject({ status: 'released' })
    // Không giới hạn số ảnh: không giữ hạn mức ảnh. Không được tạo ảnh: từ chối.
    await db.updateTable('subscriptions').set({ image_limit: null }).where('customer_id', '=', customerId).execute()
    const free = await job({ generateImages: true })
    expect((await reservations(free.jobId)).map(r => r.charge_key)).toEqual(['article'])
    await db.updateTable('customers').set({ allow_images: 0 }).where('id', '=', customerId).execute()
    await expect(job({ generateImages: true })).rejects.toMatchObject({ apiCode: 'images_not_allowed' })
    // Chế độ single: chủ website tự dùng API của CRM, không xét quyền ảnh.
    const single = await job({ generateImages: true }, { ...admin, mode: 'single' })
    expect(await row(single.jobId)).toMatchObject({ generate_images: 1, image_model_code: imageModel })
  })

  it('gói Credit: bài viết bằng key riêng, ảnh bằng API của công ty trừ Credit theo giá ảnh', async () => {
    await setCreditPrice(db, 'company', imageModel, '500')
    const credits = await customer({ kind: 'credits', quantity: 50000, creditValueVnd: 1 })
    await saveConnection({ db, encryptionKey, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }, 'company', credits, 'u1',
      { name: 'Key', baseUrl: fake.baseUrl, apiKey: fake.apiKey, purpose: 'text', model: 'gpt-4o-mini' })
    const site = await createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId: credits, name: 'K', domain: 'k.vn' })
    const actor: Actor = { mode: 'company', role: 'customer', customerId: credits }
    // Chưa có key ảnh riêng: theo nguồn viết là key riêng thì báo thiếu key ảnh; chọn ảnh của công ty thì giữ Credit cho ảnh.
    await expect(job({ siteId: site, key: { source: 'own' }, generateImages: true }, actor)).rejects.toThrow(/key tạo ảnh riêng/)
    const { jobId } = await job({ siteId: site, key: { source: 'own' }, generateImages: true, imageSource: 'service' }, actor)
    expect(await row(jobId)).toMatchObject({ key_mode: 'own', quota_mode: null, image_provider_code: expect.not.stringMatching(/^own$/) })
    const [hold] = await reservations(jobId)
    expect({ mode: hold!.quota_mode, status: hold!.status, amount: Number(hold!.amount) }).toEqual({ mode: 'credits', status: 'reserved', amount: 1500 })
    expect(await runNext()).toBe('ready')
    const [settled] = await reservations(jobId)
    expect({ status: settled!.status, amount: Number(settled!.amount) }).toEqual({ status: 'used', amount: 1500 })
  })

  it('ảnh bị từ chối không làm hỏng bài; ảnh lỗi mạng thử lại tối đa 3 lần', async () => {
    let tries = 0
    fake.image = body => {
      if (body.prompt.includes('changing steel strings')) return { status: 400, error: 'content policy' }
      if (body.prompt.includes('padded case')) { tries += 1; return tries < 3 ? { status: 503 } : undefined }
      return undefined
    }
    const { jobId } = await job({ generateImages: true })
    expect(await runNext()).toBe('ready')
    const images = await db.selectFrom('article_images').select(['slot', 'status', 'attempt_count', 'error_code']).where('job_id', '=', jobId).orderBy('slot').execute()
    expect(images).toMatchObject([
      { slot: 0, status: 'ready', attempt_count: 1 },
      { slot: 1, status: 'failed', attempt_count: 1, error_code: 'ai_rejected' },
      { slot: 2, status: 'ready', attempt_count: 3 },
    ])
    const detail = await getJob(db, admin, jobId, publicUrl)
    expect(detail.missingImages).toBe(1)
    expect(detail.article?.Content.match(/<figure>/g)).toHaveLength(1)
    expect(detail.article?.Content.match(/<figcaption>/g)).toHaveLength(1)
    expect(detail.article?.Content).not.toContain(imageReply.images.inline[0]!.caption)
  })

  it('bài bị treo: hết lease thì bỏ dở lần gọi AI và đưa về hàng đợi; worker cũ không ghi đè được', async () => {
    const { jobId } = await job()
    const claim = (await claimJob(writer))!
    await db.insertInto('ai_calls').values({
      id: 'call-1', job_id: jobId, customer_id: customerId, stage: 'outline', key_mode: 'service', provider_code: 'x', model_code: textModel,
      lease_token: claim.leaseToken, requested_at: new Date(),
    }).execute()
    expect(await recoverExpiredJobs(writer)).toBe(0)
    expect(await recoverExpiredJobs(writer, new Date(Date.now() + defaultLeaseMs + 1000))).toBe(1)
    expect(await row(jobId)).toMatchObject({ status: 'queued', error_code: 'worker_lost', lease_token: null })
    expect(await db.selectFrom('ai_calls').select(['status', 'cost_source']).where('id', '=', 'call-1').executeTakeFirst()).toEqual({ status: 'abandoned', cost_source: 'pending' })
    expect(await runJob(writer, claim)).toEqual({ outcome: 'lost' })
    expect(await runNext(new Date(Date.now() + 60 * 60_000))).toBe('ready')
  })

  describe('dừng bài đang viết', () => {
    const creditSite = async () => {
      await creditPriced()
      const credits = await customer({ kind: 'credits', quantity: 10000 })
      return createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId: credits, name: 'C', domain: 'c.vn' })
    }

    it('giữa hai bước: không gọi AI thêm, hủy bài, Credit chỉ trừ phần đã chạy', async () => {
      writer.cancelPollMs = 60_000
      const { jobId } = await job({ siteId: await creditSite() })
      const [hold] = await reservations(jobId)
      fake.chat = async body => {
        const stage = stageOf(body)
        calls.push(stage)
        // Khách bấm Dừng viết khi AI đang lập dàn ý; worker thấy trước bước viết.
        if (stage === 'outline') expect(await cancelJob(db, admin, jobId)).toBe('stopping')
        const content = stage === 'outline' ? outlineReply : articleReply()
        return { content: JSON.stringify(content), usage: { prompt_tokens: 1000, completion_tokens: 2000 } }
      }
      expect(await runNext()).toBe('canceled')
      expect(calls).toEqual(['outline'])
      expect(await row(jobId)).toMatchObject({ status: 'canceled', writing_stage: null, lease_token: null, connection_encrypted: null })
      expect((await row(jobId)).completed_at).not.toBeNull()
      const [settled] = await reservations(jobId)
      expect(settled).toMatchObject({ status: 'used', held_amount: hold!.amount, pending_reason: null })
      // Chỉ lần lập dàn ý: 3.000 token × 100 / 1 triệu.
      expect(Number(settled!.amount)).toBe(0.3)
      expect(await db.selectFrom('articles').select('job_id').where('job_id', '=', jobId).execute()).toEqual([])
      // Đã hủy thì không dừng hay hủy lại được.
      await expect(cancelJob(db, admin, jobId)).rejects.toMatchObject({ code: 'conflict' })
    })

    it('khi AI đang chạy: cắt lần gọi trong vài giây, chỉ trừ Credit cho lần gọi đã xong', async () => {
      writer.cancelPollMs = 20
      const { jobId } = await job({ siteId: await creditSite() })
      let started: () => void = () => undefined
      const drafting = new Promise<void>(done => { started = done })
      let release: () => void = () => undefined
      const hold = new Promise<void>(done => { release = done })
      fake.chat = async body => {
        const stage = stageOf(body)
        calls.push(stage)
        if (stage === 'article') { started(); await hold }
        const content = stage === 'outline' ? outlineReply : articleReply()
        return { content: JSON.stringify(content), usage: { prompt_tokens: 1000, completion_tokens: 2000 } }
      }
      const running = runNext()
      await drafting
      const began = Date.now()
      expect(await cancelJob(db, admin, jobId)).toBe('stopping')
      expect(await row(jobId)).toMatchObject({ status: 'writing', cancel_requested_at: expect.any(Date) })
      // Gọi lại khi đang dừng: không lỗi, không ghi thêm.
      expect(await cancelJob(db, admin, jobId)).toBe('stopping')
      expect(await running).toBe('canceled')
      expect(Date.now() - began).toBeLessThan(3_000)
      release()
      const aiCalls = await db.selectFrom('ai_calls').select(['stage', 'status', 'error_code', 'cost_source']).where('job_id', '=', jobId).orderBy('requested_at').execute()
      expect(aiCalls).toEqual([
        { stage: 'outline', status: 'succeeded', error_code: null, cost_source: 'pending' },
        { stage: 'draft', status: 'abandoned', error_code: 'canceled', cost_source: 'pending' },
      ])
      expect(await row(jobId)).toMatchObject({ status: 'canceled', lease_token: null })
      // Lần gọi bị cắt không có số token: không tính cho khách, không phải chờ đối soát.
      expect(await reservations(jobId)).toMatchObject([{ status: 'used', amount: '0.30', pending_reason: null }])
    })

    it('yêu cầu dừng tới ngay trước lúc hoàn tất thì bài bị hủy; bài đã xong thì từ chối dừng', async () => {
      writer.cancelPollMs = 60_000
      const { jobId } = await job({ generateImages: true })
      let images = 0
      fake.image = async () => {
        images += 1
        if (images === 3) await db.updateTable('jobs').set({ cancel_requested_at: new Date() }).where('id', '=', jobId).execute()
        return undefined
      }
      expect(await runNext()).toBe('canceled')
      expect(await row(jobId)).toMatchObject({ status: 'canceled' })
      expect(await reservations(jobId)).toMatchObject([{ status: 'released' }])
      expect(await db.selectFrom('articles').select('job_id').where('job_id', '=', jobId).execute()).toEqual([])
      expect(await db.selectFrom('deliveries').select('id').where('job_id', '=', jobId).execute()).toEqual([])

      fake.image = null
      const done = await job({ keyword: 'đàn ukulele' })
      expect(await runNext()).toBe('ready')
      await expect(cancelJob(db, admin, done.jobId)).rejects.toMatchObject({ code: 'conflict', message: expect.stringContaining('vừa viết xong') })
      expect(await reservations(done.jobId)).toMatchObject([{ status: 'used' }])
    })

    it('worker đã ngừng: hủy ngay; yêu cầu dừng còn treo thì phục hồi thành Đã hủy, không thử lại', async () => {
      const first = await job()
      const claim = (await claimJob(writer))!
      await db.insertInto('ai_calls').values({
        id: 'call-1', job_id: first.jobId, customer_id: customerId, stage: 'outline', key_mode: 'service', provider_code: 'x', model_code: textModel,
        lease_token: claim.leaseToken, requested_at: new Date(),
      }).execute()
      const expired = new Date(Date.now() + defaultLeaseMs + 1000)
      expect(await cancelJob(db, admin, first.jobId, expired)).toBe('canceled')
      expect(await row(first.jobId)).toMatchObject({ status: 'canceled', lease_token: null })
      expect(await db.selectFrom('ai_calls').select(['status', 'cost_source']).where('id', '=', 'call-1').executeTakeFirst()).toEqual({ status: 'abandoned', cost_source: 'pending' })
      expect(await reservations(first.jobId)).toMatchObject([{ status: 'released' }])
      expect(await runJob(writer, claim)).toEqual({ outcome: 'lost' })

      const second = await job({ keyword: 'đàn ukulele' })
      await claimJob(writer)
      expect(await cancelJob(db, admin, second.jobId)).toBe('stopping')
      expect(await recoverExpiredJobs(writer, new Date(Date.now() + defaultLeaseMs + 1000))).toBe(1)
      expect(await row(second.jobId)).toMatchObject({ status: 'canceled', lease_token: null })
      expect(await reservations(second.jobId)).toMatchObject([{ status: 'released' }])
      expect(await claimJob(writer, new Date(Date.now() + 60 * 60_000))).toBeNull()
    })
  })

  it('key riêng: không giữ hạn mức, không tính giá, xóa key khỏi bài khi xong', async () => {
    const own = await createCustomer(db, 'company', { name: 'Riêng', access: { kind: 'own' } })
    await saveConnection({ db, encryptionKey, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }, 'company', own, 'u1',
      { name: 'Key', baseUrl: fake.baseUrl, apiKey: fake.apiKey, purpose: 'text', model: 'gpt-4o-mini' })
    const site = await createSite({ db, encryptionKey, sitePolicy: { allowPrivate: true } }, { mode: 'company', customerId: null }, { customerId: own, name: 'O', domain: 'o.vn' })
    const actor: Actor = { mode: 'company', role: 'customer', customerId: own }
    await expect(job({ siteId: site }, actor)).rejects.toMatchObject({ code: 'not_allowed' })
    await expect(job({ siteId: site, key: { source: 'own' }, generateImages: true }, actor)).rejects.toThrow(/key tạo ảnh riêng/)
    const { jobId } = await job({ siteId: site, key: { source: 'own' } }, actor)
    expect(await row(jobId)).toMatchObject({ key_mode: 'own', quota_mode: null, provider_code: 'own' })
    expect((await row(jobId)).connection_encrypted).not.toContain(fake.apiKey)
    expect(await runNext()).toBe('ready')
    expect(await reservations(jobId)).toEqual([])
    expect((await row(jobId)).connection_encrypted).toBeNull()
    const aiCalls = await db.selectFrom('ai_calls').select(['key_mode', 'cost_source', 'cost_usd']).where('job_id', '=', jobId).execute()
    expect(aiCalls.every(call => call.key_mode === 'own' && call.cost_source === null && call.cost_usd === null)).toBe(true)
  })

  it('viết lại: bài mới chung nhóm, dùng bài cũ làm tư liệu; xóa bài không hoàn lượt', async () => {
    const { jobId } = await job()
    expect(await runNext()).toBe('ready')
    await expect(rewriteJob(db, admin, 'khong-co', { autoDeliver: false })).rejects.toMatchObject({ code: 'not_found' })
    const rewrite = await rewriteJob(db, admin, jobId, { autoDeliver: false, instructions: 'Ngắn gọn hơn' })
    const source = await row(jobId)
    expect(await row(rewrite.jobId)).toMatchObject({ mode: 'rewrite', source_job_id: jobId, group_id: source.group_id })
    fake.requests.length = 0
    expect(await runNext()).toBe('ready')
    const prompt = JSON.parse((fake.requests.find(request => request.path === '/chat/completions' && stageOf(request.body as ChatBody) === 'article')!.body as ChatBody).messages[1]!.content)
    expect(prompt.tác_vụ).toBe('Viết lại bài bằng văn phong và cấu trúc mới')
    expect(prompt.bài_tham_chiếu.Title).toBe('Cách chọn đàn guitar cho người mới bắt đầu học')
    expect(prompt.yêu_cầu_bổ_sung).toBe('Ngắn gọn hơn')
    expect(prompt.ngày_hiện_tại).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    await deleteJob(db, admin, jobId)
    expect(await reservations(jobId)).toMatchObject([{ status: 'used' }])
    expect(await db.selectFrom('article_groups').select('id').where('id', '=', source.group_id).execute()).toHaveLength(1)
    await deleteJob(db, admin, rewrite.jobId)
    expect(await db.selectFrom('article_groups').select('id').where('id', '=', source.group_id).execute()).toHaveLength(0)
  })

  it.each(['outline', 'article', 'repair', 'image'])('phản hồi %s đến muộn không sửa bài hoặc chi phí sau khi worker khác tiếp quản', async stage => {
    const { jobId } = await job({ generateImages: stage === 'image', images: { cover: true, inline: 0 } })
    const first = (await claimJob(writer))!
    const waiting = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const hold = async () => { waiting.resolve(); await release.promise }
    const chat = fake.chat
    fake.chat = async body => {
      if (stageOf(body) !== stage) return chat!(body)
      await hold()
      return { content: JSON.stringify(stage === 'outline' ? { ...outlineReply, title: 'Dàn ý cũ' } : articleReply('Bản nháp cũ')) }
    }
    if (stage === 'image') fake.image = async () => { await hold(); return undefined }
    const oldWorker = runJob(writer, first)
    try {
      await waiting.promise
      fake.chat = chat
      fake.image = null
      expect(await recoverExpiredJobs(writer, new Date(Date.now() + defaultLeaseMs + 1_000))).toBe(1)
      expect(await runNext(new Date(Date.now() + 60 * 60_000))).toBe('ready')
      const snapshot = async () => ({
        job: await row(jobId), article: await composeArticle(db, jobId, publicUrl),
        progress: await db.selectFrom('job_progress').selectAll().where('job_id', '=', jobId).execute(),
        calls: await db.selectFrom('ai_calls').selectAll().where('job_id', '=', jobId).orderBy('id').execute(),
        holds: await reservations(jobId), media: await db.selectFrom('media_files').select('id').orderBy('id').execute(),
      })
      const finished = await snapshot()
      expect(finished.calls).toContainEqual(expect.objectContaining({ lease_token: first.leaseToken, status: 'abandoned', cost_source: 'pending' }))
      release.resolve()
      expect(await oldWorker).toMatchObject({ outcome: 'lost' })
      expect(await snapshot()).toEqual(finished)
    } finally {
      release.resolve()
      await oldWorker
    }
  })

  it('phản hồi bản dịch đến sau khi hết lease không được ghi trước cả khi worker khác nhận bài', async () => {
    const { jobId } = await createJob(db, admin, {
      siteId, keyword: 'đàn', length: 900, autoDeliver: false, key: { source: 'service' }, locale: 'en',
    }, new Date(), { language: {
      languages: { source: 'vi', targets: ['en'] }, translationOfJobId: null, articleRef: null,
      translationSource: { Title: 'Bài gốc', Content: '<p>Nội dung gốc</p>' },
    } })
    fake.chat = async () => {
      await db.updateTable('jobs').set({ lease_expires_at: new Date(0) }).where('id', '=', jobId).execute()
      return { content: JSON.stringify({ ...articleReply(), FocusKeyword: 'Guitar' }) }
    }
    expect(await runNext()).toBe('lost')
    expect(await composeArticle(db, jobId, publicUrl)).toBeNull()
    expect(await recoverExpiredJobs(writer)).toBe(1)
    expect(await db.selectFrom('ai_calls').select('status').execute()).toEqual([{ status: 'abandoned' }])
  })

  it('mất lease khi tạo lại ảnh không thay ảnh cũ hay chốt lại hạn mức', async () => {
    await db.updateTable('subscriptions').set({ image_limit: 2 }).where('customer_id', '=', customerId).execute()
    const { jobId } = await job({ generateImages: true, images: { cover: true, inline: 0 } })
    expect(await runNext()).toBe('ready')
    const image = await db.selectFrom('article_images').select(['id', 'media_id']).where('job_id', '=', jobId).executeTakeFirstOrThrow()
    await regenerateImage(db, admin, jobId, image.id, 'Thử một ảnh đại diện khác')
    const claim = (await claimImage(writer))!
    fake.image = async () => {
      await recoverExpiredImages(writer, new Date(Date.now() + defaultLeaseMs))
      return undefined
    }
    expect(await runImage(writer, claim)).toBe('lost')
    expect(await db.selectFrom('article_images').selectAll().where('id', '=', image.id).executeTakeFirst())
      .toMatchObject({ status: 'ready', media_id: image.media_id, error_code: 'worker_lost' })
    expect(await db.selectFrom('ai_calls').select('status').where('lease_token', '=', claim.leaseToken).execute())
      .toEqual([{ status: 'abandoned' }])
    expect(await imageBalance(db, 'company', customerId)).toMatchObject({ used: 1, reserved: 0 })
  })

  it('xét chung lịch và bài viết ngay theo thời gian, bỏ qua bài đã bị worker khác khóa', async () => {
    const now = new Date()
    const before = new Date(now.getTime() - 3_600_000)
    const early = await job({}, admin, before)
    const due = await job({ scheduleAt: new Date(before.getTime() + 1_800_000) }, admin, before)
    const last = await job({}, admin, now)
    await withTransaction(db, async tx => {
      await tx.selectFrom('jobs').select('id').where('id', '=', early.jobId).forUpdate().executeTakeFirstOrThrow()
      expect(await claimJob(writer, now)).toMatchObject({ jobId: due.jobId })
    })
    expect(await claimJob(writer, now)).toMatchObject({ jobId: early.jobId })
    expect(await claimJob(writer, now)).toMatchObject({ jobId: last.jobId })
  })

  it('bỏ qua hơn 10 bài cùng nhà cung cấp bận để nhận bài dùng key riêng phía sau', async () => {
    await db.updateTable('subscriptions').set({ daily_limit: null }).where('customer_id', '=', customerId).execute()
    await db.updateTable('ai_providers').set({ max_concurrency: 1 }).execute()
    await job()
    expect(await claimJob(writer)).not.toBeNull()
    const earlier = new Date(Date.now() - 1000)
    for (let i = 0; i < 11; i++) await job({}, admin, earlier)
    await saveConnection(writer, 'company', customerId, 'u1',
      { name: 'Key', baseUrl: fake.baseUrl, apiKey: fake.apiKey, purpose: 'text', model: 'gpt-4o-mini' })
    const own = await job({ key: { source: 'own' } }, { ...admin, role: 'customer', customerId })
    expect(await claimJob(writer)).toMatchObject({ jobId: own.jobId })
  })

  it('yêu cầu vượt trần token không được gửi, trả lại lượt thay vì chờ vô hạn', async () => {
    await db.updateTable('ai_providers').set({ tokens_per_minute: 1 }).execute()
    const { jobId } = await job()
    expect(await runNext()).toBe('failed')
    expect(calls).toEqual([])
    expect(await row(jobId)).toMatchObject({ error_code: 'provider_limits', attempt_count: 1 })
    expect(await reservations(jobId)).toMatchObject([{ status: 'released' }])
  })

  it('mỗi lần gọi phải lấy lượt kể cả trong cùng bài, hủy được trong khi chờ lượt tiếp theo', async () => {
    await db.updateTable('ai_providers').set({ requests_per_minute: 1 }).execute()
    writer.cancelPollMs = 20
    const { jobId } = await job()
    const running = runNext()
    await expect.poll(async () => (await row(jobId)).writing_stage).toBe('draft')
    expect(await cancelJob(db, admin, jobId)).toBe('stopping')
    expect(await running).toBe('canceled')
    expect(calls).toEqual(['outline'])
    expect(await db.selectFrom('ai_calls').select('stage').execute()).toEqual([{ stage: 'outline' }])
  })

  it('ngân sách luồng, số lần gọi và token dùng chung giữa các worker, kể cả lần gửi lại và tạo ảnh', async () => {
    const text = await db.selectFrom('ai_providers').select('code').where('purpose', '=', 'text').executeTakeFirstOrThrow()
    const studio = await db.selectFrom('ai_providers').select('code').where('purpose', '=', 'image').executeTakeFirstOrThrow()
    await db.updateTable('ai_providers').set({ max_concurrency: 1, requests_per_minute: 2, tokens_per_minute: 200 }).execute()
    const request = (id: string, stage: 'outline' | 'keyword' | 'image', tokens: number, retry = false) =>
      withTransaction(db, tx => registerCall(tx, {
        id, stage, key_mode: 'service', provider_code: stage === 'image' ? studio.code : text.code,
        model_code: stage === 'image' ? imageModel : textModel, budget_tokens: tokens,
      }, retry))
    const parallel = await Promise.all([request('a', 'image', 100), request('b', 'image', 100)])
    expect(parallel.filter(Boolean)).toHaveLength(1)
    expect(await request('c', 'outline', 120)).toBeInstanceOf(Date)
    expect(await request('d', 'keyword', 10)).toBeNull()
    await db.updateTable('ai_calls').set({ status: 'succeeded', input_tokens: 50, output_tokens: 20 }).where('id', '=', 'c').execute()
    expect(await request('e', 'keyword', 131)).toBeNull()
    expect(await request('e', 'keyword', 130)).toBeInstanceOf(Date)
    await db.updateTable('ai_calls').set({ requested_at: new Date(Date.now() - 61_000) }).where('id', '=', 'c').execute()
    await db.updateTable('ai_providers').set({ tokens_per_minute: 260 }).where('code', '=', text.code).execute()
    expect(await request('e', 'keyword', 130, true)).toBeInstanceOf(Date)
    await db.updateTable('ai_calls').set({ status: 'succeeded', input_tokens: 5, output_tokens: 2 }).where('id', '=', 'e').execute()
    expect(await request('f', 'outline', 1)).toBeNull()
    await job()
    expect(await claimJob(writer)).toBeNull()
    await db.updateTable('ai_calls').set({ requested_at: new Date(0), compatibility_retry_at: new Date(0) }).where('id', '=', 'e').execute()
    expect(await claimJob(writer)).not.toBeNull()
  })

  it('giới hạn số bài viết cùng lúc của nhà cung cấp', async () => {
    await db.updateTable('ai_providers').set({ max_concurrency: 1 }).execute()
    await job()
    await job()
    expect(await claimJob(writer)).not.toBeNull()
    expect(await claimJob(writer)).toBeNull()
  })

  const promptOf = (stage: Stage) => {
    const request = fake.requests.filter(item => item.path === '/chat/completions' && stageOf(item.body as ChatBody) === stage).at(-1)
    return JSON.parse((request!.body as ChatBody).messages[1]!.content) as Record<string, unknown>
  }
  const setRuntime = (values: Record<string, unknown>) =>
    db.insertInto('settings').values({ section: 'runtime', settings: JSON.stringify(values) }).onDuplicateKeyUpdate({ settings: JSON.stringify(values) }).execute()

  it('nghiên cứu web: nguồn vào dàn ý và bài; lần thử sau dùng lại; tắt trong Cài đặt hoặc khách chưa được dùng thì bỏ qua', async () => {
    let searches = 0
    const search = createServer((_request, response) => {
      searches += 1
      response.writeHead(200, { 'content-type': 'text/html' })
      response.end(resultsPage)
    })
    await new Promise<void>(done => search.listen(0, '127.0.0.1', done))
    try {
      writer.research = { endpoint: `http://127.0.0.1:${(search.address() as AddressInfo).port}/html/`, policy: { allowPrivate: true } }
      // Khách chưa được dùng API tìm kiếm của công ty và chưa có key riêng: không tìm.
      await setRuntime({ researchProvider: 'duckduckgo' })
      const blocked = await createJob(db, admin, { siteId, keyword: 'đàn guitar', length: 1000, autoDeliver: false, key: { source: 'service' } }, undefined, { useResearch: true })
      expect(await runNext()).toBe('ready')
      expect(searches).toBe(0)
      expect((await db.selectFrom('job_progress').select('research_review').where('job_id', '=', blocked.jobId).executeTakeFirstOrThrow()).research_review)
        .toMatchObject({ status: 'disabled' })
      await db.updateTable('customers').set({ allow_research: 1 }).execute()
      failStage = { stage: 'outline', status: 503, times: 1 }
      const { jobId } = await createJob(db, admin, { siteId, keyword: 'đàn guitar', length: 1000, autoDeliver: false, key: { source: 'service' } }, undefined, { useResearch: true })
      fake.requests.length = 0
      expect(await runNext()).toBe('queued')
      expect(await runNext(new Date(Date.now() + 60 * 60_000))).toBe('ready')
      expect(searches).toBe(1)
      const progress = await db.selectFrom('job_progress').select('research_review').where('job_id', '=', jobId).executeTakeFirstOrThrow()
      expect(progress.research_review).toMatchObject({ status: 'found', query: 'đàn guitar', sources: [{ url: 'https://vi.wikipedia.org/wiki/%C4%90%C3%A0n_guitar' }, {}] })
      for (const stage of ['outline', 'article'] as const) {
        expect(promptOf(stage).nghiên_cứu_web).toMatchObject([{ số_thứ_tự: 1, url: 'https://vi.wikipedia.org/wiki/%C4%90%C3%A0n_guitar' }, { số_thứ_tự: 2 }])
      }

      // Tắt nghiên cứu trong Cài đặt: không tìm, prompt không có nghiên cứu.
      await setRuntime({ researchEnabled: false, researchProvider: 'duckduckgo' })
      const second = await createJob(db, admin, { siteId, keyword: 'dây đàn', length: 1000, autoDeliver: false, key: { source: 'service' } }, undefined, { useResearch: true })
      expect(await runNext()).toBe('ready')
      expect(searches).toBe(1)
      expect((await db.selectFrom('job_progress').select('research_review').where('job_id', '=', second.jobId).executeTakeFirstOrThrow()).research_review)
        .toMatchObject({ status: 'disabled' })
      expect(promptOf('outline').nghiên_cứu_web).toBeNull()
    } finally {
      await new Promise(done => search.close(done))
    }
  })

  it('quyền tìm kiếm web: single theo Cài đặt; company theo key riêng của khách hoặc công ty cho dùng', async () => {
    await setRuntime({ researchProvider: 'tavily' })
    expect(await researchAccess(db, 'single', customerId)).toEqual({ available: false, source: null })
    expect(await researchAccess(db, 'company', customerId)).toEqual({ available: false, source: null })
    await setRuntime({ researchProvider: 'duckduckgo' })
    expect(await researchAccess(db, 'single', customerId)).toEqual({ available: true, source: 'company' })
    // Công ty có cấu hình nhưng chưa cho khách dùng.
    expect(await researchAccess(db, 'company', customerId)).toEqual({ available: false, source: null })
    await db.updateTable('customers').set({ allow_research: 1 }).where('id', '=', customerId).execute()
    expect(await researchAccess(db, 'company', customerId)).toEqual({ available: true, source: 'company' })
    expect(await researchChoices(db, encryptionKey, 'company', customerId)).toEqual([{ provider: 'duckduckgo' }])
    // Key riêng của khách được ưu tiên, kể cả khi công ty không cho dùng key của công ty.
    await db.updateTable('customers').set({ allow_research: 0 }).where('id', '=', customerId).execute()
    await expect(saveCustomerResearchKeys(db, 'company', encryptionKey, customerId, { brave: 'co khoang trang' })).rejects.toMatchObject({ code: 'invalid_input' })
    await saveCustomerResearchKeys(db, 'company', encryptionKey, customerId, { brave: 'brave-key-12345' })
    expect((await db.selectFrom('customers').select('research_keys_encrypted').where('id', '=', customerId).executeTakeFirstOrThrow()).research_keys_encrypted)
      .not.toContain('brave-key')
    expect(await customerResearchKeys(db, 'company', encryptionKey, customerId)).toEqual({ keys: { tavily: false, brave: true }, companyAllowed: false })
    expect(await researchAccess(db, 'company', customerId)).toEqual({ available: true, source: 'customer' })
    expect((await researchChoices(db, encryptionKey, 'company', customerId))[0]).toMatchObject({ provider: 'brave', apiKey: 'brave-key-12345' })
    await saveCustomerResearchKeys(db, 'company', encryptionKey, customerId, { clear: ['brave'] })
    expect(await researchAccess(db, 'company', customerId)).toEqual({ available: false, source: null })
    // Tắt nghiên cứu trong Cài đặt: không ai dùng được.
    await setRuntime({ researchEnabled: false, researchProvider: 'duckduckgo' })
    expect(await researchAccess(db, 'single', customerId)).toEqual({ available: false, source: null })
  })

  it('số lần thử viết và thời gian chờ AI theo Cài đặt → Vận hành', async () => {
    await setRuntime({ writerMaxAttempts: 1, outlineTimeoutSeconds: 45 })
    failStage = { stage: 'article', status: 503, times: 10 }
    const { jobId } = await job()
    expect(await runNext()).toBe('failed')
    expect(await row(jobId)).toMatchObject({ status: 'failed', attempt_count: 1 })
    expect(await reservations(jobId)).toMatchObject([{ status: 'released' }])
  })

  it('lưu trữ dữ liệu: rút ngắn phải xác nhận; dọn theo lịch, giữ bài còn việc dở, không đụng hạn mức và chi phí', async () => {
    await createAdmin(db, { username: 'quantri', email: 'quantri@example.test', password: 'mat-khau-quan-tri' })
    const signed = await login({ db, mode: 'company', encryptionKey }, { username: 'quantri', password: 'mat-khau-quan-tri', remember: false, ip: '10.0.0.1' })
    if (signed.kind !== 'session') throw new Error('Không mong đợi bước nhập mã')
    const confirmed = await confirmPassword(db, (await readSession(db, 'company', signed.session.token))!, 'mat-khau-quan-tri')

    const ids: string[] = []
    for (let i = 0; i < 3; i++) {
      ids.push((await job()).jobId)
      expect(await runNext()).toBe('ready')
    }
    const [old, sending, recent] = ids as [string, string, string]
    const now = new Date()
    const longAgo = new Date(now.getTime() - 40 * 86_400_000)
    await db.updateTable('jobs').set({ completed_at: longAgo }).where('id', 'in', [old, sending]).execute()
    await db.insertInto('deliveries').values([
      { id: randomUUID(), job_id: old, event: 'article.ready', status: 'delivered', attempt_count: 1, delivered_at: longAgo, updated_at: longAgo },
      { id: randomUUID(), job_id: sending, event: 'article.ready', status: 'pending', next_attempt_at: now },
      { id: randomUUID(), job_id: recent, event: 'article.ready', status: 'failed', attempt_count: 4, updated_at: longAgo },
    ]).execute()
    const usedBefore = await db.selectFrom('quota_reservations').select(['job_id', 'status']).orderBy('job_id').execute()
    const callsBefore = await db.selectFrom('ai_calls').select('id').execute()

    const policy = { articleRetentionDays: 30, deliveryRetentionDays: 30, cleanupIntervalMinutes: 60 }
    await expect(saveRetention(db, 'company', confirmed, { revision: 0, values: policy }, now)).rejects.toMatchObject({
      code: 'confirm_required', details: { articles: 1, deliveries: 2 },
    })
    const saved = await saveRetention(db, 'company', confirmed, { revision: 0, values: policy, confirmDeletion: true }, now)
    expect(saved).toMatchObject({ revision: 1, retention: policy, retentionChangedAt: now })

    // Lượt dọn đầu tiên chờ một chu kỳ, để kịp đổi lại nếu nhập nhầm.
    expect(await runScheduledRetention(db, new Date(now.getTime() + 30 * 60_000))).toBeNull()
    // Cài đặt đổi giữa chừng: lượt dọn dừng, không xóa theo thời gian lưu cũ.
    expect(await deleteOldData(db, { articleRetentionDays: 10, deliveryRetentionDays: 10 }, now)).toEqual({ articles: 0, deliveries: 0 })

    const due = new Date(now.getTime() + 61 * 60_000)
    expect(await runScheduledRetention(db, due)).toEqual({ articles: 1, deliveries: 2 })
    const left = await db.selectFrom('jobs').select('id').where('id', 'in', ids).execute()
    expect(left.map(item => item.id).sort()).toEqual([sending, recent].sort())
    expect(await db.selectFrom('deliveries').select(['job_id', 'status']).execute()).toEqual([{ job_id: sending, status: 'pending' }])
    expect((await db.selectFrom('jobs').select('retention_checked_at').where('id', '=', sending).executeTakeFirstOrThrow()).retention_checked_at).not.toBeNull()
    // Hạn mức đã dùng và chi phí AI còn nguyên.
    expect(await db.selectFrom('quota_reservations').select(['job_id', 'status']).orderBy('job_id').execute()).toEqual(usedBefore)
    expect(await db.selectFrom('ai_calls').select('id').execute()).toHaveLength(callsBefore.length)
    expect(await db.selectFrom('ai_calls').select('id').where('job_id', '=', old).execute()).toEqual([])
    // Lượt sau phải chờ thêm một chu kỳ.
    expect(await runScheduledRetention(db, new Date(due.getTime() + 60_000))).toBeNull()

    // Kéo dài thời gian lưu thì không cần xác nhận.
    await expect(saveRetention(db, 'company', confirmed, { revision: 1, values: { ...policy, articleRetentionDays: 0 } }, now)).resolves.toMatchObject({ revision: 2 })
  })
})
