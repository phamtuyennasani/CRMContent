import { withTransaction, type Database } from '@crm/db'
import { notFound, UserError } from '../errors.ts'
import { imageFileName, storedImageName } from '../media/image-name.ts'
import { mediaUrl } from '../media/media.ts'
import { composeInlineImages } from '../writing/compose.ts'
import type { Outline } from '../writing/prompts.ts'
import type { ImageOptions } from '../customers/quota.ts'
import { createJob, type Actor, type CreatedJob, type CreateJobInput } from './create.ts'

/** Xem, liệt kê, viết lại và xóa bài. */

export type JobStatus = 'scheduled' | 'queued' | 'writing' | 'ready' | 'failed' | 'canceled'

export interface JobSummary {
  id: string
  siteId: string
  customerId: string
  keyword: string
  status: JobStatus
  stage: string | null
  mode: 'scheduled' | 'preview' | 'rewrite'
  keyMode: 'own' | 'service'
  modelCode: string
  targetWords: number
  autoDeliver: boolean
  generateImages: boolean
  scheduledAt: Date | null
  attemptCount: number
  errorCode: string | null
  errorMessage: string | null
  createdAt: Date
  completedAt: Date | null
}

export interface ArticleImage {
  id: string
  mediaId: string | null
  fileName: string | null
  slot: number
  sectionIndex: number | null
  prompt: string
  alt: string
  caption: string | null
  status: 'pending' | 'queued' | 'generating' | 'ready' | 'failed' | 'removed'
  url: string | null
  width: number | null
  height: number | null
  errorMessage: string | null
}

/** Bài đúng như website nhận: Content đã chèn ảnh trong bài, Image là ảnh đại diện. */
export interface ComposedArticle {
  Title: string
  SeoTitle: string
  Content: string
  Slug: string
  Desc: string
  Description: string
  Keywords: string[]
  FocusKeyword: string | null
  Image?: { Url: string, Alt: string }
}

/** Nút gửi bài hiện trên trang chi tiết. configure: website chưa có webhook. */
export type SendAction = 'send' | 'retry' | 'configure' | null

export interface JobDelivery {
  id: string
  event: 'article.ready' | 'article.failed'
  status: 'pending' | 'sending' | 'delivered' | 'failed'
  attemptCount: number
  idPost: string | number | null
  errorMessage: string | null
  nextAttemptAt: Date | null
  deliveredAt: Date | null
}

export interface JobDetail extends JobSummary {
  instructions: string | null
  tone: string
  style: string
  locale: string
  article: (ComposedArticle & { seoScore: number | null, seoRepairStatus: string | null }) | null
  images: ArticleImage[]
  /** Số ảnh chưa tạo được, để hiện nhãn "Thiếu 1 ảnh". */
  missingImages: number
  publishAt: Date | null
  publicationCanceled: boolean
  deliveries: JobDelivery[]
  sendAction: SendAction
}

const summaryColumns = ['id', 'site_id', 'customer_id', 'keyword', 'status', 'writing_stage', 'mode', 'key_mode', 'model_code', 'target_words',
  'auto_deliver', 'generate_images', 'scheduled_at', 'attempt_count', 'error_code', 'error_message', 'created_at', 'completed_at'] as const

type SummaryRow = { [K in typeof summaryColumns[number]]: unknown }
function toSummary(row: SummaryRow): JobSummary {
  return {
    id: row.id as string, siteId: row.site_id as string, customerId: row.customer_id as string, keyword: row.keyword as string,
    status: row.status as JobStatus, stage: row.writing_stage as string | null, mode: row.mode as JobSummary['mode'],
    keyMode: row.key_mode as JobSummary['keyMode'], modelCode: row.model_code as string, targetWords: row.target_words as number,
    autoDeliver: Boolean(row.auto_deliver), generateImages: Boolean(row.generate_images), scheduledAt: row.scheduled_at as Date | null,
    attemptCount: row.attempt_count as number, errorCode: row.error_code as string | null, errorMessage: row.error_message as string | null,
    createdAt: row.created_at as Date, completedAt: row.completed_at as Date | null,
  }
}

