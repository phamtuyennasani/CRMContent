import { withTransaction, type Database, type Tx } from '@crm/db'
import { imageCreditHold, imageGrantOf, reserveImages, reserveQuota } from '../customers/quota.ts'
import { modelAllowed, planActive } from '../customers/plan.ts'
import { customerAccess } from '../customers/subscriptions.ts'
import { notFound, UserError } from '../errors.ts'
import { MediaError, restampImage } from '../media/media.ts'
import { siteImageOverlays } from '../sites/overlays.ts'
import { ownProviderCode, type Actor } from './create.ts'

/**
 * Sửa từng ảnh của bài đã viết xong: tạo lại với mô tả mới, hủy tạo lại, sửa chữ thay thế, bỏ ảnh khỏi bài và đưa lại.
 * Tạo lại chỉ đưa ảnh vào hàng đợi (status queued); worker tạo ảnh mới, ảnh cũ vẫn dùng tới khi có ảnh mới.
 * Gói Credit giữ trước giá một ảnh cho mỗi lần tạo lại (charge_key "image:<id>:<lần>"), tạo được ảnh thì trừ, lỗi thì hoàn.
 */

/** Số lần tạo lại tối đa của mỗi ảnh (tính cả lần đã hủy). */
export const maxImageRegenerations = 5
export const imagePromptLimits = { min: 10, max: 2000 } as const
export const imageAltMax = 300

export const imageChargeKey = (imageId: string, count: number) => `image:${imageId}:${count}`

async function emit(tx: Tx, customerId: string, jobId: string) {
  await tx.insertInto('realtime_events').values({ customer_id: customerId, topic: 'job', entity_id: jobId }).execute()
}

/** Khóa bài. Chỉ sửa được ảnh của bài đã viết xong và không đang chờ giao hoặc đang giao. */
async function lockJob(tx: Tx, actor: Actor, jobId: string) {
  let query = tx.selectFrom('jobs').select(['id', 'customer_id', 'site_id', 'status', 'key_mode', 'generate_images', 'image_provider_code', 'image_model_code', 'use_extra_credits'])
    .where('id', '=', jobId)
  if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
  const job = await query.forUpdate().executeTakeFirst()
  if (!job) throw notFound('bài viết')
  if (job.status !== 'ready') throw new UserError('conflict', 'Chỉ sửa được ảnh của bài đã viết xong.')
  const sending = await tx.selectFrom('deliveries').select('id').where('job_id', '=', jobId).where('status', 'in', ['pending', 'sending']).executeTakeFirst()
  if (sending) throw new UserError('conflict', 'Bài đang chờ giao hoặc đang giao. Đợi giao xong rồi sửa ảnh.')
  return job
}

/** Khóa bài và ảnh. */
async function lockImage(tx: Tx, actor: Actor, jobId: string, imageId: string) {
  const job = await lockJob(tx, actor, jobId)
  const image = await tx.selectFrom('article_images').select(['id', 'status', 'media_id', 'regenerate_count'])
    .where('id', '=', imageId).where('job_id', '=', jobId).forUpdate().executeTakeFirst()
  if (!image) throw notFound('ảnh')
  return { job, image }
}

export async function updateImageAlt(db: Database, actor: Actor, jobId: string, imageId: string, alt: string): Promise<void> {
  const value = typeof alt === 'string' ? alt.replace(/\s+/g, ' ').trim() : ''
  if (!value) throw new UserError('invalid_input', 'Nhập chữ thay thế cho ảnh.')
  if (value.length > imageAltMax) throw new UserError('invalid_input', `Chữ thay thế tối đa ${imageAltMax} ký tự.`)
  await withTransaction(db, async tx => {
    const { job } = await lockImage(tx, actor, jobId, imageId)
    await tx.updateTable('article_images').set({ alt: value }).where('id', '=', imageId).execute()
    await emit(tx, job.customer_id, jobId)
  })
}

/** Bỏ ảnh khỏi bài. Giữ file ảnh để đưa lại được; lần gửi sau website nhận bài không có ảnh này. */
export async function removeImage(db: Database, actor: Actor, jobId: string, imageId: string): Promise<void> {
  await withTransaction(db, async tx => {
    const { job, image } = await lockImage(tx, actor, jobId, imageId)
    if (image.status === 'removed') return
    if (image.status === 'queued' || image.status === 'generating') throw new UserError('conflict', 'Ảnh đang tạo lại. Hủy tạo lại hoặc đợi tạo xong rồi bỏ ảnh.')
    await tx.updateTable('article_images').set({ status: 'removed' }).where('id', '=', imageId).execute()
    await emit(tx, job.customer_id, jobId)
  })
}

export async function restoreImage(db: Database, actor: Actor, jobId: string, imageId: string): Promise<void> {
  await withTransaction(db, async tx => {
    const { job, image } = await lockImage(tx, actor, jobId, imageId)
    if (image.status !== 'removed') return
    await tx.updateTable('article_images').set(image.media_id ? { status: 'ready', error_code: null, error_message: null }
      : { status: 'failed', error_code: 'image_missing', error_message: 'Ảnh chưa được tạo. Bấm tạo lại để tạo ảnh.' }).where('id', '=', imageId).execute()
    await emit(tx, job.customer_id, jobId)
  })
}

