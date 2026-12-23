import { withTransaction, type Database } from '@crm/db'
import { notFound, UserError } from '../errors.ts'
import { imageFileName, storedImageName } from '../media/image-name.ts'
import { mediaUrl } from '../media/media.ts'
import { composeInlineImages } from '../writing/compose.ts'
import type { ImagePlan, Outline } from '../writing/prompts.ts'
import { customerBalance, type ImageOptions } from '../customers/quota.ts'
import type { LanguageConfig, TranslationSource } from '../writing/languages.ts'
import { createJob, ownProviderCode, quoteJob, type Actor, type CreatedJob, type CreateJobInput, type CreateOptions } from './create.ts'
import { jobDeletionBlock } from './deletion.ts'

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
  event: 'article.ready' | 'article.failed' | 'article.updated'
  /** Mã bài trên website được ghi đè; null khi lượt này tạo bài mới. */
  targetIdPost: string | number | null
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
  deliveryHistoryRemoved: boolean
  deliveries: JobDelivery[]
  sendAction: SendAction
  /** Mã bài trên website; null khi bài chưa từng được website xác nhận. */
  publishedId: string | number | null
  /** Lần sửa tay gần nhất trong CRM. */
  editedAt: Date | null
  /** Bài đã sửa sau lần gửi gần nhất, website chưa có bản này. */
  unsentEdits: boolean
  /** Gửi được bản cập nhật ghi đè bài trên website. */
  canSendUpdate: boolean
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
  const stored = progress?.outline as { outline?: Outline, images?: ImagePlan[] } | null
  const sections = stored?.outline?.sections ?? []
  const plans = new Map((stored?.images ?? []).map(plan => [plan.slot, plan]))
  const ready = list.filter(image => imageInArticle(image) && image.url)
  const inline = ready.filter(image => image.slot > 0)
  const composed = composeInlineImages(row.content, inline.map(image => {
    const sectionIndex = image.sectionIndex ?? 1
    const plan = plans.get(image.slot)
    const purpose = sections[sectionIndex - 1]?.purpose
    return {
      sectionIndex, url: image.url!, alt: image.alt, caption: image.caption, width: image.width ?? 0, height: image.height ?? 0,
      // Mô tả soạn từ bài đã viết: chỉ mục là thứ tự H2 của bài, kèm tiêu đề phần và câu được minh họa.
      // Bài cũ soạn mô tả từ dàn ý: chỉ mục trỏ về dàn ý.
      ...(plan?.heading !== undefined ? { heading: plan.heading, ...(plan.anchor && { anchor: plan.anchor }) } : purpose ? { purpose } : {}),
    }
  }), sections.map(section => section.heading))
  // Chỉ hiển thị vị trí thực tế trên bản xuất. Chỉ mục trong DB vẫn là vị trí lúc soạn mô tả ảnh.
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
  let query = db.selectFrom('jobs').select([...summaryColumns, 'tone', 'style', 'locale', 'publish_at', 'publication_canceled_at', 'delivery_history_removed_at']).where('id', '=', jobId)
  if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
  const row = await query.executeTakeFirst()
  if (!row) throw notFound('bài viết')
  const inputs = await db.selectFrom('job_inputs').select('instructions').where('job_id', '=', jobId).executeTakeFirst()
  const composed = row.status === 'ready' ? await composeArticle(db, jobId, publicUrl) : null
  const list = composed?.images ?? await images(db, jobId, publicUrl)
  const seo = composed ? await db.selectFrom('articles').select(['seo_score', 'seo_repair_status', 'id_post', 'edited_at']).where('job_id', '=', jobId).executeTakeFirst() : undefined
  const deliveries = await db.selectFrom('deliveries').select(['id', 'event', 'status', 'attempt_count', 'id_post', 'target_id_post', 'error_message', 'next_attempt_at', 'delivered_at'])
    .where('job_id', '=', jobId).orderBy('created_at').execute()
  const ready = deliveries.find(item => item.event === 'article.ready')
  const site = await db.selectFrom('sites').select(['webhook_url', 'webhook_secret_encrypted']).where('id', '=', row.site_id).executeTakeFirst()
  const sendable = row.status === 'ready' && !row.publication_canceled_at && !row.delivery_history_removed_at && (ready ? ready.status === 'failed' : !row.publish_at)
  const sendAction: SendAction = !sendable ? null : !site?.webhook_url || !site.webhook_secret_encrypted ? 'configure' : ready ? 'retry' : 'send'
  const publishedId = (seo?.id_post ?? null) as string | number | null
  const sent = deliveries.reduce<Date | null>((last, item) => item.delivered_at && (!last || item.delivered_at > last) ? item.delivered_at : last, null)
  return {
    ...toSummary(row), publishAt: row.publish_at, publicationCanceled: Boolean(row.publication_canceled_at), sendAction,
    deliveryHistoryRemoved: Boolean(row.delivery_history_removed_at),
    publishedId, editedAt: seo?.edited_at ?? null,
    unsentEdits: publishedId !== null && Boolean(seo?.edited_at && (!sent || seo.edited_at > sent)),
    canSendUpdate: row.status === 'ready' && publishedId !== null && Boolean(site?.webhook_url && site.webhook_secret_encrypted)
      && !deliveries.some(item => item.status === 'pending' || item.status === 'sending'),
    deliveries: deliveries.map(item => ({
      id: item.id, event: item.event, status: item.status, attemptCount: item.attempt_count, idPost: item.id_post as string | number | null,
      targetIdPost: item.target_id_post as string | number | null,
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
  /** Bỏ trống: giữ lựa chọn của bài gốc. */
  useExtraCredits?: boolean
  expectedBilling?: CreateOptions['expectedBilling']
  instructions?: string | null
  scheduleAt?: Date | null
  /** Làm mới thay vì viết lại: cập nhật bài cũ, giữ đường dẫn; bài đã có trên website thì khi gửi sẽ ghi đè bài đó. */
  refresh?: boolean
}

/** Mã bài trên website của bài này. Chưa có thì lấy của lần viết gần nhất cùng nhóm, cùng ngôn ngữ đã lên website. */
export async function publishedPost(db: Database, job: { id: string, group_id: string, locale: string }): Promise<string | number | null> {
  const rows = await db.selectFrom('jobs as j').innerJoin('articles as a', 'a.job_id', 'j.id').select(['j.id', 'a.id_post'])
    .where('j.group_id', '=', job.group_id).where('j.locale', '=', job.locale).where('a.id_post', 'is not', null)
    .orderBy('j.created_at', 'desc').orderBy('j.id').execute()
  return ((rows.find(row => row.id === job.id) ?? rows[0])?.id_post ?? null) as string | number | null
}

/**
 * Bài đã viết xong: viết lại với văn phong và cấu trúc mới, dùng bài cũ làm tư liệu.
 * Bài lỗi hoặc đã hủy: viết lại từ đầu với cùng yêu cầu. Bài mới nằm chung nhóm với bài gốc và giữ hạn mức riêng.
 */
async function prepareRewrite(db: Database, actor: Actor, jobId: string, input: RewriteInput) {
  let query = db.selectFrom('jobs').select(['id', 'site_id', 'group_id', 'status', 'keyword', 'tone', 'style', 'target_words', 'locale', 'key_mode', 'model_code', 'generate_images',
    'image_cover', 'inline_images', 'image_provider_code', 'image_model_code', 'source_job_id', 'mode', 'is_translation', 'translation_of_job_id',
    'customer_id', 'use_research', 'use_extra_credits', 'auto_deliver', 'publication_canceled_at']).where('id', '=', jobId)
  if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
  const job = await query.executeTakeFirst()
  if (!job) throw notFound('bài viết')
  if (!['ready', 'failed', 'canceled'].includes(job.status)) throw new UserError('conflict', 'Chỉ viết lại được bài đã xong, bị lỗi hoặc đã hủy.')
  const retry = job.status !== 'ready'
  if (input.refresh && retry) throw new UserError('conflict', 'Chỉ làm mới được bài đã viết xong.')
  const inputs = await db.selectFrom('job_inputs').select(['instructions', 'languages', 'translation_source', 'exclude_content_ids', 'refresh', 'update_id_post'])
    .where('job_id', '=', jobId).executeTakeFirst()
  if (!inputs || (retry && ((job.mode === 'rewrite' && !job.source_job_id) || (job.is_translation && !inputs.translation_source)))) {
    throw new UserError('conflict', 'Thiếu dữ liệu nguồn để thử lại. Hãy tạo yêu cầu mới.')
  }
  const key = input.key ?? (job.key_mode === 'own' ? { source: 'own' as const } : { source: 'service' as const, model: job.model_code })
  const generateImages = input.generateImages ?? Boolean(job.generate_images)
  const imageSource = input.imageSource ?? (job.image_provider_code === ownProviderCode ? 'own' : job.image_provider_code ? 'service' : key.source)
  if ((key.source === 'own' || (generateImages && imageSource === 'own')) && (actor.role !== 'customer' || actor.customerId !== job.customer_id)) {
    throw new UserError('not_allowed', 'Chỉ khách hàng được dùng lại key riêng đã lưu. Hãy bỏ chọn ảnh dùng key riêng hoặc tạo bài mới.')
  }
  const request: CreateJobInput = {
    siteId: job.site_id, keyword: job.keyword, tone: job.tone, style: job.style, length: job.target_words, locale: job.locale,
    instructions: input.instructions === undefined ? inputs.instructions : input.instructions,
    scheduleAt: input.scheduleAt ?? null, autoDeliver: input.autoDeliver,
    key, generateImages, imageSource, imageModel: input.imageModel ?? job.image_model_code ?? undefined,
    useExtraCredits: input.useExtraCredits ?? job.use_extra_credits === 1,
    ...(input.images ? { images: input.images } : job.generate_images ? { images: { cover: Boolean(job.image_cover), inline: job.inline_images } } : {}),
  }
  const options: CreateOptions = {
    link: retry ? { groupId: job.group_id, retryOfJobId: job.id, sourceJobId: job.source_job_id ?? undefined } : { groupId: job.group_id, sourceJobId: job.id },
    expectedModels: { text: !input.key ? job.model_code : undefined, image: generateImages ? request.imageModel : undefined },
    expectedBilling: input.expectedBilling,
    // Thử lại bản làm mới bị lỗi thì vẫn là làm mới, vẫn ghi đè đúng bài đã chọn.
    ...(input.refresh ? { refresh: { updateIdPost: await publishedPost(db, job) } }
      : retry && inputs.refresh ? { refresh: { updateIdPost: inputs.update_id_post as string | number | null } } : {}),
    useResearch: Boolean(job.use_research),
    excludeContentIds: inputs.exclude_content_ids as string[] | undefined,
    language: {
      languages: inputs.languages as LanguageConfig | null, articleRef: null,
      translationSource: retry ? inputs.translation_source as TranslationSource | null : null,
      translationOfJobId: retry ? job.translation_of_job_id : null,
    },
  }
  return { job, request, options }
}

export async function quoteRewrite(db: Database, actor: Actor, jobId: string, generateImages: boolean, now = new Date(), refresh = false) {
  const { job, request, options } = await prepareRewrite(db, actor, jobId, { autoDeliver: false, generateImages, refresh })
  if (generateImages && !job.generate_images) throw new UserError('invalid_input', 'Bài gốc không có yêu cầu tạo ảnh.')
  const billing = await quoteJob(db, actor, job.customer_id, request, now, options)
  // Chỉ hỏi khi khách có Credit mua thêm và lần viết này cần tới, hoặc bài gốc đã chọn không dùng.
  let extra: { hold: number, use: boolean } | null = null
  if (actor.mode === 'company' && billing.creditHold !== null) {
    const balance = await customerBalance(db, job.customer_id, now)
    const use = job.use_extra_credits === 1
    const missing = billing.creditHold - Math.min(balance.day?.remaining ?? Infinity, balance.total?.remaining ?? 0)
    const hold = missing > 0 && missing <= balance.extra.remaining ? Math.round(missing * 100) / 100 : 0
    if (hold || (!use && balance.extra.remaining > 0)) extra = { hold, use }
  }
  const publishedId = options.refresh?.updateIdPost ?? null
  return {
    billing, extra,
    textModel: job.model_code, ownText: request.key.source === 'own',
    imageModel: generateImages ? job.image_model_code : null, ownImage: generateImages && request.imageSource === 'own',
    images: generateImages ? Number(job.image_cover) + job.inline_images : 0,
    // Viết lại bài đã xong không tự gửi, để không đăng trùng. Bản làm mới ghi đè bài cũ nên tự gửi được.
    canAutoDeliver: refresh ? publishedId !== null : job.status === 'failed' && Boolean(job.auto_deliver) && !job.publication_canceled_at,
    /** Bản làm mới sẽ ghi đè bài có mã này trên website; null thì gửi như bài mới. */
    publishedId,
  }
}

export async function rewriteJob(db: Database, actor: Actor, jobId: string, input: RewriteInput, now = new Date()): Promise<CreatedJob> {
  const { request, options } = await prepareRewrite(db, actor, jobId, input)
  return createJob(db, actor, request, now, options)
}

/** Xóa bài đã kết thúc. Lượt hoặc Credit đã trừ không được hoàn. File ảnh đã gửi đi không bị xóa. */
export async function deleteJob(db: Database, actor: Actor, jobId: string): Promise<void> {
  await withTransaction(db, async tx => {
    let query = tx.selectFrom('jobs').select(['id', 'status', 'group_id', 'customer_id']).where('id', '=', jobId)
    if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
    const job = await query.forUpdate().executeTakeFirst()
    if (!job) throw notFound('bài viết')
    if (!['ready', 'failed', 'canceled'].includes(job.status)) throw new UserError('conflict', 'Bài đang chờ hoặc đang viết. Hủy bài trước khi xóa.')
    const blocked = await jobDeletionBlock(tx, jobId)
    if (blocked === 'images') throw new UserError('conflict', 'Bài còn ảnh đang tạo lại. Hủy tạo lại hoặc đợi tạo xong rồi xóa.')
    if (blocked === 'translations') throw new UserError('in_use', 'Bài này còn bản dịch. Xóa các bản dịch trước.')
    if (blocked === 'rewrite') throw new UserError('in_use', 'Bài này đang được dùng để viết lại. Chờ viết xong hoặc hủy yêu cầu trước khi xóa.')
    if (blocked === 'delivery') throw new UserError('conflict', 'Hãy đợi giao xong hoặc hủy đăng trước khi xóa.')
    if (blocked === 'quota') throw new UserError('conflict', 'Bài còn hạn mức đang giữ hoặc chờ đối soát.')
    await tx.deleteFrom('jobs').where('id', '=', jobId).execute()
    const left = await tx.selectFrom('jobs').select('id').where('group_id', '=', job.group_id).executeTakeFirst()
    if (!left) await tx.deleteFrom('article_groups').where('id', '=', job.group_id).execute()
    await tx.insertInto('realtime_events').values({ customer_id: job.customer_id, topic: 'job', entity_id: jobId }).execute()
  })
}
