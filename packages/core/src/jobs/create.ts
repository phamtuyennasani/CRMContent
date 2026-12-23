import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ER_DUP_ENTRY, mysqlErrno, sql, withTransaction, type Database, type DB, type Selectable, type Tx } from '@crm/db'
import { availableModels } from '../ai/providers.ts'
import { digest } from '../crypto.ts'
import { notFound, UserError } from '../errors.ts'
import type { CrmMode, Role } from '../mode.ts'
import { articleLength, inactiveMessage, modelAllowed, planActive } from '../customers/plan.ts'
import { customerAccess } from '../customers/subscriptions.ts'
import {
  creditHold, defaultImageOptions, imageCount, imageCreditHold, imageGrantOf, maxInlineImages, releaseQuota, reserveImages, reserveQuota, settleCredits,
  type CreditHold, type ImageGrant, type ImageOptions,
} from '../customers/quota.ts'
import { languageTag, type LanguageConfig, type TranslationSource } from '../writing/languages.ts'
import { keywordBrief } from '../keywords/service.ts'

/**
 * Tạo bài: "Viết ngay" hoặc "Lên lịch", tùy chọn tự gửi về website, chọn key (của hệ thống hoặc key riêng),
 * tùy chọn tạo ảnh. Giữ hạn mức trong cùng transaction với bài.
 * API /v1 và widget dùng chung hàm này với các tùy chọn trong CreateOptions.
 */

export interface Actor {
  mode: CrmMode
  role: Role
  /** Khách hàng đang đăng nhập; null với quản trị (và với website gọi API). */
  customerId: string | null
}

export interface CreateJobInput {
  siteId: string
  keyword: string
  tone?: string
  style?: string
  /** Số từ mục tiêu, 600–2.500. */
  length: number
  instructions?: string | null
  locale?: string
  /** Viết ngay, hoặc hẹn giờ. */
  scheduleAt?: Date | null
  /** Tự gửi về website khi viết xong (bài lên lịch: đúng giờ hẹn). */
  autoDeliver: boolean
  /** Key của hệ thống (chọn model) hoặc key riêng của khách (chọn key đã lưu). */
  key: { source: 'service', model?: string } | { source: 'own', connectionId?: string }
  generateImages?: boolean
  /** Ảnh sẽ tạo khi generateImages: ảnh đại diện và số ảnh trong bài. Bỏ trống: 1 ảnh đại diện, 2 ảnh trong bài. */
  images?: Partial<ImageOptions>
  /** Model ảnh của hệ thống; bỏ trống dùng model mặc định. */
  imageModel?: string
  /** Nguồn ảnh: API của công ty, hoặc key ảnh riêng mặc định của khách. Bỏ trống: theo nguồn viết bài. */
  imageSource?: 'service' | 'own'
  /** false: không lấy Credit mua thêm khi Credit của gói không đủ. Lưu theo bài, áp dụng cả khi đổi giờ và tạo lại ảnh. */
  useExtraCredits?: boolean
  /** Idempotency-Key. Gửi lại cùng mã và cùng nội dung thì trả về bài cũ. */
  clientRequestId?: string
}

export interface CreatedJob {
  jobId: string
  status: 'scheduled' | 'queued'
  /** Đã tồn tại từ lần gửi trước với cùng Idempotency-Key. */
  replayed: boolean
}

/** Bài viết lại hoặc thử lại nằm chung nhóm với bài gốc. */
export interface JobLink {
  groupId: string
  sourceJobId?: string
  retryOfJobId?: string
}

/** Tùy chọn của API /v1 và widget. CRM chỉ dùng link. */
export interface CreateOptions {
  keywordAnalysisId?: string
  link?: JobLink
  /** Kết nối AI đã mã hóa: key riêng website gửi kèm yêu cầu, hoặc key CRM cho widget dùng. */
  ownConnection?: { sealed: string, model: string }
  /** Key tạo ảnh đã mã hóa: website gửi kèm, hoặc key ảnh khách lưu trong CRM cho widget dùng. */
  ownImage?: { sealed: string, model: string }
  /** Dấu vân tay yêu cầu, để so khi gửi lại cùng Idempotency-Key. Bỏ trống: tự tính. */
  requestHash?: string
  /** Ghi PublishAt khi tự gửi bài lên lịch. Mặc định có; API /v1 không ghi (website tự quyết lịch đăng). */
  publishAt?: boolean
  widgetOrigin?: string
  excludeContentIds?: string[]
  /** Website nhiều ngôn ngữ: bản gốc, bản dịch và mã bài của website. */
  language?: {
    languages: LanguageConfig | null
    translationSource: TranslationSource | null
    translationOfJobId: string | null
    articleRef: string | null
  }
  /** Website yêu cầu từ chối nếu gói hoặc mức giữ Credit đã đổi so với lúc mở biểu mẫu. */
  expectedQuota?: { mode: 'articles' } | { mode: 'credits', creditValueVnd: number, creditHold: number }
  /** Model và chi phí đã xác nhận khi viết lại. Kiểm tra lại sau khi khóa khách hàng. */
  expectedModels?: { text?: string, image?: string }
  expectedBilling?: { creditHold: number | null, creditValueVnd: number | null, imageQuota: number, articles: boolean }
  /** Tìm trên web trước khi lập dàn ý. Chỉ chạy khi Cài đặt → Vận hành bật nghiên cứu. */
  useResearch?: boolean
  /**
   * Làm mới bài nguồn (link.sourceJobId): cập nhật bài đã đăng thay vì viết thành bài khác, giữ đường dẫn.
   * updateIdPost: mã bài trên website sẽ được ghi đè khi gửi; null thì gửi như bài mới.
   */
  refresh?: { updateIdPost: string | number | null }
  /** Chạy trong transaction trước khi ghi: khóa website, nhận chữ ký dùng một lần. */
  guard?: (tx: Tx) => Promise<void>
}