async function images(db: Database, jobId: string, publicUrl: string, articleSlug = ''): Promise<ArticleImage[]> {
  const rows = await db.selectFrom('article_images as i').leftJoin('media_files as m', 'm.id', 'i.media_id')
    .select(['i.id', 'i.slot', 'i.section_index', 'i.prompt', 'i.alt', 'i.caption', 'i.status', 'i.media_id', 'i.error_message', 'm.width', 'm.height', 'm.file_path'])
    .where('i.job_id', '=', jobId).orderBy('i.slot').execute()
  return rows.map(row => {
    const stored = row.media_id && row.file_path ? storedImageName(row.media_id, row.file_path) : null
    // Giữ nguyên URL ảnh cũ, chỉ gợi ý tên mới cho bản tải xuống và webhook.
    const fileName = row.media_id && stored === row.media_id + '.webp'
      ? imageFileName(row.media_id, { slot: row.slot, articleSlug, alt: row.alt })
      : stored
    return {
      id: row.id, mediaId: row.media_id, fileName, slot: row.slot, sectionIndex: row.section_index, prompt: row.prompt, alt: row.alt,
      caption: row.slot > 0 ? row.caption?.trim() || row.alt.trim() || null : null, status: row.status,
      url: stored ? mediaUrl(publicUrl, stored) : null, width: row.width, height: row.height, errorMessage: row.error_message,
    }
  })
}

/** Ảnh có trong bài: đã tạo, hoặc đang tạo lại (ảnh cũ vẫn dùng tới khi có ảnh mới). Ảnh đã bỏ thì không. */
export const imageInArticle = (image: Pick<ArticleImage, 'status' | 'mediaId'>) =>
  !!image.mediaId && (image.status === 'ready' || image.status === 'queued' || image.status === 'generating')

/** Ảnh đại diện nằm trong Image. Ảnh trong bài được ghép theo nội dung HTML sau biên tập. */
export async function composeArticle(db: Database, jobId: string, publicUrl: string): Promise<{ article: ComposedArticle, images: ArticleImage[] } | null> {
  const row = await db.selectFrom('articles').selectAll().where('job_id', '=', jobId).executeTakeFirst()
  if (!row) return null
  const list = await images(db, jobId, publicUrl, row.slug)
  const progress = await db.selectFrom('job_progress').select('outline').where('job_id', '=', jobId).executeTakeFirst()
  const sections = (progress?.outline as { outline?: Outline } | null)?.outline?.sections ?? []
  const ready = list.filter(image => imageInArticle(image) && image.url)
  const inline = ready.filter(image => image.slot > 0)
  const composed = composeInlineImages(row.content, inline.map(image => ({
    sectionIndex: image.sectionIndex ?? 1, purpose: sections[(image.sectionIndex ?? 1) - 1]?.purpose,
    url: image.url!, alt: image.alt, caption: image.caption, width: image.width ?? 0, height: image.height ?? 0,
  })), sections.map(section => section.heading))
  // Chỉ hiển thị vị trí thực tế trên bản xuất. Chỉ mục trong DB vẫn trỏ về dàn ý gốc.
  inline.forEach((image, index) => { image.sectionIndex = composed.sections[index] ?? null })
  const cover = ready.find(image => image.slot === 0)
  return {
    images: list,
    article: {
      Title: row.title, SeoTitle: row.seo_title ?? row.title, Content: composed.html, Slug: row.slug,
      Desc: row.summary, Description: row.description, Keywords: row.keywords as string[], FocusKeyword: row.focus_keyword,
      ...(cover ? { Image: { Url: cover.url!, Alt: cover.alt } } : {}),
    },
  }
}

