import { randomUUID } from 'node:crypto'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import type { FetchPolicy, Resolver } from '../ai/public-fetch.ts'
import { notFound, UserError } from '../errors.ts'
import { cancelJob, updateTarget, type Actor } from '../jobs/create.ts'
import { composeArticle, imageInArticle, type ArticleImage } from '../jobs/manage.ts'
import { readStoredWebp } from '../media/media.ts'
import { runtimeSettings } from '../settings/runtime.ts'
import { webhookTarget } from '../sites/sites.ts'
import { sendWebhook, WebhookError, type DeliveryEvent, type WebhookAcknowledgement, type WebhookResult } from './webhook.ts'

/**
 * Giao bài về website qua webhook. Lệnh gửi được tạo khi bài viết xong (bật "Tự gửi về website")
 * hoặc khi bấm "Gửi bài". Mọi lần gửi dùng cùng X-Event-Id; website dùng X-Job-Id để không tạo bài trùng.
 */

export interface DeliveryContext {
  db: Database
  encryptionKey: Buffer
  /** Địa chỉ CRM để tạo liên kết ảnh trong /media/. */
  publicUrl: string
  mediaDir: string
  /** Theo WEBHOOK_ALLOW_PRIVATE_NETWORK. */
  sitePolicy: FetchPolicy
  resolve?: Resolver
  leaseMs?: number
  /** Thay hàm gửi, chỉ dùng trong test. */
  send?: typeof sendWebhook
}

/** article.ready và article.updated: lần đầu và 3 lần tự gửi lại. */
export const readyMaxAttempts = 4
export const defaultRetryMinutes = 5
export const defaultFailedMaxAttempts = 5
export const deliveryLeaseMs = 60_000

export type DeliveryStatus = 'pending' | 'sending' | 'delivered' | 'failed'
export interface DeliveryClaim { deliveryId: string, leaseToken: string, attemptId: string }
export type DeliveryOutcome = 'delivered' | 'pending' | 'failed' | 'lost'

export interface DeliverySettings {
  /** Khoảng chờ gửi lại bài (phút), 1–1.440. */
  retryMinutes: number
  /** Thời gian chờ website phản hồi. */
  timeoutMs: number
}

/** Đọc từ Cài đặt → Vận hành. Giá trị sai hoặc thiếu thì dùng mặc định. */
export async function deliverySettings(db: Database | Tx): Promise<DeliverySettings> {
  const settings = await runtimeSettings(db)
  return {
    retryMinutes: settings.webhookRetryMinutes,
    timeoutMs: settings.webhookTimeoutSeconds * 1000,
  }
}

/** Thời gian chờ tới lần gửi sau; null khi hết lượt. Bài lỗi không còn gửi webhook nên không gửi lại. */
export function retryDelay(event: DeliveryEvent, attempts: number, settings: DeliverySettings): number | null {
  if (event === 'article.failed') return null
  return attempts < readyMaxAttempts ? settings.retryMinutes * 60_000 : null
}

async function emit(db: Database | Tx, jobId: string, deliveryId: string) {
  const job = await db.selectFrom('jobs').select('customer_id').where('id', '=', jobId).executeTakeFirst()
  await db.insertInto('realtime_events').values({ customer_id: job?.customer_id ?? null, topic: 'delivery', entity_id: deliveryId }).execute()
}

// ---------------------------------------------------------------------------
// Worker
// ---------------------------------------------------------------------------

export async function claimDelivery(ctx: DeliveryContext, now = new Date()): Promise<DeliveryClaim | null> {
  return withTransaction(ctx.db, async tx => {
    // Chỉ gửi bài đã viết: bài lỗi không gửi webhook (lượt article.failed cũ còn chờ cũng bỏ qua).
    const row = await tx.selectFrom('deliveries').select(['id', 'job_id']).where('status', '=', 'pending').where('event', 'in', ['article.ready', 'article.updated'])
      .where('next_attempt_at', '<=', now)
      .orderBy('next_attempt_at').orderBy('id').limit(1).forUpdate().skipLocked().executeTakeFirst()
    if (!row) return null
    const leaseToken = randomUUID()
    const attemptId = randomUUID()
    await tx.updateTable('deliveries').set(eb => ({
      status: 'sending', lease_token: leaseToken, lease_expires_at: new Date(now.getTime() + (ctx.leaseMs ?? deliveryLeaseMs)),
      attempt_count: eb('attempt_count', '+', 1),
    })).where('id', '=', row.id).execute()
    await tx.insertInto('delivery_attempts').values({ id: attemptId, delivery_id: row.id, attempted_at: now }).execute()
    await emit(tx, row.job_id, row.id)
    return { deliveryId: row.id, leaseToken, attemptId }
  })
}