/** Khách hàng tự hẹn giờ: viết sớm 15 phút để giao đúng giờ hẹn. Quản trị và API: đến giờ mới viết. */
export const customerLeadMs = 15 * 60_000
/** Mỗi khách tối đa 100 bài đang chờ hoặc đang viết. */
export const maxPendingJobs = 100
/** Model của key riêng được ghi vào cột provider_code dưới mã này. */
export const ownProviderCode = 'own'

export function validateScheduleTime(at: Date, now = new Date()) {
  if (!Number.isFinite(at.getTime()) || at <= now) throw new UserError('invalid_input', 'Giờ hẹn phải ở tương lai.', 'invalid_schedule_time')
  if (at.getTime() > now.getTime() + 366 * 86_400_000) throw new UserError('invalid_input', 'Chỉ hẹn giờ trong vòng một năm.', 'invalid_schedule_time')
}

/** Ảnh của bài theo yêu cầu. Tạo ảnh thì phải có ít nhất 1 ảnh; có ảnh trong bài thì tối thiểu 1 ảnh. */
export function resolveImageOptions(input: Pick<CreateJobInput, 'generateImages' | 'images'>): ImageOptions | null {
  if (!input.generateImages) return null
  const cover = input.images?.cover ?? defaultImageOptions.cover
  const inline = input.images?.inline ?? defaultImageOptions.inline
  if (!Number.isInteger(inline) || inline < 0 || inline > maxInlineImages) {
    throw new UserError('invalid_input', `Số ảnh trong bài từ 1 đến ${maxInlineImages}.`, 'invalid_image_count', { max: maxInlineImages })
  }
  if (!cover && !inline) throw new UserError('invalid_input', 'Chọn ảnh đại diện hoặc ảnh trong bài, hoặc bỏ chọn "Tạo ảnh".', 'invalid_image_count')
  return { cover, inline }
}

const fields = z.object({
  keyword: z.string().trim().min(1, 'Nhập từ khóa chính.').max(500, 'Từ khóa tối đa 500 ký tự.'),
  tone: z.string().trim().max(240, 'Giọng văn tối đa 240 ký tự.').optional().transform(value => value || 'Thân thiện, chuyên nghiệp'),
  style: z.string().trim().max(500, 'Phong cách tối đa 500 ký tự.').optional().transform(value => value || 'Bài viết chuẩn SEO, dễ đọc'),
  length: z.number().int('Độ dài phải là số nguyên.').min(articleLength.min, `Độ dài từ ${articleLength.min} từ.`).max(articleLength.max, `Độ dài tối đa ${articleLength.max.toLocaleString('vi-VN')} từ.`),
  instructions: z.string().trim().max(8000, 'Yêu cầu bổ sung tối đa 8.000 ký tự.').nullish().transform(value => value || null),
  locale: z.string().optional().transform((value, ctx) => {
    if (!value) return 'vi'
    try { return languageTag(value) } catch (error) { ctx.addIssue({ code: 'custom', message: (error as Error).message }); return z.NEVER }
  }),
  clientRequestId: z.string().trim().regex(/^[\x21-\x7e]{1,160}$/, 'Idempotency-Key dài tối đa 160 ký tự.').optional(),
})

interface Resolved {
  keyMode: 'own' | 'service'
  quotaMode: 'articles' | 'credits' | 'unlimited' | null
  providerCode: string
  modelCode: string
  connection: string | null
  image: { providerCode: string, modelCode: string, connection: string | null } | null
  /** Credit giữ trước: bài viết bằng hạn mức (kèm ảnh nếu có), hoặc chỉ ảnh khi bài viết bằng key riêng. */
  credit: CreditHold | undefined
  billing: NonNullable<CreateOptions['expectedBilling']>
}

type JobSources = Pick<CreateJobInput, 'key' | 'length' | 'generateImages' | 'imageSource' | 'imageModel' | 'images'>

