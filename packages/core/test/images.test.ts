import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { setCreditPrice } from '../src/ai/credits.ts'
import { addModels, connectProvider, type AiContext } from '../src/ai/providers.ts'
import { sendArticle } from '../src/deliveries/deliveries.ts'
import { deleteOldData } from '../src/settings/retention.ts'
import { retentionImpact } from '../src/settings/runtime.ts'
import { createJob, type Actor } from '../src/jobs/create.ts'
import {
  cancelImageRegeneration, imageChargeKey, imageHolds, maxImageRegenerations, regenerateImage, removeImage, restampImages, restoreImage, updateImageAlt,
} from '../src/jobs/images.ts'
import { serveImage } from '../src/media/media.ts'
import { getSiteOverlay, saveSiteOverlay, siteOverlayEditor, siteOverlayPreviews } from '../src/sites/overlays.ts'
import { composeArticle, deleteJob } from '../src/jobs/manage.ts'
import { claimImage, claimJob, recoverExpiredImages, runImage, runJob, type WriterContext } from '../src/jobs/writer.ts'
import { createSite, issueWebhookSecret } from '../src/sites/sites.ts'
import { applyMode } from '../src/system.ts'
import { startFakeOpenAi, type ChatBody, type FakeOpenAi } from './fake-openai.ts'
import { customerWithPackage, type PackageFixture } from './subscription-fixture.ts'

const encryptionKey = Buffer.alloc(32, 7)
const publicUrl = 'https://crm.test'
const admin: Actor = { mode: 'company', role: 'admin', customerId: null }

const outline = {
  title: 'Cách chọn đàn guitar cho người mới', searchIntent: 'Chọn đàn', audience: 'Người mới', angle: 'Thực tế', questions: [],
  sections: ['Chọn kích thước đàn', 'Chọn dây đàn', 'Thử đàn tại cửa hàng', 'Bảo quản đàn'].map(heading => ({ heading, purpose: 'p', estimatedWords: 250 })),
}
/** Mô tả ảnh soạn sau khi bài viết xong. */
const plan = {
  images: {
    cover: { prompt: 'A wooden acoustic guitar resting on a stand in a bright, calm music room with soft daylight', alt: 'Cây đàn guitar gỗ trên giá' },
    inline: [
      { sectionIndex: 2, prompt: 'Close-up of hands changing steel strings on an acoustic guitar on a wooden table', alt: 'Thay dây đàn', caption: 'Kiểm tra chốt giữ dây.' },
      { sectionIndex: 3, prompt: 'An acoustic guitar inside an open padded case next to a small humidity pack', alt: 'Đàn trong hộp', caption: 'Hộp có đệm bảo vệ đàn.' },
    ],
  },
}
const paragraph = (topic: string) => `<p>${`Khi chọn đàn guitar cho người mới, ${topic} là điều cần xem kỹ. `.repeat(6)}</p>`
const article = {
  Title: 'Cách chọn đàn guitar cho người mới bắt đầu học', SeoTitle: 'Cách chọn đàn guitar cho người mới bắt đầu học',
  Content: [paragraph('mở bài'), ...outline.sections.flatMap(section => [`<h2>${section.heading}</h2>`, paragraph(section.heading)])].join(''),
  Slug: 'chon-dan-guitar', Desc: 'Tóm tắt bài', Description: 'Hướng dẫn chọn đàn guitar cho người mới.', Keywords: ['đàn guitar'],
}
const newPrompt = 'A close-up of a bright red electric guitar on a studio stand, soft daylight from the left'