interface Completion {
  status: number | null
  error: { code: string, message: string, retryable: boolean, retryAfterMs?: number } | null
  acknowledgement: WebhookAcknowledgement | null
}

async function complete(ctx: DeliveryContext, claim: DeliveryClaim, result: Completion, expiredBefore?: Date): Promise<DeliveryOutcome> {
  return withTransaction(ctx.db, async tx => {
    const delivery = await tx.selectFrom('deliveries').select(['id', 'job_id', 'event', 'attempt_count', 'status', 'lease_token', 'lease_expires_at'])
      .where('id', '=', claim.deliveryId).forUpdate().executeTakeFirst()
    if (!delivery || delivery.status !== 'sending' || delivery.lease_token !== claim.leaseToken) return 'lost'
    if (expiredBefore && delivery.lease_expires_at! >= expiredBefore) return 'lost'
    const now = new Date()
    const settings = await deliverySettings(tx)
    const delay = result.error?.retryable ? retryDelay(delivery.event, delivery.attempt_count, settings) : null
    const state: DeliveryStatus = result.error === null ? 'delivered' : delay === null ? 'failed' : 'pending'
    const idPost = state === 'delivered' && result.acknowledgement ? JSON.stringify(result.acknowledgement.id_post) : null
    await tx.updateTable('deliveries').set({
      status: state, http_status: result.status, error_message: result.error?.message.slice(0, 1000) ?? null,
      next_attempt_at: delay === null ? null : new Date(now.getTime() + delay),
      delivered_at: state === 'delivered' ? now : null, id_post: idPost, acknowledged_at: idPost ? now : null,
      lease_token: null, lease_expires_at: null,
    }).where('id', '=', delivery.id).execute()
    await tx.updateTable('delivery_attempts').set({
      finished_at: now, http_status: result.status, error_message: result.error?.message.slice(0, 1000) ?? null,
      id_post: idPost, acknowledged_at: idPost ? now : null,
    }).where('id', '=', claim.attemptId).where('finished_at', 'is', null).execute()
    if (state === 'delivered' && delivery.event !== 'article.failed') {
      // Giữ mã bài trên website ở bài viết: lịch sử giao có thể bị dọn, bản làm mới và bản sửa vẫn cần mã này để ghi đè.
      if (idPost) await tx.updateTable('articles').set({ id_post: idPost, updated_at: sql<Date>`updated_at` }).where('job_id', '=', delivery.job_id).execute()
      // Website có thể đang dùng link ảnh: không tự xóa các file này nữa.
      const media = await tx.selectFrom('article_images').select('media_id').where('job_id', '=', delivery.job_id)
        .where('status', 'in', ['ready', 'queued', 'generating']).where('media_id', 'is not', null).execute()
      const ids = media.map(row => row.media_id!)
      if (ids.length) await tx.updateTable('media_files').set({ delivered_at: now }).where('id', 'in', ids).where('delivered_at', 'is', null).execute()
    }
    await emit(tx, delivery.job_id, delivery.id)
    return state
  })
}

/** Chỉ đính kèm dữ liệu ảnh vào webhook, không đưa Base64 vào HTML, widget hay API đọc bài. */
async function webhookImages(db: Database, mediaDir: string, images: readonly ArticleImage[]) {
  const files = []
  for (const image of images) {
    if (!imageInArticle(image)) continue
    const bytes = image.mediaId ? await readStoredWebp(db, mediaDir, image.mediaId).catch(() => null) : null
    if (!bytes || !image.url || !image.fileName || !image.width || !image.height) {
      const label = image.slot === 0 ? 'ảnh đại diện' : `ảnh trong bài số ${image.slot}`
      throw new WebhookError('webhook_image_unavailable', `Không đọc được ${label} để gửi. Kiểm tra tệp WebP và MEDIA_DIR của worker.`, true)
    }
    files.push({
      Slot: image.slot, Role: image.slot === 0 ? 'cover' : 'inline',
      FileName: image.fileName, Url: image.url, Alt: image.alt, Caption: image.caption,
      Width: image.width, Height: image.height, MimeType: 'image/webp', Base64: bytes.toString('base64'),
    })
  }
  return files
}