async function resolveKeys(db: Database | Tx, mode: CrmMode, customerId: string, input: JobSources, when: Date, options: CreateOptions,
  images: ImageOptions | null, previousQuotaMode?: Resolved['quotaMode']): Promise<Resolved> {
  const access = await customerAccess(db, mode, customerId, when)
  const plan = access.plan
  if (mode === 'company' && previousQuotaMode && previousQuotaMode !== plan.kind) {
    throw new UserError('conflict', 'Gói viết bài đã thay đổi. Hãy tạo lịch mới để dùng gói hiện tại.', 'quota_mode_changed')
  }
  const words = input.length

  // 1. Nguồn viết bài.
  let text: Pick<Resolved, 'keyMode' | 'quotaMode' | 'providerCode' | 'modelCode' | 'connection'>
  let ownText = false
  if (options.ownConnection) {
    text = { keyMode: 'own', quotaMode: null, providerCode: ownProviderCode, modelCode: options.ownConnection.model, connection: options.ownConnection.sealed }
  } else if (input.key.source === 'own') {
    if (mode !== 'company') throw new UserError('not_available', 'Key riêng chỉ có ở chế độ công ty.')
    let query = db.selectFrom('customer_ai_connections').select(['id', 'model', 'connection_encrypted'])
      .where('customer_id', '=', customerId).where('purpose', '=', 'text')
    query = input.key.connectionId ? query.where('id', '=', input.key.connectionId) : query.where('is_default', '=', 1)
    const connection = await query.executeTakeFirst()
    if (!connection) throw new UserError('not_available', 'Khách hàng chưa có API key riêng để viết bài. Thêm key ở "Gói & API key".', 'key_required')
    text = { keyMode: 'own', quotaMode: null, providerCode: ownProviderCode, modelCode: connection.model, connection: connection.connection_encrypted }
    ownText = true
  } else {
    if (plan.kind === 'own') throw new UserError('not_allowed', 'Khách chỉ dùng API key riêng. Chọn key riêng hoặc đăng ký gói.', 'service_not_allowed')
    if (plan.kind === 'none' || !planActive(plan, when)) throw new UserError('not_allowed', inactiveMessage(plan), 'package_inactive')
    if (plan.maxLength !== null && words > plan.maxLength) {
      throw new UserError('not_allowed', `Gói hiện tại cho phép tối đa ${plan.maxLength.toLocaleString('vi-VN')} từ mỗi bài.`, 'length_limit', { max_length: plan.maxLength })
    }
    const available = await availableModels(db, 'text')
    if (!available.length) throw new UserError('not_available', 'Chưa có model viết bài nào đang bật. Thêm nhà cung cấp API và chọn model trước.', 'model_unavailable')
    const wanted = input.key.model
    const model = wanted ? available.find(item => item.code === wanted) : available.find(item => item.isDefault) ?? available[0]
    if (!model) throw new UserError('not_available', 'Model này không tồn tại hoặc đang tắt.', 'model_unavailable', { model: wanted })
    if (!modelAllowed(plan, model)) throw new UserError('not_allowed', 'Gói hiện tại chưa được dùng model này.', 'model_not_allowed')
    text = { keyMode: 'service', quotaMode: plan.kind, providerCode: model.providerCode, modelCode: model.code, connection: null }
  }

  // 2. Nguồn ảnh: key ảnh website hoặc widget gửi kèm, key ảnh riêng lưu trong CRM, hoặc API của công ty.
  let image: Resolved['image'] = null
  let grant: ImageGrant = { kind: 'none' }
  const imageTotal = images ? imageCount(images) : 0
  if (input.generateImages) {
    const source = options.ownImage ? 'sealed' : input.imageSource ?? (ownText ? 'own' : 'service')
    if (source === 'sealed') {
      image = { providerCode: ownProviderCode, modelCode: options.ownImage!.model, connection: options.ownImage!.sealed }
    } else if (source === 'own') {
      if (mode !== 'company') throw new UserError('not_available', 'Key riêng chỉ có ở chế độ công ty.')
      const own = await db.selectFrom('customer_ai_connections').select(['model', 'connection_encrypted'])
        .where('customer_id', '=', customerId).where('purpose', '=', 'image').where('is_default', '=', 1).executeTakeFirst()
      if (!own) throw new UserError('not_available', 'Chưa có API key tạo ảnh riêng. Thêm key tạo ảnh hoặc bỏ chọn "Tạo ảnh".', 'images_not_available')
      image = { providerCode: ownProviderCode, modelCode: own.model, connection: own.connection_encrypted }
    } else {
      grant = imageGrantOf(mode, access, when)
      if (grant.kind === 'none') throw new UserError('not_allowed', 'Khách hàng chưa được cấp quyền tạo ảnh bằng API của công ty.', 'images_not_allowed')
      const available = await availableModels(db, 'image')
      if (!available.length) throw new UserError('not_available', 'Chưa cài model tạo ảnh.', 'images_not_available')
      // Không chỉ định model: lấy model mặc định trong các model gói được dùng.
      const allowed = available.filter(item => modelAllowed(plan, item))
      if (!allowed.length) throw new UserError('not_allowed', 'Gói hiện tại chưa có model tạo ảnh nào được dùng.', 'images_not_allowed')
      const picked = input.imageModel ? available.find(item => item.code === input.imageModel) : allowed.find(item => item.isDefault) ?? allowed[0]
      if (!picked) throw new UserError('not_available', 'Model ảnh này không tồn tại hoặc đang tắt.', 'model_unavailable', { model: input.imageModel })
      if (!allowed.includes(picked)) throw new UserError('not_allowed', 'Gói hiện tại chưa được dùng model ảnh này.', 'model_not_allowed')
      image = { providerCode: picked.providerCode, modelCode: picked.code, connection: null }
    }
  }
  const expectedModels = options.expectedModels
  if ((expectedModels?.text && expectedModels.text !== text.modelCode) || (expectedModels?.image && expectedModels.image !== image?.modelCode)) {
    throw new UserError('conflict', 'Model viết bài hoặc tạo ảnh đã thay đổi. Hãy kiểm tra lại trước khi xác nhận.', 'model_changed')
  }
  const serviceImage = image && !image.connection ? image : null

  // 3. Hạn mức: Credit của bài (kèm ảnh của công ty), Credit chỉ cho ảnh, hoặc số ảnh tháng này.
  let credit: CreditHold | undefined
  if (text.keyMode === 'service' && plan.kind === 'credits') {
    credit = await creditHold(db, { maxLength: plan.maxLength, words, textModel: text.modelCode,
      imageModel: serviceImage?.modelCode ?? null, ...(images ? { images: imageTotal } : {}) })
  } else if (serviceImage && grant.kind === 'credits') {
    credit = await imageCreditHold(db, { imageModel: serviceImage.modelCode, images: imageTotal })
  }
  const expected = options.expectedQuota
  if (expected && text.keyMode === 'service' && (expected.mode !== plan.kind
    || (expected.mode === 'credits' && plan.kind === 'credits' && (expected.creditValueVnd !== plan.creditValueVnd || expected.creditHold !== Number(credit?.amount))))) {
    throw new UserError('conflict', 'Gói viết bài hoặc mức tạm giữ đã thay đổi. Mở lại biểu mẫu để xác nhận.', 'quota_changed')
  }
  const billing = {
    creditHold: credit ? Number(credit.amount) : null,
    creditValueVnd: credit && plan.kind === 'credits' ? plan.creditValueVnd : null,
    imageQuota: serviceImage && grant.kind === 'quota' && grant.limit !== null ? imageTotal : 0,
    articles: text.quotaMode === 'articles',
  }
  const confirmed = options.expectedBilling
  if (confirmed && (confirmed.creditHold !== billing.creditHold || confirmed.creditValueVnd !== billing.creditValueVnd
    || confirmed.imageQuota !== billing.imageQuota || confirmed.articles !== billing.articles)) {
    throw new UserError('conflict', 'Gói hoặc mức tạm giữ đã thay đổi. Hãy kiểm tra lại trước khi xác nhận.', 'quota_changed')
  }
  return { ...text, image, credit, billing }
}