export async function getJob(db: Database, actor: Actor, jobId: string, publicUrl: string): Promise<JobDetail> {
  let query = db.selectFrom('jobs').select([...summaryColumns, 'tone', 'style', 'locale', 'publish_at', 'publication_canceled_at']).where('id', '=', jobId)
  if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
  const row = await query.executeTakeFirst()
  if (!row) throw notFound('bài viết')
  const inputs = await db.selectFrom('job_inputs').select('instructions').where('job_id', '=', jobId).executeTakeFirst()
  const composed = row.status === 'ready' ? await composeArticle(db, jobId, publicUrl) : null
  const list = composed?.images ?? await images(db, jobId, publicUrl)
  const seo = composed ? await db.selectFrom('articles').select(['seo_score', 'seo_repair_status']).where('job_id', '=', jobId).executeTakeFirst() : undefined
  const deliveries = await db.selectFrom('deliveries').select(['id', 'event', 'status', 'attempt_count', 'id_post', 'error_message', 'next_attempt_at', 'delivered_at'])
    .where('job_id', '=', jobId).orderBy('created_at').execute()
  const ready = deliveries.find(item => item.event === 'article.ready')
  const site = await db.selectFrom('sites').select(['webhook_url', 'webhook_secret_encrypted']).where('id', '=', row.site_id).executeTakeFirst()
  const sendable = row.status === 'ready' && !row.publication_canceled_at && (ready ? ready.status === 'failed' : !row.publish_at)
  const sendAction: SendAction = !sendable ? null : !site?.webhook_url || !site.webhook_secret_encrypted ? 'configure' : ready ? 'retry' : 'send'
  return {
    ...toSummary(row), publishAt: row.publish_at, publicationCanceled: Boolean(row.publication_canceled_at), sendAction,
    deliveries: deliveries.map(item => ({
      id: item.id, event: item.event, status: item.status, attemptCount: item.attempt_count, idPost: item.id_post as string | number | null,
      errorMessage: item.error_message, nextAttemptAt: item.next_attempt_at, deliveredAt: item.delivered_at,
    })),
    instructions: inputs?.instructions ?? null, tone: row.tone, style: row.style, locale: row.locale,
    article: composed ? { ...composed.article, seoScore: seo?.seo_score ?? null, seoRepairStatus: seo?.seo_repair_status ?? null } : null,
    images: list, missingImages: row.status === 'ready' ? list.filter(image => image.status === 'failed').length : 0,
  }
}

export interface JobFilter {
  siteId?: string
  customerId?: string
  status?: JobStatus
  /** Trang tiếp theo: id của bài cuối trang trước. */
  cursor?: string
  limit?: number
}

export async function listJobs(db: Database, actor: Actor, filter: JobFilter = {}): Promise<{ items: JobSummary[], nextCursor: string | null }> {
  const limit = Math.min(100, Math.max(1, filter.limit ?? 30))
  let query = db.selectFrom('jobs').select(summaryColumns)
  const customerId = actor.customerId ?? filter.customerId
  if (customerId) query = query.where('customer_id', '=', customerId)
  if (filter.siteId) query = query.where('site_id', '=', filter.siteId)
  if (filter.status) query = query.where('status', '=', filter.status)
  if (filter.cursor) {
    const at = await db.selectFrom('jobs').select(['created_at', 'id']).where('id', '=', filter.cursor).executeTakeFirst()
    if (at) query = query.where(eb => eb.or([eb('created_at', '<', at.created_at), eb.and([eb('created_at', '=', at.created_at), eb('id', '<', at.id)])]))
  }
  const rows = await query.orderBy('created_at', 'desc').orderBy('id', 'desc').limit(limit + 1).execute()
  const items = rows.slice(0, limit).map(toSummary)
  return { items, nextCursor: rows.length > limit ? items[items.length - 1]!.id : null }
}

export interface RewriteInput {
  autoDeliver: boolean
  key?: CreateJobInput['key']
  generateImages?: boolean
  /** Bỏ trống: giữ lựa chọn ảnh của bài gốc. */
  images?: ImageOptions
  imageModel?: string
  imageSource?: CreateJobInput['imageSource']
  instructions?: string | null
  scheduleAt?: Date | null
}