/** Nội dung gửi: mảng một bài (kèm PublishAt nếu có; kèm IdPost khi ghi đè bài đã có trên website). Bài lỗi không gửi webhook. */
export async function deliveryBody(ctx: Pick<DeliveryContext, 'db' | 'publicUrl' | 'mediaDir'>, event: DeliveryEvent, job: {
  id: string, publish_at: Date | null, error_code: string | null, error_message: string | null,
}, target: string | number | null = null): Promise<string | null> {
  if (event === 'article.failed') return null
  const composed = await composeArticle(ctx.db, job.id, ctx.publicUrl)
  if (!composed) return null
  const { FocusKeyword, ...article } = composed.article
  const images = await webhookImages(ctx.db, ctx.mediaDir, composed.images)
  return JSON.stringify([{
    ...article, ...(images.length ? { Images: images } : {}),
    ...(FocusKeyword ? { FocusKeyword } : {}), ...(job.publish_at ? { PublishAt: job.publish_at.toISOString() } : {}),
    ...(target !== null ? { IdPost: target } : {}),
  }])
}

export async function runDelivery(ctx: DeliveryContext, claim: DeliveryClaim): Promise<DeliveryOutcome> {
  const { db } = ctx
  const delivery = await db.selectFrom('deliveries').select(['id', 'job_id', 'event', 'status', 'lease_token', 'target_id_post']).where('id', '=', claim.deliveryId).executeTakeFirst()
  if (!delivery || delivery.status !== 'sending' || delivery.lease_token !== claim.leaseToken) return 'lost'
  const job = await db.selectFrom('jobs').select(['id', 'site_id', 'status', 'client_request_id', 'publish_at', 'error_code', 'error_message'])
    .where('id', '=', delivery.job_id).executeTakeFirst()
  if (!job) return 'lost'

  const fail = (code: string, message: string, retryable: boolean, status: number | null = null, retryAfterMs = 0) =>
    complete(ctx, claim, { status, error: { code, message, retryable, retryAfterMs }, acknowledgement: null })

  let site: Awaited<ReturnType<typeof webhookTarget>>
  try { site = await webhookTarget(db, ctx.encryptionKey, job.site_id) } catch {
    return fail('webhook_secret', 'Không đọc được khóa webhook của website. Tạo khóa mới ở trang website.', false)
  }
  if (!site) return fail('webhook_not_configured', 'Website chưa có URL webhook hoặc khóa webhook.', false)
  const content = delivery.event !== 'article.failed'
  // Có mã bài cần ghi đè thì website nhận sự kiện article.updated, kể cả với lượt giao đầu tiên của bản làm mới.
  const target = delivery.target_id_post as string | number | null
  if (delivery.event === 'article.updated' && target === null) return fail('update_target_missing', 'Không còn mã bài trên website để ghi đè.', false)
  const event: DeliveryEvent = target !== null ? 'article.updated' : delivery.event
  if (content && job.status !== 'ready') return fail('job_not_ready', 'Bài chưa viết xong.', false)
  const { timeoutMs } = await deliverySettings(db)
  let response: WebhookResult
  try {
    const body = await deliveryBody(ctx, delivery.event, job, target)
    if (body === null) return fail('article_missing', 'Không còn nội dung bài để gửi.', false)
    response = await (ctx.send ?? sendWebhook)({
      url: site.url, secret: site.secret, event, eventId: delivery.id, jobId: job.id,
      clientRequestId: job.client_request_id, body,
    }, { policy: ctx.sitePolicy, timeoutMs, ...(ctx.resolve ? { resolve: ctx.resolve } : {}) })
  } catch (error) {
    if (error instanceof WebhookError) return fail(error.code, error.message, error.retryable)
    return fail('webhook_error', 'Lỗi không xác định khi gửi tới website.', true)
  }
  const { status } = response
  if (status < 200 || status >= 300) {
    const transient = [408, 425, 429].includes(status) || status >= 500
    // Code nhận bài bản cũ từ chối article.updated bằng HTTP 400: gửi lại cũng không được, nên dừng ngay và nói rõ việc cần làm.
    if (event === 'article.updated' && !transient) {
      return fail('webhook_update_rejected', `Website phản hồi HTTP ${status} khi nhận bản cập nhật. Website cần code nhận bài bản mới, có xử lý article.updated.`, false, status)
    }
    return fail('webhook_http', `Website phản hồi HTTP ${status}.`, content || transient, status, response.retryAfterMs)
  }
  if (content && !response.acknowledgement) {
    return fail('webhook_acknowledgement', 'Website chưa trả xác nhận hợp lệ: cần JSON {"success": true, "id_post": ...}.', true, status)
  }
  return complete(ctx, claim, { status, error: null, acknowledgement: response.acknowledgement })
}