/** Chỉ báo giá. Khi ghi bài, tính lại từ gói đã khóa và so sánh với mức đã xác nhận. */
export async function quoteJob(db: Database, actor: Actor, customerId: string, input: CreateJobInput, at: Date, options: CreateOptions) {
  if (actor.customerId && customerId !== actor.customerId) throw notFound('khách hàng')
  return (await resolveKeys(db, actor.mode, customerId, input, at, options, resolveImageOptions(input))).billing
}

async function reserveJob(tx: Tx, mode: CrmMode, customerId: string, jobId: string, when: Date, resolved: Resolved, useExtra: boolean) {
  // Bài viết bằng key riêng nhưng ảnh dùng Credit của công ty vẫn cần giữ trước tiền ảnh.
  if (resolved.billing.articles || resolved.credit) {
    await reserveQuota(tx, { customerId, jobId, when, keyMode: 'service', credit: resolved.credit, useExtra })
  }
  if (resolved.billing.imageQuota) {
    await reserveImages(tx, mode, { customerId, jobId, count: resolved.billing.imageQuota, when })
  }
}

/** Lịch còn chờ, đã khóa website, khách hàng và bài. Thay các khoản giữ trong cùng giao dịch đổi lịch. */
export async function repriceSchedule(tx: Tx, mode: CrmMode, job: Selectable<DB['jobs']>, when: Date, model: string, length: number, connection: string | null) {
  const ownImage = job.generate_images && job.image_provider_code === ownProviderCode
  if ((job.key_mode === 'own' && !connection) || (ownImage && !job.image_connection_encrypted)) {
    throw new UserError('not_available', 'Lịch thiếu kết nối AI riêng. Hãy tạo lịch mới.', 'own_connection_unreadable')
  }
  const input: JobSources = {
    key: job.key_mode === 'own' ? { source: 'own' } : { source: 'service', model }, length,
    generateImages: Boolean(job.generate_images), imageModel: job.image_model_code ?? undefined,
    images: { cover: Boolean(job.image_cover), inline: job.inline_images },
  }
  const resolved = await resolveKeys(tx, mode, job.customer_id, input, when, {
    ownConnection: job.key_mode === 'own' ? { sealed: connection!, model } : undefined,
    ownImage: ownImage ? { sealed: job.image_connection_encrypted!, model: job.image_model_code! } : undefined,
  }, resolveImageOptions(input), job.quota_mode)
  await tx.deleteFrom('quota_reservations').where('job_id', '=', job.id)
    .where('charge_key', 'in', ['article', 'images']).where('status', '=', 'reserved').where('pending_reason', 'is', null).execute()
  await reserveJob(tx, mode, job.customer_id, job.id, when, resolved, job.use_extra_credits === 1)
  return { model_code: resolved.modelCode, provider_code: resolved.providerCode, quota_mode: resolved.quotaMode }
}

