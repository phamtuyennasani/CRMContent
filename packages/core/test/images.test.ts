import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { addPrice } from '../src/ai/pricing.ts'
import { addModels, connectProvider, type AiContext } from '../src/ai/providers.ts'
import { createCustomer } from '../src/customers/customers.ts'
import type { Plan } from '../src/customers/plan.ts'
import { sendArticle } from '../src/deliveries/deliveries.ts'
import { deleteOldData } from '../src/settings/retention.ts'
import { retentionImpact } from '../src/settings/runtime.ts'
import { createJob, type Actor } from '../src/jobs/create.ts'
import {
  cancelImageRegeneration, imageChargeKey, imageHolds, maxImageRegenerations, regenerateImage, removeImage, restoreImage, updateImageAlt,
} from '../src/jobs/images.ts'
import { composeArticle, deleteJob } from '../src/jobs/manage.ts'
import { claimImage, claimJob, recoverExpiredImages, runImage, runJob, type WriterContext } from '../src/jobs/writer.ts'
import { createSite, issueWebhookSecret } from '../src/sites/sites.ts'
import { applyMode } from '../src/system.ts'
import { startFakeOpenAi, type ChatBody, type FakeOpenAi } from './fake-openai.ts'

const encryptionKey = Buffer.alloc(32, 7)
const publicUrl = 'https://crm.test'
const terms = { maxLength: null, startsAt: null, endsAt: null }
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
      { sectionIndex: 4, prompt: 'An acoustic guitar inside an open padded case next to a small humidity pack', alt: 'Đàn trong hộp', caption: 'Hộp có đệm bảo vệ đàn.' },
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

  const readyArticle = async (plan?: Plan, choice?: { cover: boolean, inline: number }) => {
    const customerId = await createCustomer(db, 'company', { name: `Khách ${Math.random()}`,
      plan: plan ?? { kind: 'articles', dailyLimit: 10, monthlyLimit: 100, models: [textModel], ...terms } })
    const sites = { db, encryptionKey, sitePolicy: { allowPrivate: true } }
    const siteId = await createSite(sites, { mode: 'company', customerId: null }, { customerId, name: 'Blog', domain: `b${Math.random()}.vn`.replace('0.', ''), webhookUrl: 'https://anphat.vn/hook' })
    await issueWebhookSecret(sites, { mode: 'company', customerId: null }, siteId)
    const { jobId } = await createJob(db, admin, { siteId, keyword: 'đàn guitar', length: 1000, autoDeliver: false, key: { source: 'service' }, generateImages: true, images: choice })
    const claim = (await claimJob(writer))!
    expect((await runJob(writer, claim)).outcome).toBe('ready')
    const images = await db.selectFrom('article_images').selectAll().where('job_id', '=', jobId).orderBy('slot').execute()
    return { jobId, customerId, images }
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
    await db.updateTable('customers').set({ image_monthly_limit: 5 }).where('id', '=', customerId).execute()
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

  it('gói Credit: giữ giá một ảnh, hủy thì hoàn, tạo xong thì trừ theo chi phí thật', async () => {
    const day = new Date(Date.now() - 86_400_000)
    await addPrice(db, 'company', { modelCode: textModel, effectiveAt: day, mode: 'split', currency: 'USD', inputPrice: '0.15', outputPrice: '0.6', usdToVnd: '26000' })
    await addPrice(db, 'company', { modelCode: imageModel, effectiveAt: day, mode: 'image', currency: 'USD', imagePrice: '0.04', usdToVnd: '26000' })
    const { jobId, images } = await readyArticle({ kind: 'credits', dailyLimit: 1000, monthlyLimit: 10000, creditValueVnd: 100, ...terms })
    const cover = images[0]!
    // 0,04 USD × 26.000 = 1.040 đồng = 10,4 Credit, giữ tròn lên 11.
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
    await db.updateTable('customers').set({ image_monthly_limit: 5 }).where('id', '=', customerId).execute()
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
    await db.updateTable('customers').set({ image_monthly_limit: 1 }).where('id', '=', customerId).execute()
    await expect(regenerateImage(db, admin, jobId, cover.id, newPrompt)).rejects.toMatchObject({ code: 'quota_exhausted' })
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
})