describeDb('sửa từng ảnh của bài', () => {
  let db: Database
  let fake: FakeOpenAi
  let mediaDir: string
  let writer: WriterContext
  let textModel: string
  let imageModel: string

  beforeAll(async () => {
    fake = await startFakeOpenAi()
    mediaDir = await mkdtemp(join(tmpdir(), 'crm-media-'))
  })
  afterAll(async () => { await db?.destroy(); await fake.close(); await rm(mediaDir, { recursive: true, force: true }) })

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await applyMode(db, 'company')
    fake.image = null
    fake.chat = (body: ChatBody) => {
      const system = body.messages[0]?.content ?? ''
      const content = system.startsWith('Bạn là biên tập viên lập dàn ý') ? outline : system.startsWith('Bạn là biên tập viên SEO') ? {}
        : system.startsWith('Bạn là biên tập viên ảnh') ? plan : article
      return { content: JSON.stringify(content), usage: { prompt_tokens: 1000, completion_tokens: 2000 } }
    }
    const ai: AiContext = { db, encryptionKey, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }
    const provider = await connectProvider(ai, { name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    ;[textModel] = await addModels(ai, provider.code, 'text', ['gpt-4o-mini']) as [string]
    const studio = await connectProvider(ai, { purpose: 'image', name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    ;[imageModel] = await addModels(ai, studio.code, 'image', ['gpt-image-1'], { imageSize: '1536x1024' }) as [string]
    writer = { db, encryptionKey, mediaDir, policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true }, imageRetryDelayMs: 0 }
  })

  const readyArticle = async (plan?: PackageFixture, choice?: { cover: boolean, inline: number }, setup?: (siteId: string) => Promise<void>) => {
    const customerId = await customerWithPackage(db, plan ?? { kind: 'articles', quantity: 100, models: [textModel], imageModels: [imageModel] })
    const sites = { db, encryptionKey, sitePolicy: { allowPrivate: true } }
    const siteId = await createSite(sites, { mode: 'company', customerId: null }, { customerId, name: 'Blog', domain: `b${Math.random()}.vn`.replace('0.', ''), webhookUrl: 'https://anphat.vn/hook' })
    await issueWebhookSecret(sites, { mode: 'company', customerId: null }, siteId)
    await setup?.(siteId)
    const { jobId } = await createJob(db, admin, { siteId, keyword: 'đàn guitar', length: 1000, autoDeliver: false, key: { source: 'service' }, generateImages: true, images: choice })
    const claim = (await claimJob(writer))!
    expect((await runJob(writer, claim)).outcome).toBe('ready')
    const images = await db.selectFrom('article_images').selectAll().where('job_id', '=', jobId).orderBy('slot').execute()
    return { jobId, customerId, siteId, images }
  }
  const image = (id: string) => db.selectFrom('article_images').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
  const drawNext = async () => {
    const claim = await claimImage(writer)
    return claim ? runImage(writer, claim) : null
  }

  const imageCases = [0, 1, 2, 3, 4, 5].flatMap(inline =>
    (inline === 0 ? [true] : [false, true]).map(cover => ({ inline, cover })))
  it.each(imageCases)('worker lưu đủ $inline ảnh nội dung, ảnh đại diện $cover', async ({ inline, cover }) => {
    const { images } = await readyArticle(undefined, { cover, inline })
    expect(images.map(i => i.slot)).toEqual(Array.from({ length: inline + Number(cover) }, (_, i) => i + Number(!cover)))
    expect(images.every(i => i.status === 'ready' && (i.section_index === null) === (i.slot === 0))).toBe(true)
  })

  it('không dọn bài có ảnh chờ hoặc đang tạo lại, không treo khoản giữ', async () => {
    const { jobId, images, customerId } = await readyArticle()
    const policy = { articleRetentionDays: 30, deliveryRetentionDays: 0 }
    await db.insertInto('settings').values({ section: 'runtime', settings: JSON.stringify(policy) }).execute()
    await db.updateTable('subscriptions').set({ image_limit: 5 }).where('customer_id', '=', customerId).execute()
    await db.updateTable('jobs').set({ completed_at: new Date(0) }).where('id', '=', jobId).execute()
    await regenerateImage(db, admin, jobId, images[0]!.id, newPrompt)
    expect((await retentionImpact(db, policy)).articles).toBe(0)
    expect((await deleteOldData(db, policy)).articles).toBe(0)
    const claim = await claimImage(writer)
    expect((await deleteOldData(db, policy, new Date(Date.now() + 1000))).articles).toBe(0)
    expect(await runImage(writer, claim!)).toBe('ready')
    expect((await deleteOldData(db, policy, new Date(Date.now() + 2000))).articles).toBe(1)
    expect(await db.selectFrom('quota_reservations').select('status').where('quota_mode', '=', 'images').execute()).toEqual([{ status: 'used' }])
  })

  it('tạo lại: giữ ảnh cũ trong bài tới khi có ảnh mới rồi thay', async () => {
    const { jobId, images } = await readyArticle()
    const cover = images[0]!
    expect((await regenerateImage(db, admin, jobId, cover.id, newPrompt)).held).toBeNull()
    expect(await image(cover.id)).toMatchObject({ status: 'queued', regenerate_count: 1, prompt: newPrompt, media_id: cover.media_id })
    // Ảnh cũ vẫn nằm trong bài khi đang chờ.
    const before = (await composeArticle(db, jobId, publicUrl))!
    expect(before.article.Image?.Url).toContain(cover.media_id!.slice(-12))
    await expect(regenerateImage(db, admin, jobId, cover.id, newPrompt)).rejects.toMatchObject({ code: 'conflict' })
    await expect(removeImage(db, admin, jobId, cover.id)).rejects.toMatchObject({ code: 'conflict' })
    await expect(deleteJob(db, admin, jobId)).rejects.toMatchObject({ code: 'conflict' })

    expect(await drawNext()).toBe('ready')
    expect(await drawNext()).toBeNull()
    const after = await image(cover.id)
    expect(after).toMatchObject({ status: 'ready', lease_token: null, error_code: null })
    expect(after.media_id).not.toBe(cover.media_id)
    expect((fake.requests.at(-1)!.body as { prompt: string }).prompt).toBe(newPrompt)
    const composed = (await composeArticle(db, jobId, publicUrl))!
    expect(composed.article.Image?.Url).toContain(after.media_id!.slice(-12))
    const calls = await db.selectFrom('ai_calls').select(['stage', 'charge_key', 'status']).where('job_id', '=', jobId).where('charge_key', 'like', 'image:%').execute()
    expect(calls).toEqual([{ stage: 'image', charge_key: imageChargeKey(cover.id, 1), status: 'succeeded' }])
  })

  it('tạo lỗi thì giữ ảnh cũ và ghi lý do; hết lượt tạo lại thì từ chối', async () => {
    const { jobId, images } = await readyArticle()
    const inline = images[1]!
    fake.image = () => ({ status: 400, error: 'content policy' })
    await regenerateImage(db, admin, jobId, inline.id, newPrompt)
    expect(await drawNext()).toBe('failed')
    expect(await image(inline.id)).toMatchObject({ status: 'ready', media_id: inline.media_id, error_code: 'ai_rejected' })
    expect((await image(inline.id)).error_message).toContain('vẫn dùng ảnh cũ')
    expect((await composeArticle(db, jobId, publicUrl))!.article.Content).toContain(inline.media_id!.slice(-12))

    await db.updateTable('article_images').set({ regenerate_count: maxImageRegenerations }).where('id', '=', inline.id).execute()
    await expect(regenerateImage(db, admin, jobId, inline.id, newPrompt)).rejects.toMatchObject({ code: 'not_allowed' })
    await expect(regenerateImage(db, admin, jobId, images[0]!.id, 'ngắn')).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('sửa chữ thay thế, bỏ và đưa ảnh lại vào bài', async () => {
    const { jobId, images } = await readyArticle()
    const [cover, first] = images as [typeof images[0], typeof images[0]]
    await updateImageAlt(db, admin, jobId, cover.id, '  Đàn   guitar gỗ  ')
    expect((await composeArticle(db, jobId, publicUrl))!.article.Image?.Alt).toBe('Đàn guitar gỗ')
    await expect(updateImageAlt(db, admin, jobId, cover.id, '   ')).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(updateImageAlt(db, admin, jobId, cover.id, 'x'.repeat(301))).rejects.toMatchObject({ code: 'invalid_input' })

    await removeImage(db, admin, jobId, cover.id)
    await removeImage(db, admin, jobId, first.id)
    const composed = (await composeArticle(db, jobId, publicUrl))!
    expect(composed.article.Image).toBeUndefined()
    expect(composed.article.Content.match(/<figure/g)).toHaveLength(1)
    expect(composed.article.Content).not.toContain(first.media_id!.slice(-12))
    await expect(regenerateImage(db, admin, jobId, first.id, newPrompt)).rejects.toMatchObject({ code: 'conflict' })

    await restoreImage(db, admin, jobId, first.id)
    expect((await composeArticle(db, jobId, publicUrl))!.article.Content.match(/<figure/g)).toHaveLength(2)
    // Khách khác không sửa được.
    const other: Actor = { mode: 'company', role: 'customer', customerId: '00000000-0000-0000-0000-000000000000' }
    await expect(updateImageAlt(db, other, jobId, first.id, 'Khác')).rejects.toMatchObject({ code: 'not_found' })
  })

  it('chặn khi bài đang chờ giao và khi khách không được tạo ảnh', async () => {
    const { jobId, customerId, images } = await readyArticle()
    await sendArticle(db, admin, jobId)
    await expect(regenerateImage(db, admin, jobId, images[0]!.id, newPrompt)).rejects.toMatchObject({ code: 'conflict' })
    await expect(updateImageAlt(db, admin, jobId, images[0]!.id, 'Mới')).rejects.toMatchObject({ code: 'conflict' })
    await expect(removeImage(db, admin, jobId, images[0]!.id)).rejects.toMatchObject({ code: 'conflict' })
    await db.updateTable('deliveries').set({ status: 'failed' }).where('job_id', '=', jobId).execute()
    await updateImageAlt(db, admin, jobId, images[0]!.id, 'Mới')

    await db.updateTable('customers').set({ allow_images: 0 }).where('id', '=', customerId).execute()
    await expect(regenerateImage(db, admin, jobId, images[0]!.id, newPrompt)).rejects.toMatchObject({ code: 'not_allowed' })
  })

  it('gói Credit: giữ giá một ảnh, hủy thì hoàn, tạo xong thì trừ đúng giá một ảnh', async () => {
    await setCreditPrice(db, 'company', textModel, '100')
    await setCreditPrice(db, 'company', imageModel, '10.4')
    const { jobId, images } = await readyArticle({ kind: 'credits', quantity: 10000 })
    const cover = images[0]!
    // 10,4 Credit mỗi ảnh, giữ tròn lên 11.
    expect(Number((await regenerateImage(db, admin, jobId, cover.id, newPrompt)).held)).toBe(11)
    expect(Object.entries(await imageHolds(db, jobId)).map(([id, amount]) => [id, Number(amount)])).toEqual([[cover.id, 11]])
    await cancelImageRegeneration(db, admin, jobId, cover.id)
    expect(await image(cover.id)).toMatchObject({ status: 'ready', media_id: cover.media_id })
    const first = await db.selectFrom('quota_reservations').selectAll().where('charge_key', '=', imageChargeKey(cover.id, 1)).executeTakeFirstOrThrow()
    expect(first.status).toBe('released')

    await regenerateImage(db, admin, jobId, cover.id, newPrompt)
    expect(await drawNext()).toBe('ready')
    const second = await db.selectFrom('quota_reservations').selectAll().where('charge_key', '=', imageChargeKey(cover.id, 2)).executeTakeFirstOrThrow()
    expect(second).toMatchObject({ status: 'used' })
    expect([Number(second.amount), Number(second.held_amount)]).toEqual([10.4, 11])
    expect(await imageHolds(db, jobId)).toEqual({})
    // Khoản của bài không bị đụng tới.
    const articleHold = await db.selectFrom('quota_reservations').select('status').where('job_id', '=', jobId).where('charge_key', '=', 'article').executeTakeFirstOrThrow()
    expect(articleHold.status).toBe('used')
  })

  it('hạn mức ảnh: mỗi lần tạo lại tính 1 ảnh, lỗi thì hoàn, hết lượt thì từ chối', async () => {
    const { jobId, customerId, images } = await readyArticle()
    await db.updateTable('subscriptions').set({ image_limit: 5 }).where('customer_id', '=', customerId).execute()
    const cover = images[0]!
    const charge = (n: number) => db.selectFrom('quota_reservations').select(['quota_mode', 'status', 'amount']).where('charge_key', '=', imageChargeKey(cover.id, n)).executeTakeFirstOrThrow()
    // Bài đã có 3 ảnh trước khi đặt hạn mức: không tính. Còn 5.
    await regenerateImage(db, admin, jobId, cover.id, newPrompt)
    expect(await charge(1)).toMatchObject({ quota_mode: 'images', status: 'reserved' })
    expect(await drawNext()).toBe('ready')
    expect(await charge(1)).toMatchObject({ status: 'used' })
    fake.image = () => ({ status: 400, error: 'content policy' })
    await regenerateImage(db, admin, jobId, cover.id, newPrompt)
    expect(await drawNext()).toBe('failed')
    expect(await charge(2)).toMatchObject({ status: 'released' })
    await db.updateTable('subscriptions').set({ image_limit: 1 }).where('customer_id', '=', customerId).execute()
    await expect(regenerateImage(db, admin, jobId, cover.id, newPrompt)).rejects.toMatchObject({ code: 'quota_exhausted' })
  })

  it('tạo lại ảnh theo lựa chọn Credit mua thêm của bài', async () => {
    await setCreditPrice(db, 'company', textModel, '50')
    await setCreditPrice(db, 'company', imageModel, '2')
    const { jobId, customerId, images } = await readyArticle({ kind: 'credits', quantity: 1000 })
    await db.updateTable('subscriptions').set({ daily_limit: 1 }).where('customer_id', '=', customerId).execute()
    await db.insertInto('credit_topups').values({ id: randomUUID(), customer_id: customerId, request_id: randomUUID(), credits: '10' }).execute()
    const choose = (use: number) => db.updateTable('jobs').set({ use_extra_credits: use }).where('id', '=', jobId).execute()
    await choose(0)
    await expect(regenerateImage(db, admin, jobId, images[0]!.id, newPrompt)).rejects.toThrow(/đã chọn không dùng Credit mua thêm/)
    await choose(1)
    expect(await regenerateImage(db, admin, jobId, images[0]!.id, newPrompt)).toEqual({ held: '2' })
    expect(await drawNext()).toBe('ready')
  })

  it('model ảnh không còn trong gói theo số bài thì không tạo lại được', async () => {
    const { jobId, customerId, images } = await readyArticle()
    await db.updateTable('subscriptions').set({ image_models: '[]' }).where('customer_id', '=', customerId).execute()
    await expect(regenerateImage(db, admin, jobId, images[0]!.id, newPrompt)).rejects.toMatchObject({ apiCode: 'model_not_allowed' })
    expect(await image(images[0]!.id)).toMatchObject({ status: 'ready', regenerate_count: 0 })
  })

  it('worker dừng giữa chừng: giữ ảnh cũ, báo lỗi, chốt Credit chờ đối soát', async () => {
    const { jobId, images } = await readyArticle()
    const cover = images[0]!
    await regenerateImage(db, admin, jobId, cover.id, newPrompt)
    const claim = (await claimImage(writer))!
    expect(await image(cover.id)).toMatchObject({ status: 'generating', lease_token: claim.leaseToken })
    await expect(cancelImageRegeneration(db, admin, jobId, cover.id)).rejects.toMatchObject({ code: 'conflict' })
    expect(await recoverExpiredImages(writer, new Date(Date.now() + 60 * 60_000))).toBe(1)
    expect(await image(cover.id)).toMatchObject({ status: 'ready', media_id: cover.media_id, error_code: 'worker_lost', lease_token: null })
    // Lease cũ không còn ghi được.
    expect(await runImage(writer, claim)).toBe('lost')
  })
  // ---------------------------------------------------------------------------
  // Logo và khung của website
  // ---------------------------------------------------------------------------

  const scope = { mode: 'company' as const, customerId: null }
  const logoFile = () => sharp({ create: { width: 200, height: 80, channels: 4, background: '#0000ff' } }).png().toBuffer()
  /** Khung đỏ 1024 × 576, vùng trong suốt cách mép trái 100, mép trên 60, rộng 824, cao 400. */
  const frameFile = async () => {
    const hole = await sharp({ create: { width: 824, height: 400, channels: 4, background: '#000000' } }).png().toBuffer()
    return sharp({ create: { width: 1024, height: 576, channels: 4, background: '#cc0000' } })
      .composite([{ input: hole, left: 100, top: 60, blend: 'dest-out' }]).png().toBuffer()
  }
  const media = (id: string) => db.selectFrom('media_files').selectAll().where('id', '=', id).executeTakeFirstOrThrow()
  const bytes = (path: string) => readFile(join(mediaDir, path))
  /** Màu gần đúng tại một điểm (WebP nén có sai số). Ảnh giả của nhà cung cấp là nền xanh lá #4a7, lưu thành 96 × 54. */
  const color = async (file: Buffer, x: number, y: number) => {
    const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    const [r, g, b] = [0, 1, 2].map(channel => data[(y * info.width + x) * info.channels + channel]!)
    return b! > 150 && r! < 110 && g! < 110 ? 'blue' : r! > 150 && g! < 90 ? 'red' : g! > 120 && r! < 120 ? 'green' : 'other'
  }

  it('cài logo, khung: chọn kiểu nào phải có tệp kiểu đó; khách chỉ sửa website của mình', async () => {
    const { siteId } = await readyArticle(undefined, { cover: true, inline: 0 })
    const save = (input: Parameters<typeof saveSiteOverlay>[3]) => saveSiteOverlay(db, scope, siteId, input)
    expect(await getSiteOverlay(db, scope, siteId)).toEqual({ cover: 'none', inline: 'none', hasLogo: false, hasFrame: false })
    await expect(save({ cover: 'logo', inline: 'none' })).rejects.toThrow('Tải logo lên trước')
    await expect(save({ cover: 'none', inline: 'frame' })).rejects.toThrow('Tải khung lên trước')
    await expect(save({ cover: 'khac' as never, inline: 'none' })).rejects.toThrow('hợp lệ')
    await expect(save({ cover: 'logo', inline: 'none', logo: Buffer.from('x') })).rejects.toThrow('không phải ảnh hợp lệ')
    await save({ cover: 'logo', inline: 'logo', logo: await logoFile() })
    expect(await getSiteOverlay(db, scope, siteId)).toEqual({ cover: 'logo', inline: 'logo', hasLogo: true, hasFrame: false })
    await expect(save({ cover: 'both', inline: 'none' })).rejects.toThrow('Tải khung lên trước')
    // Chỉ đổi lựa chọn thì giữ tệp đang có.
    await save({ cover: 'none', inline: 'logo' })
    expect(await getSiteOverlay(db, scope, siteId)).toMatchObject({ cover: 'none', inline: 'logo', hasLogo: true })
    // Không gỡ được logo khi vẫn chọn đóng logo.
    await expect(save({ cover: 'none', inline: 'logo', logo: null })).rejects.toThrow('Tải logo lên trước')
    await save({ cover: 'frame', inline: 'none', logo: null, frame: await frameFile() })
    await expect(save({ cover: 'none', inline: 'both' })).rejects.toThrow('Tải logo lên trước')
    expect(await getSiteOverlay(db, scope, siteId)).toEqual({ cover: 'frame', inline: 'none', hasLogo: false, hasFrame: true })
    const previews = await siteOverlayPreviews(db, scope, siteId)
    expect(previews.logo).toBeNull()
    expect(await sharp(previews.frame!).metadata()).toMatchObject({ format: 'webp', width: 640, height: 360 })
    const other = { mode: 'company' as const, customerId: randomUUID() }
    await expect(getSiteOverlay(db, other, siteId)).rejects.toMatchObject({ code: 'not_found' })
    await expect(saveSiteOverlay(db, other, siteId, { cover: 'none', inline: 'none' })).rejects.toMatchObject({ code: 'not_found' })
    await expect(siteOverlayPreviews(db, other, siteId)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('xem trước giữ tệp chưa áp dụng, vùng trong suốt và giới hạn theo khách hàng', async () => {
    const { siteId } = await readyArticle(undefined, { cover: true, inline: 0 })
    const read = () => siteOverlayEditor(db, scope, siteId)
    expect(await read()).toEqual({ cover: 'none', inline: 'none', logoLayout: null, logo: null, frame: null })
    await saveSiteOverlay(db, scope, siteId, { cover: 'logo', inline: 'none', logo: await logoFile(), frame: await frameFile() })
    const editor = await read()
    expect(editor).toMatchObject({
      cover: 'logo', inline: 'none', logo: { box: { left: 26, top: 26, width: 200, height: 80 } },
      frame: { box: { left: 100, top: 60, width: 824, height: 400 } },
    })
    expect(await sharp(editor.frame!.data).metadata()).toMatchObject({ format: 'webp', width: 640, height: 360, hasAlpha: true })
    await expect(siteOverlayEditor(db, { mode: 'company', customerId: randomUUID() }, siteId)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('lưu vị trí logo theo website, áp dụng cho ảnh mới và đóng lại từ bản gốc', async () => {
    const logoLayout = { left: 832, top: 480, size: 128 }
    const modes = { cover: 'logo', inline: 'none' } as const
    const { jobId, siteId, images } = await readyArticle(undefined, { cover: true, inline: 0 }, async id => {
      await saveSiteOverlay(db, scope, id, { ...modes, logo: await logoFile(), logoLayout })
    })
    const output = async () => bytes((await media((await image(images[0]!.id)).media_id!)).file_path)
    const stamped = await output()
    // Ảnh thật 96 × 54, logo rộng 12 px tại x=78, y=45.
    expect([await color(stamped, 8, 5), await color(stamped, 84, 47)]).toEqual(['green', 'blue'])
    await saveSiteOverlay(db, scope, siteId, modes)
    expect(await siteOverlayEditor(db, scope, siteId)).toMatchObject({
      logoLayout, logo: { box: { left: 832, top: 480, width: 128, height: 51 } },
    })
    await expect(saveSiteOverlay(db, scope, siteId, { ...modes, logoLayout: { ...logoLayout, size: -10 } }))
      .rejects.toMatchObject({ code: 'invalid_input' })
    expect((await getSiteOverlay(db, scope, siteId)).logoLayout).toEqual(logoLayout)
    await saveSiteOverlay(db, scope, siteId, { ...modes, logoLayout: { left: 384, top: 256, size: 96 } })
    expect(await restampImages(db, mediaDir, admin, jobId)).toBe(1)
    const moved = await output()
    expect([await color(moved, 40, 26), await color(moved, 84, 47)]).toEqual(['blue', 'green'])
    await saveSiteOverlay(db, scope, siteId, { ...modes, logoLayout: null })
    expect((await siteOverlayEditor(db, scope, siteId)).logo?.box).toEqual({ left: 26, top: 26, width: 200, height: 80 })
    await saveSiteOverlay(db, scope, siteId, { ...modes, logoLayout })
    await saveSiteOverlay(db, scope, siteId, { cover: 'none', inline: 'none', logo: null })
    expect((await getSiteOverlay(db, scope, siteId)).logoLayout).toBeUndefined()
  })

  it('lưu độ mờ theo website, ẩn ở 0% và đóng lại được từ bản gốc', async () => {
    const logoLayout = { left: 384, top: 256, size: 200, opacity: 0 }
    const modes = { cover: 'logo', inline: 'logo' } as const
    const { jobId, siteId, images } = await readyArticle(undefined, { cover: true, inline: 0 }, async id => {
      await saveSiteOverlay(db, scope, id, { ...modes, logo: await logoFile(), logoLayout })
    })
    const output = async () => media((await image(images[0]!.id)).media_id!)
    const original = await output()
    expect(original.original_path).toBeNull()
    expect(await color(await bytes(original.file_path), 44, 28)).toBe('green')
    expect(await siteOverlayEditor(db, scope, siteId)).toMatchObject({ ...modes, logoLayout })
    const change = (opacity: number) => saveSiteOverlay(db, scope, siteId, { ...modes, logoLayout: { ...logoLayout, opacity } })
    await change(50)
    for (const invalid of [-1, 50.5, 101]) await expect(change(invalid)).rejects.toMatchObject({ code: 'invalid_input' })
    expect((await getSiteOverlay(db, scope, siteId)).logoLayout).toEqual({ ...logoLayout, opacity: 50 })
    expect(await restampImages(db, mediaDir, admin, jobId)).toBe(1)
    const faded = await bytes((await output()).file_path)
    const rgb = await sharp(faded).extract({ left: 44, top: 28, width: 1, height: 1 }).removeAlpha().raw().toBuffer()
    // Logo xanh dương trên nền #4a7, mỗi lớp đóng góp một nửa màu.
    expect(Math.abs(rgb[1]! - 85)).toBeLessThan(12)
    expect(Math.abs(rgb[2]! - 187)).toBeLessThan(12)
  })

  it('lưu góc xoay theo website, áp dụng khi tạo ảnh và khi đóng lại', async () => {
    const modes = { cover: 'both', inline: 'logo' } as const
    const logoLayout = { left: 384, top: 160, size: 200, opacity: 100, rotation: 90 }
    const { siteId, images, jobId } = await readyArticle(undefined, { cover: true, inline: 1 }, async id => {
      await saveSiteOverlay(db, scope, id, { ...modes, logoLayout, logo: await logoFile(), frame: await frameFile() })
    })
    const output = async () => Promise.all(images.map(async item => {
      const photo = await bytes((await media((await image(item.id)).media_id!)).file_path)
      return [await color(photo, 40, 30), await color(photo, 51, 19)]
    }))
    const turn = (rotation: number) => saveSiteOverlay(db, scope, siteId, { ...modes, logoLayout: { ...logoLayout, rotation } })
    for (const invalid of [-181, 4.5, 181, NaN]) await expect(turn(invalid)).rejects.toMatchObject({ code: 'invalid_input' })
    expect(await siteOverlayEditor(db, scope, siteId)).toMatchObject({
      logoLayout, logo: { box: { left: 384, top: 160, width: 80, height: 200 } },
    })
    expect(await output()).toEqual([['blue', 'green'], ['blue', 'green']])
    await turn(-180)
    expect((await getSiteOverlay(db, scope, siteId)).logoLayout?.rotation).toBe(-180)
    expect(await restampImages(db, mediaDir, admin, jobId)).toBe(2)
    expect(await output()).toEqual([['green', 'blue'], ['green', 'blue']])
  })

  it('dùng cả hai lớp cho từng loại ảnh, đóng lại từ bản gốc và giữ khung ở độ mờ 0%', async () => {
    const logoLayout = { left: 384, top: 480, size: 200, opacity: 100 }
    const { siteId, images, jobId } = await readyArticle(undefined, { cover: true, inline: 1 }, async id => {
      await saveSiteOverlay(db, scope, id, { cover: 'both', inline: 'none', logoLayout, logo: await logoFile(), frame: await frameFile() })
    })
    const read = async (slot: number) => media((await image(images.find(item => item.slot === slot)!.id)).media_id!)
    const colors = async (slot: number) => {
      const file = await bytes((await read(slot)).file_path)
      return [await color(file, 3, 3), await color(file, 48, 27), await color(file, 44, 48)]
    }
    expect(await siteOverlayEditor(db, scope, siteId)).toMatchObject({ cover: 'both', inline: 'none', logoLayout })
    expect(await colors(0)).toEqual(['red', 'green', 'blue'])
    expect(await colors(1)).toEqual(['green', 'green', 'green'])
    const original = (await read(0)).original_path!
    expect(await color(await bytes(original), 44, 48)).toBe('green')
    await saveSiteOverlay(db, scope, siteId, { cover: 'frame', inline: 'both' })
    expect(await restampImages(db, mediaDir, admin, jobId)).toBe(2)
    expect(await colors(0)).toEqual(['red', 'green', 'red'])
    expect(await colors(1)).toEqual(['red', 'green', 'blue'])
    await saveSiteOverlay(db, scope, siteId, { cover: 'both', inline: 'both', logoLayout: { ...logoLayout, opacity: 0 } })
    expect(await restampImages(db, mediaDir, admin, jobId)).toBe(2)
    expect(await colors(0)).toEqual(['red', 'green', 'red'])
    expect(await colors(1)).toEqual(['red', 'green', 'red'])
    expect((await read(0)).original_path).toBe(original)
  })

  it('worker lồng khung cho ảnh đại diện, đóng logo cho ảnh trong bài và giữ bản gốc không công khai', async () => {
    const { images } = await readyArticle(undefined, undefined, async siteId => {
      await saveSiteOverlay(db, scope, siteId, { cover: 'frame', inline: 'logo', logo: await logoFile(), frame: await frameFile() })
    })
    expect(images).toHaveLength(3)
    for (const item of images) {
      const row = await media(item.media_id!)
      expect(row).toMatchObject({ width: 96, height: 54, original_path: row.file_path.replace(/\.webp$/, '.orig.webp') })
      const [stamped, original] = [await bytes(row.file_path), await bytes(row.original_path!)]
      expect(row.byte_size).toBe(stamped.length)
      expect(await sharp(stamped).metadata()).toMatchObject({ format: 'webp', width: 96, height: 54 })
      expect([await color(original, 3, 3), await color(original, 48, 27)]).toEqual(['green', 'green'])
      // Khung: viền đỏ quanh ảnh, ảnh nằm trong vùng trống. Logo: xanh dương ở góc trên trái, phần còn lại là ảnh.
      expect([await color(stamped, 3, 3), await color(stamped, 8, 5), await color(stamped, 48, 27), await color(stamped, 48, 50)])
        .toEqual(item.slot === 0 ? ['red', 'red', 'green', 'red'] : ['blue', 'blue', 'green', 'green'])
      const name = row.original_path!.split('/').at(-1)!
      expect((await serveImage(db, mediaDir, name, new Request(publicUrl + '/media/' + name))).status).toBe(404)
    }
    // Tạo lại ảnh cũng đóng theo cài đặt của website.
    await regenerateImage(db, admin, images[1]!.job_id, images[1]!.id, newPrompt)
    expect(await drawNext()).toBe('ready')
    const again = await media((await image(images[1]!.id)).media_id!)
    expect(again.original_path).not.toBeNull()
    expect(await color(await bytes(again.file_path), 8, 5)).toBe('blue')
  })

  it('đóng lại cho ảnh đã có: tệp và URL mới từ bản gốc, không đóng chồng; tắt đóng thì về bản gốc', async () => {
    const { jobId, siteId, images } = await readyArticle()
    const stamp = () => restampImages(db, mediaDir, admin, jobId)
    const current = async (index: number) => media((await image(images[index]!.id)).media_id!)
    const first = await media(images[0]!.media_id!)
    // Website chưa cài gì và ảnh đang là bản gốc: không có gì để làm.
    expect(await stamp()).toBe(0)

    await saveSiteOverlay(db, scope, siteId, { cover: 'logo', inline: 'none', logo: await logoFile() })
    expect(await stamp()).toBe(1)
    const withLogo = await current(0)
    expect(withLogo.id).not.toBe(first.id)
    // Bản gốc là tệp cũ chưa đóng, dùng chung chứ không chép thêm.
    expect(withLogo.original_path).toBe(first.file_path)
    expect(await color(await bytes(withLogo.file_path), 8, 5)).toBe('blue')
    expect((await current(1)).id).toBe(images[1]!.media_id)
    const composed = (await composeArticle(db, jobId, publicUrl))!
    expect(composed.article.Image?.Url).toContain(withLogo.id.slice(-12))
    // Địa chỉ cũ vẫn phát cho website đã nhận bài.
    const old = first.file_path.split('/').at(-1)!
    const served = await serveImage(db, mediaDir, old, new Request(publicUrl + '/media/' + old))
    expect(served.status).toBe(200)
    // Đọc hết nội dung để tệp được đóng. Từ Node 26, FileHandle bị bỏ lại cho bộ dọn rác là lỗi làm hỏng cả lượt test.
    expect((await served.arrayBuffer()).byteLength).toBe(first.byte_size)

    await saveSiteOverlay(db, scope, siteId, { cover: 'frame', inline: 'frame', frame: await frameFile() })
    expect(await stamp()).toBe(3)
    const framed = await current(0)
    expect(framed.original_path).toBe(first.file_path)
    const file = await bytes(framed.file_path)
    // Khung đóng lên bản gốc: không còn logo của lần trước.
    expect([await color(file, 3, 3), await color(file, 14, 9), await color(file, 48, 27)]).toEqual(['red', 'green', 'green'])

    await saveSiteOverlay(db, scope, siteId, { cover: 'none', inline: 'none' })
    expect(await stamp()).toBe(3)
    const clean = await current(0)
    expect(clean.original_path).toBeNull()
    expect((await bytes(clean.file_path)).equals(await bytes(first.file_path))).toBe(true)
    expect(await stamp()).toBe(0)

    // Bài đang chờ giao thì không đổi ảnh.
    await saveSiteOverlay(db, scope, siteId, { cover: 'logo', inline: 'logo' })
    await db.insertInto('deliveries').values({ id: randomUUID(), job_id: jobId, event: 'article.ready', status: 'pending', next_attempt_at: new Date() }).execute()
    await expect(stamp()).rejects.toMatchObject({ code: 'conflict' })
    expect((await current(0)).id).toBe(clean.id)
  })
})