async function emit(tx: Tx, customerId: string, jobId: string) {
  await tx.insertInto('realtime_events').values({ customer_id: customerId, topic: 'job', entity_id: jobId }).execute()
}

/**
 * Nhóm bài: bản viết lại, bản dịch và các yêu cầu cùng mã bài (article_ref) của website dùng chung một nhóm.
 * Ngôn ngữ gốc của nhóm cố định từ lần đầu.
 */
async function resolveGroup(tx: Tx, site: { id: string, customer_id: string }, locale: string, options: CreateOptions) {
  const language = options.language
  const sourceLocale = language?.languages?.source ?? locale
  const groups = new Set<string>()
  if (options.link) groups.add(options.link.groupId)
  if (language?.translationOfJobId) {
    const parent = await tx.selectFrom('jobs').select(['id', 'group_id', 'status', 'locale', 'is_translation'])
      .where('id', '=', language.translationOfJobId).where('site_id', '=', site.id).forShare().executeTakeFirst()
    if (!parent) throw notFound('bài gốc')
    if (parent.status !== 'ready' || parent.is_translation || parent.locale !== sourceLocale) {
      throw new UserError('conflict', 'Lần viết gốc phải hoàn tất và thuộc ngôn ngữ gốc của bài.', 'invalid_translation_parent')
    }
    groups.add(parent.group_id)
  }
  if (language?.articleRef) {
    const byRef = await tx.selectFrom('article_groups').select('id').where('site_id', '=', site.id).where('article_ref', '=', language.articleRef).executeTakeFirst()
    if (byRef) groups.add(byRef.id)
  }
  if (groups.size > 1) throw new UserError('conflict', 'Mã bài và lần viết gốc đang thuộc các nhóm bài khác nhau.', 'article_group_conflict')
  const [existing] = [...groups]
  if (existing) {
    const group = await tx.selectFrom('article_groups').select(['id', 'article_ref', 'original_locale', 'original_job_id']).where('id', '=', existing).forUpdate().executeTakeFirstOrThrow()
    if (language?.articleRef && group.article_ref && group.article_ref !== language.articleRef) {
      throw new UserError('conflict', 'Mã bài và lần viết gốc đang thuộc các nhóm bài khác nhau.', 'article_group_conflict')
    }
    if (language?.languages && group.original_locale !== sourceLocale) {
      throw new UserError('conflict', 'Ngôn ngữ gốc của nhóm bài đã được xác định. Hãy dùng lại ngôn ngữ gốc đó.', 'article_language_conflict')
    }
    if (language?.articleRef && !group.article_ref) await tx.updateTable('article_groups').set({ article_ref: language.articleRef }).where('id', '=', group.id).execute()
    return { groupId: group.id, originalLocale: group.original_locale, hasOriginal: Boolean(group.original_job_id) }
  }
  const groupId = randomUUID()
  await tx.insertInto('article_groups').values({
    id: groupId, customer_id: site.customer_id, site_id: site.id, original_locale: sourceLocale, article_ref: language?.articleRef ?? null,
  }).execute()
  return { groupId, originalLocale: sourceLocale, hasOriginal: false }
}

/** Tra yêu cầu trong đúng phạm vi website và nguồn gọi trước các điều kiện có thể thay đổi theo thời gian. */
export async function replayJob(db: Database | Tx, siteId: string, customerId: string | null, clientRequestId: string, requestHash: string,
  widgetOrigin?: string): Promise<CreatedJob | null> {
  let query = db.selectFrom('jobs').select(['id', 'request_hash', 'status', 'widget_origin'])
    .where('site_id', '=', siteId).where('client_request_id', '=', clientRequestId)
  if (customerId) query = query.where('customer_id', '=', customerId)
  const existing = await query.executeTakeFirst()
  if (!existing) return null
  if (existing.request_hash !== requestHash || existing.widget_origin !== (widgetOrigin ?? null)) {
    throw new UserError('conflict', 'Mã yêu cầu này đã được dùng với nội dung khác.', 'idempotency_conflict', { reason: 'request_reused' })
  }
  return { jobId: existing.id, status: existing.status === 'scheduled' ? 'scheduled' : 'queued', replayed: true }
}