/**
 * Bài đã viết xong: viết lại với văn phong và cấu trúc mới, dùng bài cũ làm tư liệu.
 * Bài lỗi hoặc đã hủy: viết lại từ đầu với cùng yêu cầu. Bài mới nằm chung nhóm với bài gốc và giữ hạn mức riêng.
 */
export async function rewriteJob(db: Database, actor: Actor, jobId: string, input: RewriteInput, now = new Date()): Promise<CreatedJob> {
  let query = db.selectFrom('jobs').select(['id', 'site_id', 'group_id', 'status', 'keyword', 'tone', 'style', 'target_words', 'locale', 'key_mode', 'model_code', 'generate_images',
    'image_cover', 'inline_images', 'image_provider_code']).where('id', '=', jobId)
  if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
  const job = await query.executeTakeFirst()
  if (!job) throw notFound('bài viết')
  if (!['ready', 'failed', 'canceled'].includes(job.status)) throw new UserError('conflict', 'Chỉ viết lại được bài đã xong, bị lỗi hoặc đã hủy.')
  const inputs = await db.selectFrom('job_inputs').select('instructions').where('job_id', '=', jobId).executeTakeFirst()
  return createJob(db, actor, {
    siteId: job.site_id, keyword: job.keyword, tone: job.tone, style: job.style, length: job.target_words, locale: job.locale,
    instructions: input.instructions === undefined ? inputs?.instructions ?? null : input.instructions,
    scheduleAt: input.scheduleAt ?? null, autoDeliver: input.autoDeliver,
    key: input.key ?? (job.key_mode === 'own' ? { source: 'own' } : { source: 'service', model: job.model_code }),
    generateImages: input.generateImages ?? Boolean(job.generate_images), ...(input.imageModel ? { imageModel: input.imageModel } : {}),
    // Giữ nguồn ảnh của bài gốc khi ảnh tạo bằng API của công ty.
    ...(input.imageSource ? { imageSource: input.imageSource } : job.image_provider_code && job.image_provider_code !== 'own' ? { imageSource: 'service' as const } : {}),
    ...(input.images ? { images: input.images } : job.generate_images ? { images: { cover: Boolean(job.image_cover), inline: job.inline_images } } : {}),
  }, now, { link: job.status === 'ready' ? { groupId: job.group_id, sourceJobId: job.id } : { groupId: job.group_id, retryOfJobId: job.id } })
}

/** Xóa bài đã kết thúc. Lượt hoặc Credit đã trừ không được hoàn. File ảnh đã gửi đi không bị xóa. */
export async function deleteJob(db: Database, actor: Actor, jobId: string): Promise<void> {
  await withTransaction(db, async tx => {
    let query = tx.selectFrom('jobs').select(['id', 'status', 'group_id', 'customer_id']).where('id', '=', jobId)
    if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
    const job = await query.forUpdate().executeTakeFirst()
    if (!job) throw notFound('bài viết')
    if (!['ready', 'failed', 'canceled'].includes(job.status)) throw new UserError('conflict', 'Bài đang chờ hoặc đang viết. Hủy bài trước khi xóa.')
    const drawing = await tx.selectFrom('article_images').select('id').where('job_id', '=', jobId).where('status', 'in', ['queued', 'generating']).executeTakeFirst()
    if (drawing) throw new UserError('conflict', 'Bài còn ảnh đang tạo lại. Hủy tạo lại hoặc đợi tạo xong rồi xóa.')
    const translations = await tx.selectFrom('jobs').select('id').where('translation_of_job_id', '=', jobId).executeTakeFirst()
    if (translations) throw new UserError('in_use', 'Bài này còn bản dịch. Xóa các bản dịch trước.')
    await tx.deleteFrom('jobs').where('id', '=', jobId).execute()
    const left = await tx.selectFrom('jobs').select('id').where('group_id', '=', job.group_id).executeTakeFirst()
    if (!left) await tx.deleteFrom('article_groups').where('id', '=', job.group_id).execute()
    await tx.insertInto('realtime_events').values({ customer_id: job.customer_id, topic: 'job', entity_id: jobId }).execute()
  })
}