/** Lệnh đang gửi mà worker đã dừng (hết lease): ghi là gián đoạn, rồi gửi lại hoặc báo lỗi theo số lượt. */
export async function recoverExpiredDeliveries(ctx: DeliveryContext, now = new Date()): Promise<number> {
  const rows = await ctx.db.selectFrom('deliveries as d')
    .leftJoin('delivery_attempts as a', join => join.onRef('a.delivery_id', '=', 'd.id').on('a.finished_at', 'is', null))
    .select(['d.id', 'd.lease_token', 'a.id as attempt_id'])
    .where('d.status', '=', 'sending').where('d.lease_expires_at', '<', now).limit(50).execute()
  let recovered = 0
  for (const row of rows) {
    const outcome = await complete(ctx, { deliveryId: row.id, leaseToken: row.lease_token!, attemptId: row.attempt_id ?? '' }, {
      status: null, acknowledgement: null,
      error: { code: 'interrupted', message: 'Tiến trình giao bài bị gián đoạn trước khi lưu kết quả.', retryable: true },
    }, now)
    if (outcome !== 'lost') recovered += 1
  }
  return recovered
}

// ---------------------------------------------------------------------------
// Thao tác của người dùng
// ---------------------------------------------------------------------------

async function lockJob(tx: Tx, actor: Actor, jobId: string) {
  let query = tx.selectFrom('jobs').select(['id', 'site_id', 'customer_id', 'status', 'publish_at', 'publication_canceled_at', 'delivery_history_removed_at']).where('id', '=', jobId)
  if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
  const job = await query.forUpdate().executeTakeFirst()
  if (!job) throw notFound('bài viết')
  return job
}

/**
 * "Gửi bài": tạo lệnh gửi một lần cho bài đã viết xong, không gọi AI và không trừ hạn mức thêm.
 * Bấm lại khi đang gửi hoặc đã gửi thì không gửi lần nữa. "Gửi lại" (retry) chỉ dùng khi lần gửi đã lỗi.
 */
export async function sendArticle(db: Database, actor: Actor, jobId: string, options: { retry?: boolean } = {}, now = new Date()) {
  return withTransaction(db, async tx => {
    const job = await lockJob(tx, actor, jobId)
    if (job.status !== 'ready' || job.publication_canceled_at) throw new UserError('conflict', 'Chỉ gửi được bài đã viết xong và chưa hủy lịch đăng.')
    const existing = await tx.selectFrom('deliveries').select(['id', 'status']).where('job_id', '=', jobId).where('event', '=', 'article.ready').forUpdate().executeTakeFirst()
    if (existing) {
      if (!(options.retry && existing.status === 'failed')) return { deliveryId: existing.id, status: existing.status, changed: false }
      await tx.updateTable('deliveries').set({
        status: 'pending', attempt_count: 0, next_attempt_at: now, error_message: null, http_status: null,
        delivered_at: null, id_post: null, acknowledged_at: null, lease_token: null, lease_expires_at: null,
      }).where('id', '=', existing.id).execute()
      await emit(tx, jobId, existing.id)
      return { deliveryId: existing.id, status: 'pending' as const, changed: true }
    }
    if (options.retry || job.publish_at || job.delivery_history_removed_at) {
      throw new UserError('conflict', 'Lịch sử gửi bài đã bị xóa. Kiểm tra bài trên website trước khi gửi lại để tránh đăng trùng.')
    }
    const site = await tx.selectFrom('sites').select(['webhook_url', 'webhook_secret_encrypted']).where('id', '=', job.site_id).executeTakeFirstOrThrow()
    if (!site.webhook_url || !site.webhook_secret_encrypted) {
      throw new UserError('not_available', 'Website chưa sẵn sàng nhận bài: cần URL webhook và khóa webhook.')
    }
    // Ghi thời điểm gửi một lần: mọi lần thử đều ký cùng PublishAt này.
    await tx.updateTable('jobs').set({ publish_at: now }).where('id', '=', jobId).execute()
    const id = randomUUID()
    await tx.insertInto('deliveries').values({ id, job_id: jobId, event: 'article.ready', status: 'pending', next_attempt_at: now, target_id_post: await updateTarget(tx, jobId) }).execute()
    await emit(tx, jobId, id)
    return { deliveryId: id, status: 'pending' as const, changed: true }
  })
}