/** Kiểm tra một yêu cầu trước khi mở giao dịch. write ghi bài và giữ hạn mức trong giao dịch được truyền vào. */
function prepareJob(actor: Actor, input: CreateJobInput, now: Date, options: CreateOptions) {
  const parsed = fields.safeParse(input)
  if (!parsed.success) throw new UserError('invalid_input', parsed.error.issues[0]?.message ?? 'Yêu cầu viết bài không hợp lệ.', 'invalid_request')
  const values = parsed.data

  const at = input.scheduleAt ?? null
  const when = at ?? now
  const images = resolveImageOptions(input)

  const clientRequestId = values.clientRequestId ?? randomUUID()
  const requestHash = options.requestHash ?? digest(JSON.stringify([values.keyword, values.tone, values.style, values.length, values.instructions, values.locale,
    at?.toJSON() ?? null, input.autoDeliver, input.key, Boolean(input.generateImages), input.imageModel ?? null, options.link ?? null,
    ...(input.imageSource ? [input.imageSource] : []),
    ...(options.keywordAnalysisId ? [options.keywordAnalysisId] : []),
    // Chỉ thêm khi khác mặc định, để mã của các yêu cầu cũ không đổi.
    ...(images && (images.cover !== defaultImageOptions.cover || images.inline !== defaultImageOptions.inline) ? [images] : []),
    ...(input.useExtraCredits === false ? ['plan-credits-only'] : []),
    ...(options.refresh ? ['refresh', options.refresh.updateIdPost] : [])]))
  if (options.refresh && !options.link?.sourceJobId) throw new UserError('invalid_input', 'Thiếu bài nguồn để làm mới.', 'invalid_request')
  const jobId = randomUUID()
  const lead = actor.role === 'customer' && options.publishAt !== false ? customerLeadMs : 0
  const availableAt = at ? new Date(Math.max(now.getTime(), at.getTime() - lead)) : now
  const status = at ? 'scheduled' as const : 'queued' as const
  const language = options.language
  const translation = Boolean(language?.translationSource)

  const replay = (db: Database | Tx) => replayJob(db, input.siteId, actor.customerId, clientRequestId, requestHash, options.widgetOrigin)
  const write = async (tx: Tx): Promise<CreatedJob> => {
    // Hai yêu cầu đồng thời cùng website phải đối chiếu mã sau khi lần ghi trước đã kết thúc.
    let siteQuery = tx.selectFrom('sites').select(['id', 'customer_id', 'webhook_url', 'webhook_secret_encrypted']).where('id', '=', input.siteId)
    if (actor.customerId) siteQuery = siteQuery.where('customer_id', '=', actor.customerId)
    const site = await siteQuery.forUpdate().executeTakeFirst()
    if (!site) throw notFound('website')
    const existing = await replayJob(tx, site.id, site.customer_id, clientRequestId, requestHash, options.widgetOrigin)
    if (existing) return existing
    if (at) validateScheduleTime(at, now)
    if (input.autoDeliver && !(site.webhook_url && site.webhook_secret_encrypted)) {
      throw new UserError('not_available', 'Website chưa sẵn sàng nhận bài: cần URL webhook và khóa webhook. Tắt "Tự gửi về website" hoặc hoàn tất bước 3 ở trang website.', 'webhook_not_configured')
    }
    await options.guard?.(tx)
    // Khóa trước khi đọc gói, quyền, giá và đếm bài để job và khoản giữ luôn khớp nhau.
    await tx.selectFrom('customers').select('id').where('id', '=', site.customer_id).forUpdate().executeTakeFirstOrThrow()
    const resolved = await resolveKeys(tx, actor.mode, site.customer_id, input, when, options, images)
    const pending = await tx.selectFrom('jobs').select(eb => eb.fn.countAll<number>().as('n'))
      .where('customer_id', '=', site.customer_id).where('status', 'in', ['scheduled', 'queued', 'writing']).executeTakeFirstOrThrow()
    if (Number(pending.n) >= maxPendingJobs) {
      throw new UserError('too_many_attempts', `Đã có ${maxPendingJobs} bài đang chờ. Đợi bớt bài rồi tạo thêm.`, 'job_queue_full', { limit: maxPendingJobs, retry_after_seconds: 60 })
    }
    if (options.link?.sourceJobId) {
      const source = await tx.selectFrom('jobs').select('id').where('id', '=', options.link.sourceJobId).where('site_id', '=', site.id)
        .where('group_id', '=', options.link.groupId).where('status', '=', 'ready').forShare().executeTakeFirst()
      if (!source) throw notFound('bài gốc')
    }
    let retryBrief
    if (options.link?.retryOfJobId) {
      const retry = await tx.selectFrom('jobs as j').leftJoin('job_inputs as i', 'i.job_id', 'j.id')
        .select('i.keyword_brief').where('j.id', '=', options.link.retryOfJobId).where('j.site_id', '=', site.id)
        .where('j.group_id', '=', options.link.groupId).where('j.status', 'in', ['failed', 'canceled']).forShare().executeTakeFirst()
      if (!retry) throw notFound('bài cần thử lại')
      retryBrief = retry.keyword_brief
    }
    const brief = options.keywordAnalysisId
      ? await keywordBrief(tx, actor, options.keywordAnalysisId, site.id, values.keyword, values.locale) : retryBrief
    const group = await resolveGroup(tx, site, values.locale, options)
    await tx.insertInto('jobs').values({
      id: jobId, customer_id: site.customer_id, site_id: site.id, group_id: group.groupId, client_request_id: clientRequestId, request_hash: requestHash,
      mode: at ? 'scheduled' : options.link?.sourceJobId ? 'rewrite' : 'preview', source_job_id: options.link?.sourceJobId ?? null,
      retry_of_job_id: options.link?.retryOfJobId ?? null, widget_origin: options.widgetOrigin ?? null,
      translation_of_job_id: language?.translationOfJobId ?? null, is_translation: translation ? 1 : 0,
      locale: values.locale, keyword: values.keyword, tone: values.tone, style: values.style,
      target_words: values.length, use_research: options.useResearch ? 1 : 0, provider_code: resolved.providerCode, model_code: resolved.modelCode,
      key_mode: resolved.keyMode, quota_mode: resolved.quotaMode, connection_encrypted: resolved.connection,
      use_extra_credits: input.useExtraCredits === false ? 0 : 1,
      generate_images: resolved.image ? 1 : 0, image_provider_code: resolved.image?.providerCode ?? null,
      image_cover: resolved.image && images?.cover ? 1 : 0, inline_images: resolved.image ? images?.inline ?? 0 : 0,
      image_model_code: resolved.image?.modelCode ?? null, image_connection_encrypted: resolved.image?.connection ?? null,
      status, auto_deliver: input.autoDeliver ? 1 : 0, available_at: availableAt, scheduled_at: at,
      publish_at: at && input.autoDeliver && options.publishAt !== false ? at : null, created_at: now,
    }).execute()
    await tx.insertInto('job_inputs').values({
      keyword_brief: brief ? JSON.stringify(brief) : null,
      job_id: jobId, instructions: values.instructions, exclude_content_ids: JSON.stringify([...new Set(options.excludeContentIds ?? [])]),
      languages: language?.languages ? JSON.stringify(language.languages) : null,
      translation_source: language?.translationSource ? JSON.stringify(language.translationSource) : null,
      refresh: options.refresh ? 1 : 0,
      update_id_post: options.refresh && options.refresh.updateIdPost !== null ? JSON.stringify(options.refresh.updateIdPost) : null,
    }).execute()
    if (!group.hasOriginal && !translation && values.locale === group.originalLocale) {
      await tx.updateTable('article_groups').set({ original_job_id: jobId }).where('id', '=', group.groupId).execute()
    }
    await reserveJob(tx, actor.mode, site.customer_id, jobId, when, resolved, input.useExtraCredits !== false)
    await emit(tx, site.customer_id, jobId)
    return { jobId, status, replayed: false }
  }
  return { write, replay }
}