export interface RegenerateResult {
  /** Số Credit tạm giữ (gói Credit); null khi không giữ. */
  held: string | null
}

/** Đưa ảnh vào hàng đợi tạo lại với mô tả mới. Ảnh cũ vẫn nằm trong bài tới khi worker tạo xong ảnh mới. */
export async function regenerateImage(db: Database, actor: Actor, jobId: string, imageId: string, prompt: string, now = new Date()): Promise<RegenerateResult> {
  const value = typeof prompt === 'string' ? prompt.trim() : ''
  if (value.length < imagePromptLimits.min) throw new UserError('invalid_input', `Mô tả ảnh cần ít nhất ${imagePromptLimits.min} ký tự.`)
  if (value.length > imagePromptLimits.max) throw new UserError('invalid_input', `Mô tả ảnh tối đa ${imagePromptLimits.max.toLocaleString('vi-VN')} ký tự.`)
  return withTransaction(db, async tx => {
    const { job, image } = await lockImage(tx, actor, jobId, imageId)
    if (!job.generate_images || !job.image_model_code) throw new UserError('not_available', 'Bài này không tạo ảnh.')
    if (image.status === 'queued' || image.status === 'generating') throw new UserError('conflict', 'Ảnh đang được tạo lại.')
    if (image.status === 'removed') throw new UserError('conflict', 'Ảnh đã bỏ khỏi bài. Đưa ảnh lại vào bài trước khi tạo lại.')
    if (image.regenerate_count >= maxImageRegenerations) throw new UserError('not_allowed', `Mỗi ảnh tạo lại được tối đa ${maxImageRegenerations} lần.`)
    const access = await customerAccess(tx, actor.mode, job.customer_id, now, true)

    const count = image.regenerate_count + 1
    let held: string | null = null
    if (job.image_provider_code === ownProviderCode) {
      if (actor.mode === 'company' && !actor.customerId) throw new UserError('not_allowed', 'Ảnh tạo bằng key riêng của khách. Chỉ khách hàng được dùng key của mình để tạo lại ảnh.')
      // Ảnh bằng key riêng: dùng key tạo ảnh mặc định hiện tại của khách (key lúc viết bài đã được xóa khi bài xong).
      const own = await tx.selectFrom('customer_ai_connections').select(['model', 'connection_encrypted'])
        .where('customer_id', '=', job.customer_id).where('purpose', '=', 'image').where('is_default', '=', 1).executeTakeFirst()
      if (!own) throw new UserError('not_available', 'Chưa có API key tạo ảnh riêng. Thêm key tạo ảnh ở "Gói & API key".', 'images_not_available')
      await tx.updateTable('jobs').set({ image_connection_encrypted: own.connection_encrypted, image_model_code: own.model }).where('id', '=', jobId).execute()
    } else {
      const model = await tx.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
        .select(['m.enabled', 'p.enabled as provider_enabled']).where('m.code', '=', job.image_model_code).executeTakeFirst()
      if (!model?.enabled || !model.provider_enabled) throw new UserError('not_available', `Model ảnh "${job.image_model_code}" đã tắt. Bật lại model để tạo lại ảnh.`, 'model_unavailable')
      const plan = access.plan
      if (!planActive(plan, now)) throw new UserError('not_allowed', plan.kind === 'none' ? 'Khách hàng chưa đăng ký gói.' : 'Gói của khách đã hết hạn.')
      const grant = imageGrantOf(actor.mode, access, now)
      if (grant.kind === 'none') throw new UserError('not_allowed', 'Khách hàng chưa được cấp quyền tạo ảnh bằng API của công ty.', 'images_not_allowed')
      if (!modelAllowed(plan, { code: job.image_model_code, purpose: 'image' })) {
        throw new UserError('not_allowed', `Gói hiện tại chưa được dùng model ảnh "${job.image_model_code}" của bài này.`, 'model_not_allowed')
      }
      if (grant.kind === 'credits') {
        const credit = await imageCreditHold(tx, { imageModel: job.image_model_code })
        const reservation = await reserveQuota(tx, { customerId: job.customer_id, jobId, chargeKey: imageChargeKey(imageId, count), when: now, keyMode: 'service', credit, useExtra: job.use_extra_credits === 1 })
        held = reservation?.amount ?? null
      }
      // Hạn mức ảnh: mỗi lần tạo lại tính 1 ảnh, tạo không được thì hoàn.
      if (grant.kind === 'quota') await reserveImages(tx, actor.mode, { customerId: job.customer_id, jobId, count: 1, when: now, chargeKey: imageChargeKey(imageId, count) })
    }
    await tx.updateTable('article_images').set({
      prompt: value, status: 'queued', regenerate_count: count, attempt_count: 0, available_at: now, error_code: null, error_message: null,
    }).where('id', '=', imageId).execute()
    await emit(tx, job.customer_id, jobId)
    return { held }
  })
}