/**
 * "Gửi bản cập nhật": gửi lại bài đã có trên website sau khi sửa trong CRM, website ghi đè đúng bài đó.
 * Mỗi lần bấm là một sự kiện mới. Mỗi bài chỉ giữ lượt cập nhật gần nhất.
 */
export async function sendUpdate(db: Database, actor: Actor, jobId: string, now = new Date()) {
  return withTransaction(db, async tx => {
    const job = await lockJob(tx, actor, jobId)
    if (job.status !== 'ready') throw new UserError('conflict', 'Chỉ gửi được bài đã viết xong.')
    const article = await tx.selectFrom('articles').select('id_post').where('job_id', '=', jobId).executeTakeFirst()
    if (article?.id_post == null) throw new UserError('conflict', 'Bài chưa có trên website. Dùng Gửi bài để gửi lần đầu.')
    const rows = await tx.selectFrom('deliveries').select(['id', 'event', 'status']).where('job_id', '=', jobId).forUpdate().execute()
    if (rows.some(row => row.status === 'pending' || row.status === 'sending')) throw new UserError('conflict', 'Bài đang chờ giao hoặc đang giao. Đợi xong rồi gửi bản cập nhật.')
    const site = await tx.selectFrom('sites').select(['webhook_url', 'webhook_secret_encrypted']).where('id', '=', job.site_id).executeTakeFirstOrThrow()
    if (!site.webhook_url || !site.webhook_secret_encrypted) {
      throw new UserError('not_available', 'Website chưa sẵn sàng nhận bài: cần URL webhook và khóa webhook.')
    }
    const previous = rows.filter(row => row.event === 'article.updated').map(row => row.id)
    if (previous.length) await tx.deleteFrom('deliveries').where('id', 'in', previous).execute()
    const id = randomUUID()
    await tx.insertInto('deliveries').values({
      id, job_id: jobId, event: 'article.updated', status: 'pending', next_attempt_at: now, target_id_post: JSON.stringify(article.id_post),
    }).execute()
    await emit(tx, jobId, id)
    return { deliveryId: id }
  })
}

/**
 * Hủy lịch đăng. Bài chưa viết: hủy hẳn và hoàn hạn mức. Bài đang viết hoặc đã viết: giữ bài, chỉ không gửi về website;
 * nếu đã bắt đầu gửi thì không hủy được nữa.
 */
export async function cancelPublication(db: Database, actor: Actor, jobId: string, now = new Date()): Promise<'job_canceled' | 'publication_canceled'> {
  const peek = await db.selectFrom('jobs').select(['status', 'publish_at']).where('id', '=', jobId).executeTakeFirst()
  if (peek && (peek.status === 'scheduled' || peek.status === 'queued')) {
    await cancelJob(db, actor, jobId, now)
    return 'job_canceled'
  }
  return withTransaction(db, async (tx): Promise<'publication_canceled'> => {
    const job = await lockJob(tx, actor, jobId)
    if (job.publication_canceled_at) return 'publication_canceled'
    if (!job.publish_at || !['writing', 'ready'].includes(job.status)) throw new UserError('conflict', 'Bài này không có lịch đăng để hủy.')
    await tx.updateTable('jobs').set({ publication_canceled_at: now }).where('id', '=', jobId).execute()
    if (job.status === 'ready') {
      const pending = await tx.selectFrom('deliveries as d').select('d.id')
        .where('d.job_id', '=', jobId).where('d.event', '=', 'article.ready').where('d.status', '=', 'pending').where('d.attempt_count', '=', 0)
        .where(eb => eb.not(eb.exists(eb.selectFrom('delivery_attempts as a').select('a.id').whereRef('a.delivery_id', '=', 'd.id'))))
        .forUpdate().executeTakeFirst()
      if (!pending) throw new UserError('conflict', 'Bài đã bắt đầu gửi về website nên không hủy lịch được nữa.')
      await tx.deleteFrom('deliveries').where('id', '=', pending.id).execute()
    }
    await tx.insertInto('realtime_events').values({ customer_id: job.customer_id, topic: 'job', entity_id: jobId }).execute()
    return 'publication_canceled'
  })
}