export async function createJob(db: Database, actor: Actor, input: CreateJobInput, now = new Date(), options: CreateOptions = {}): Promise<CreatedJob> {
  const job = prepareJob(actor, input, now, options)
  try {
    return await withTransaction(db, job.write)
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) {
      const existing = await job.replay(db)
      if (existing) return existing
    }
    throw error
  }
}

/** Số bài tối đa trong một lần tạo nhiều bài. */
export const maxBulkJobs = 50

/**
 * Tạo nhiều bài trong một giao dịch: tạo được hết hoặc không tạo bài nào, để không có danh sách dở dang.
 * Lỗi ghi rõ bài thứ mấy. Mỗi bài cần clientRequestId riêng; gửi lại cùng danh sách thì trả về các bài đã tạo.
 */
export async function createJobs(db: Database, actor: Actor, inputs: readonly CreateJobInput[], now = new Date(), options: CreateOptions = {}): Promise<CreatedJob[]> {
  if (!inputs.length || inputs.length > maxBulkJobs) throw new UserError('invalid_input', `Mỗi lần tạo từ 1 đến ${maxBulkJobs} bài.`, 'invalid_request')
  const named = (index: number, error: unknown) => {
    if (!(error instanceof UserError)) return error
    const keyword = String(inputs[index]!.keyword ?? '').trim()
    return new UserError(error.code, `Bài ${index + 1} "${keyword.length > 60 ? keyword.slice(0, 60) + '…' : keyword}": ${error.message}`, error.apiCode, error.details)
  }
  const jobs = inputs.map((input, index) => {
    try { return prepareJob(actor, input, now, options) } catch (error) { throw named(index, error) }
  })
  const run = () => withTransaction(db, async tx => {
    const created: CreatedJob[] = []
    for (const [index, job] of jobs.entries()) {
      try { created.push(await job.write(tx)) } catch (error) { throw named(index, error) }
    }
    return created
  })
  try {
    return await run()
  } catch (error) {
    // Cùng danh sách đang được ghi ở lần gửi khác: chạy lại để trả về các bài đã tạo.
    if (mysqlErrno(error) === ER_DUP_ENTRY) return run()
    throw error
  }
}