/** Hủy khi ảnh còn trong hàng đợi: hoàn Credit đã giữ, giữ nguyên ảnh cũ. Ảnh đang tạo thì không hủy được. */
export async function cancelImageRegeneration(db: Database, actor: Actor, jobId: string, imageId: string): Promise<void> {
  await withTransaction(db, async tx => {
    const { job, image } = await lockImage(tx, actor, jobId, imageId)
    if (image.status === 'generating') throw new UserError('conflict', 'Ảnh đang được tạo nên không hủy được nữa.')
    if (image.status !== 'queued') return
    await tx.updateTable('quota_reservations').set({ status: 'released', settled_at: new Date() })
      .where('job_id', '=', jobId).where('charge_key', '=', imageChargeKey(imageId, image.regenerate_count))
      .where('status', '=', 'reserved').where('pending_reason', 'is', null).execute()
    await tx.updateTable('article_images').set(image.media_id ? { status: 'ready', error_code: null, error_message: null }
      : { status: 'failed', error_code: 'canceled', error_message: 'Đã hủy tạo lại ảnh.' }).where('id', '=', imageId).execute()
    await clearOwnImageKey(tx, jobId)
    await emit(tx, job.customer_id, jobId)
  })
}

/** Không còn ảnh nào chờ tạo: xóa key tạo ảnh riêng đã chép sang bài. */
export async function clearOwnImageKey(tx: Tx, jobId: string): Promise<void> {
  const busy = await tx.selectFrom('article_images').select('id').where('job_id', '=', jobId).where('status', 'in', ['queued', 'generating']).executeTakeFirst()
  if (!busy) await tx.updateTable('jobs').set({ image_connection_encrypted: null }).where('id', '=', jobId).where('status', '=', 'ready').execute()
}

/** Số Credit đang giữ cho lần tạo lại hiện tại của từng ảnh. */
export async function imageHolds(db: Database, jobId: string): Promise<Record<string, string>> {
  const rows = await db.selectFrom('quota_reservations').select(['charge_key', 'amount'])
    .where('job_id', '=', jobId).where('charge_key', 'like', 'image:%').where('quota_mode', '=', 'credits').where('status', '=', 'reserved').execute()
  return Object.fromEntries(rows.map(row => [row.charge_key.split(':')[1]!, String(row.amount)]))
}

/**
 * Đóng lại logo hoặc khung hiện tại của website lên các ảnh đang dùng trong bài, lấy từ bản gốc đã lưu.
 * Không gọi AI nên không tốn tiền ảnh. Mỗi ảnh đổi sang tệp và URL mới; bài đã giao cần cập nhật ảnh trên website.
 * Trả về số ảnh đã đổi.
 */
export async function restampImages(db: Database, mediaDir: string, actor: Actor, jobId: string): Promise<number> {
  const job = await withTransaction(db, tx => lockJob(tx, actor, jobId))
  const overlays = await siteImageOverlays(db, job.site_id)
  const images = await db.selectFrom('article_images').select(['id', 'slot', 'alt', 'media_id'])
    .where('job_id', '=', jobId).where('status', '=', 'ready').where('media_id', 'is not', null).orderBy('slot').execute()
  const article = await db.selectFrom('articles').select('slug').where('job_id', '=', jobId).executeTakeFirst()
  const saved = await db.selectFrom('job_progress').select('outline').where('job_id', '=', jobId).executeTakeFirst()
  const plans = (saved?.outline as { images?: { slot: number, subject?: string }[] } | null | undefined)?.images ?? []
  // Xử lý ảnh ngoài transaction. Tệp mới chỉ có hiệu lực khi ảnh trong bài trỏ sang.
  const made: { imageId: string, from: string, to: string }[] = []
  for (const image of images) {
    try {
      const stored = await restampImage(db, mediaDir, image.media_id!, image.slot === 0 ? overlays.cover : overlays.inline, {
        slot: image.slot, articleSlug: article?.slug ?? '', alt: image.alt, subject: plans.find(plan => plan.slot === image.slot)?.subject,
      })
      if (stored) made.push({ imageId: image.id, from: image.media_id!, to: stored.id })
    } catch (error) {
      if (error instanceof MediaError) throw new UserError('not_available', `${image.slot ? `Ảnh ${image.slot}` : 'Ảnh đại diện'}: ${error.message}`)
      throw error
    }
  }
  if (!made.length) return 0
  return withTransaction(db, async tx => {
    await lockJob(tx, actor, jobId)
    let changed = 0
    for (const item of made) {
      // Ảnh vừa bị tạo lại hoặc bỏ khỏi bài trong lúc xử lý thì giữ nguyên.
      const updated = await tx.updateTable('article_images').set({ media_id: item.to })
        .where('id', '=', item.imageId).where('media_id', '=', item.from).where('status', '=', 'ready').executeTakeFirst()
      changed += Number(updated.numUpdatedRows)
    }
    await emit(tx, job.customer_id, jobId)
    return changed
  })
}