// ---------------------------------------------------------------------------
// Danh sách và lịch sử
// ---------------------------------------------------------------------------

export interface DeliverySummary {
  id: string
  jobId: string
  keyword: string
  siteId: string
  siteName: string
  siteDomain: string
  event: DeliveryEvent
  status: DeliveryStatus
  attemptCount: number
  httpStatus: number | null
  errorMessage: string | null
  idPost: string | number | null
  /** Mã bài trên website được ghi đè; null khi lượt này tạo bài mới. */
  targetIdPost: string | number | null
  nextAttemptAt: Date | null
  deliveredAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const summaryColumns = ['d.id', 'd.job_id', 'j.keyword', 'j.site_id', 's.name as site_name', 's.domain as site_domain', 'd.event', 'd.status', 'd.attempt_count',
  'd.http_status', 'd.error_message', 'd.id_post', 'd.target_id_post', 'd.next_attempt_at', 'd.delivered_at', 'd.created_at', 'd.updated_at'] as const

function baseQuery(db: Database) {
  return db.selectFrom('deliveries as d').innerJoin('jobs as j', 'j.id', 'd.job_id').innerJoin('sites as s', 's.id', 'j.site_id').select(summaryColumns)
}
type SummaryRow = Awaited<ReturnType<ReturnType<typeof baseQuery>['executeTakeFirstOrThrow']>>
const toSummary = (row: SummaryRow): DeliverySummary => ({
  id: row.id, jobId: row.job_id, keyword: row.keyword, siteId: row.site_id, siteName: row.site_name, siteDomain: row.site_domain, event: row.event, status: row.status,
  attemptCount: row.attempt_count, httpStatus: row.http_status, errorMessage: row.error_message, idPost: row.id_post as string | number | null,
  targetIdPost: row.target_id_post as string | number | null, nextAttemptAt: row.next_attempt_at, deliveredAt: row.delivered_at, createdAt: row.created_at, updatedAt: row.updated_at,
})

export async function listDeliveries(db: Database, actor: Actor, filter: { status?: DeliveryStatus, siteId?: string, customerId?: string, cursor?: string, limit?: number } = {}) {
  const limit = Math.min(100, Math.max(1, filter.limit ?? 30))
  let query = baseQuery(db)
  const customerId = actor.customerId ?? filter.customerId
  if (customerId) query = query.where('j.customer_id', '=', customerId)
  if (filter.siteId) query = query.where('j.site_id', '=', filter.siteId)
  if (filter.status) query = query.where('d.status', '=', filter.status)
  if (filter.cursor) {
    const at = await db.selectFrom('deliveries').select(['created_at', 'id']).where('id', '=', filter.cursor).executeTakeFirst()
    if (at) query = query.where(eb => eb.or([eb('d.created_at', '<', at.created_at), eb.and([eb('d.created_at', '=', at.created_at), eb('d.id', '<', at.id)])]))
  }
  const rows = await query.orderBy('d.created_at', 'desc').orderBy('d.id', 'desc').limit(limit + 1).execute()
  const items = rows.slice(0, limit).map(toSummary)
  return { items, nextCursor: rows.length > limit ? items[items.length - 1]!.id : null }
}

export interface DeliveryAttempt {
  id: string
  attemptedAt: Date
  finishedAt: Date | null
  httpStatus: number | null
  errorMessage: string | null
  idPost: string | number | null
}

export async function getDelivery(db: Database, actor: Actor, deliveryId: string): Promise<DeliverySummary & { attempts: DeliveryAttempt[] }> {
  let query = baseQuery(db).where('d.id', '=', deliveryId)
  if (actor.customerId) query = query.where('j.customer_id', '=', actor.customerId)
  const row = await query.executeTakeFirst()
  if (!row) throw notFound('lệnh gửi')
  const attempts = await db.selectFrom('delivery_attempts').selectAll().where('delivery_id', '=', deliveryId).orderBy('attempted_at', 'desc').execute()
  return {
    ...toSummary(row),
    attempts: attempts.map(item => ({
      id: item.id, attemptedAt: item.attempted_at, finishedAt: item.finished_at, httpStatus: item.http_status,
      errorMessage: item.error_message, idPost: item.id_post as string | number | null,
    })),
  }
}