/** Bản làm mới được chọn ghi đè bài cũ: mã bài trên website, dạng JSON để ghi vào target_id_post. */
export async function updateTarget(tx: Tx, jobId: string): Promise<string | null> {
  const inputs = await tx.selectFrom('job_inputs').select('update_id_post').where('job_id', '=', jobId).executeTakeFirst()
  return inputs?.update_id_post == null ? null : JSON.stringify(inputs.update_id_post)
}

/** Số ảnh của bài đã tạo xong và lưu được tệp. */
export async function readyImageCount(tx: Tx, jobId: string): Promise<number> {
  const row = await tx.selectFrom('article_images').select(eb => eb.fn.countAll<number>().as('n'))
    .where('job_id', '=', jobId).where('status', '=', 'ready').executeTakeFirstOrThrow()
  return Number(row.n)
}

/** Trả hạn mức của bài bị hủy trước khi viết xong. Bài đang chờ thử lại có thể đã tốn tiền AI: gói Credit trừ phần đã tiêu. */
export async function refundCanceled(tx: Tx, job: { id: string, quota_mode: string | null, attempt_count: number }) {
  // Khoản Credit (của bài, hoặc chỉ của ảnh) trừ phần AI đã chạy; hạn mức số bài và số ảnh hoàn lại.
  if (job.attempt_count > 0) await settleCredits(tx, job.id, await readyImageCount(tx, job.id))
  await releaseQuota(tx, job.id)
}

/**
 * Kết thúc bài đang viết theo yêu cầu dừng: chuyển sang Đã hủy, bỏ bản nháp và ảnh chưa xong,
 * trả hạn mức (gói Credit trừ phần AI đã chạy). Gọi trong transaction đã khóa dòng job.
 */
export async function finishCanceled(tx: Tx, job: { id: string, customer_id: string, quota_mode: string | null, attempt_count: number }, now: Date) {
  await tx.updateTable('jobs').set(eb => ({
    status: 'canceled', writing_stage: null, lease_token: null, lease_expires_at: null, completed_at: now,
    connection_encrypted: null, image_connection_encrypted: null, error_code: null, error_message: null, version: eb('version', '+', 1),
  })).where('id', '=', job.id).execute()
  await tx.deleteFrom('articles').where('job_id', '=', job.id).execute()
  await tx.deleteFrom('article_images').where('job_id', '=', job.id).where('status', '<>', 'ready').execute()
  await refundCanceled(tx, job)
  await emit(tx, job.customer_id, job.id)
}

export type CancelResult = 'canceled' | 'stopping'

/**
 * Hủy bài đang chờ hoặc đã lên lịch, hoặc dừng bài đang viết. Hoàn hạn mức đã giữ.
 * Bài đang viết: ghi yêu cầu dừng ("stopping"); worker dừng trong vài giây rồi chốt chi phí.
 * Worker đã ngừng (hết lease) thì hủy luôn, lần gọi AI dở chờ đối soát chi phí.
 */
export async function cancelJob(db: Database, actor: Actor, jobId: string, now = new Date()): Promise<CancelResult> {
  return withTransaction(db, async tx => {
    let query = tx.selectFrom('jobs').select(['id', 'customer_id', 'status', 'quota_mode', 'attempt_count', 'lease_token', 'lease_expires_at', 'cancel_requested_at'])
      .where('id', '=', jobId)
    if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
    const job = await query.forUpdate().executeTakeFirst()
    if (!job) throw notFound('bài viết')
    if (job.status === 'writing') {
      if (job.lease_expires_at && job.lease_expires_at <= now) {
        if (job.lease_token) {
          await tx.updateTable('ai_calls').set({
            status: 'abandoned', finished_at: now, error_code: 'canceled',
            cost_source: sql<'pending' | null>`IF(key_mode = 'service', 'pending', NULL)`,
          }).where('job_id', '=', jobId).where('lease_token', '=', job.lease_token).where('status', '=', 'running').execute()
        }
        await finishCanceled(tx, job, now)
        return 'canceled'
      }
      if (!job.cancel_requested_at) {
        await tx.updateTable('jobs').set({ cancel_requested_at: now }).where('id', '=', jobId).execute()
        await emit(tx, job.customer_id, jobId)
      }
      return 'stopping'
    }
    if (job.status === 'ready') throw new UserError('conflict', 'Bài vừa viết xong nên không dừng được nữa. Xóa bài nếu không cần.')
    if (job.status !== 'scheduled' && job.status !== 'queued') throw new UserError('conflict', 'Chỉ hủy được bài đang chờ, đã lên lịch hoặc đang viết.')
    await tx.updateTable('jobs').set(eb => ({
      status: 'canceled', completed_at: now, connection_encrypted: null, image_connection_encrypted: null, version: eb('version', '+', 1),
    })).where('id', '=', jobId).execute()
    await refundCanceled(tx, job)
    await emit(tx, job.customer_id, jobId)
    return 'canceled'
  })
}
