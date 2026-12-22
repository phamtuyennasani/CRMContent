import { createHmac } from 'node:crypto'
import { z } from 'zod'
import type { Database, Tx } from '@crm/db'
import { seal, unseal } from '../crypto.ts'
import type { CrmMode } from '../mode.ts'
import { normalizeBaseUrl } from '../ai/openai.ts'
import { availableModels } from '../ai/providers.ts'
import { modelAllowed, type Plan } from '../customers/plan.ts'
import { customerAccess } from '../customers/subscriptions.ts'
import { creditQuote, customerBalance, customerImageGrant, maxInlineImages } from '../customers/quota.ts'
import { createJob, replayJob, type CreateOptions, type CreatedJob, type JobLink } from '../jobs/create.ts'
import { composeArticle, imageInArticle } from '../jobs/manage.ts'
import { contentIdSchema } from '../sites/catalog.ts'
import { languageConfigSchema, localeSchema, translationSourceSchema, validateWritingLanguage, type LanguageConfig } from '../writing/languages.ts'
import { ApiError, apiNotFound, iso } from './http.ts'
import type { AuthedSite } from './site-auth.ts'

/** Trường viết bài của API /v1 và widget, giữ đúng tên và giới hạn bản cũ. */

const ownModelSchema = z.string().trim().min(1).max(160).regex(/^[^\s\u0000- \u007f]+$/)
const ownApiKeySchema = z.string().trim().min(1).max(2048).regex(/^[^\r\n\u0000]+$/)
export const articleRefSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9:._/-]*$/)

export const writingFields = z.object({
  expected_quota: z.discriminatedUnion('mode', [
    z.object({ mode: z.literal('articles') }).strict(),
    z.object({ mode: z.literal('credits'), credit_value_vnd: z.number().int().positive(), credit_hold: z.number().int().positive() }).strict(),
  ]).optional(),
  model: ownModelSchema,
  keyword: z.string().trim().min(1).max(500),
  tone: z.string().trim().min(1).max(240),
  style: z.string().trim().min(1).max(500),
  length: z.number().int().min(600).max(2_500),
  instructions: z.string().trim().max(4000).optional(),
  provider: z.string().trim().min(1).max(100).optional(),
  base_url: z.string().trim().min(1).max(500).optional(),
  api_key: ownApiKeySchema.optional(),
  keyAI: ownApiKeySchema.optional(),
  key_mode: z.enum(['own', 'service']).optional(),
  use_research: z.boolean().default(true),
  exclude_content_ids: z.array(contentIdSchema).max(20).optional(),
  languages: languageConfigSchema.optional(),
  locale: localeSchema.optional(),
  translation_source: translationSourceSchema.optional(),
  article_ref: articleRefSchema.optional(),
  translation_of_job_id: z.uuid().optional(),
  generate_images: z.boolean().optional(),
  /** Có ảnh đại diện (mặc định có) và số ảnh trong bài (mặc định 2), khi generate_images. */
  image_cover: z.boolean().optional(),
  inline_images: z.number().int().min(0).max(maxInlineImages).optional(),
  image_model: z.string().trim().min(1).max(160).optional(),
  /** false: không lấy Credit mua thêm khi Credit của gói không đủ. Bỏ trống: có lấy. */
  use_extra_credits: z.boolean().optional(),
})
export type Writing = z.infer<typeof writingFields>

/** Địa chỉ tương thích OpenAI chính thức, cho website cũ gửi provider mà không gửi base_url. */
const officialBaseUrls: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  xai: 'https://api.x.ai/v1',
  anthropic: 'https://api.anthropic.com/v1',
}

export interface PublicContext {
  db: Database
  encryptionKey: Buffer
  /** Địa chỉ CRM, để tạo link ảnh. */
  publicUrl: string
  /** Cho phép widget chạy trên http://localhost khi phát triển. */
  production: boolean
  /** single: một chủ website, không có Credit hay key riêng lưu trong CRM. */
  mode: CrmMode
}

async function planFor(db: Database | Tx, customerId: string, mode: CrmMode): Promise<Plan> {
  return (await customerAccess(db, mode, customerId, new Date())).plan
}

/** "own" khi gói chỉ dùng key riêng; các gói khác dùng hạn mức của CRM (bản cũ gọi là "service"). */
export const keyModeOf = (plan: Plan) => plan.kind === 'own' ? 'own' as const : 'service' as const

/** Kết nối AI do website gửi kèm (key riêng), mã hóa cùng định dạng với key khách lưu trong CRM. */
export function sealOwnConnection(writing: Writing, encryptionKey: Buffer, previous?: string | null): string {
  if (writing.api_key && writing.keyAI && writing.api_key !== writing.keyAI) throw new ApiError(400, 'conflicting_keys', 'Chỉ gửi một API key cho chế độ key riêng.')
  let old: { baseUrl: string, apiKey: string } | undefined
  if (previous) {
    try { old = JSON.parse(unseal(previous, encryptionKey)) as { baseUrl: string, apiKey: string } }
    catch { throw new ApiError(422, 'own_connection_unreadable', 'Không đọc được kết nối AI của yêu cầu. Hãy gửi lại Base URL và API key.') }
  }
  const submitted = writing.api_key ?? writing.keyAI
  const rawBase = writing.base_url ?? (writing.provider ? officialBaseUrls[writing.provider] : undefined)
  let baseUrl: string | undefined
  if (rawBase) {
    try { baseUrl = normalizeBaseUrl(rawBase, { allowPrivate: false }) }
    catch { throw new ApiError(400, 'invalid_request', 'Base URL phải là địa chỉ HTTPS công khai, không chứa thông tin đăng nhập, query hoặc hash.') }
  }
  if (baseUrl && old && baseUrl !== old.baseUrl && !submitted) throw new ApiError(400, 'key_required_for_endpoint_change', 'Nhập lại API key khi thay đổi Base URL.')
  const apiKey = submitted ?? old?.apiKey
  if (!apiKey) throw new ApiError(400, 'key_required', 'Cần gửi api_key cho chế độ dùng key riêng.')
  const endpoint = baseUrl ?? old?.baseUrl
  if (!endpoint) throw new ApiError(400, 'base_url_required', 'Cần gửi Base URL của API OpenAI Compatible khi dùng key riêng.')
  return seal(JSON.stringify({ v: 1, baseUrl: endpoint, apiKey, model: writing.model, imageSize: null }), encryptionKey)
}

/** Key tạo ảnh website gửi kèm (widget, apiImageLocal). Thiếu Base URL thì dùng Base URL của key viết. */
export function sealWebImage(writing: Writing, baseUrl: string | undefined, apiKey: string | undefined, encryptionKey: Buffer): { sealed: string, model: string } {
  if (!writing.generate_images) throw new ApiError(400, 'invalid_request', 'Chỉ gửi key tạo ảnh khi bật tạo ảnh.')
  if (!writing.image_model) throw new ApiError(400, 'invalid_request', 'Cần image_model khi dùng key tạo ảnh của website.')
  if (!apiKey) throw new ApiError(400, 'key_required', 'Cần gửi image_api_key cho key tạo ảnh của website.')
  const raw = baseUrl ?? writing.base_url
  if (!raw) throw new ApiError(400, 'base_url_required', 'Cần gửi Base URL của API tạo ảnh.')
  let endpoint: string
  try { endpoint = normalizeBaseUrl(raw, { allowPrivate: false }) }
  catch { throw new ApiError(400, 'invalid_request', 'Base URL phải là địa chỉ HTTPS công khai, không chứa thông tin đăng nhập, query hoặc hash.') }
  return { sealed: seal(JSON.stringify({ v: 1, baseUrl: endpoint, apiKey, model: writing.image_model, imageSize: null }), encryptionKey), model: writing.image_model }
}

export interface SiteWriteOptions {
  site: AuthedSite
  clientRequestId: string
  mode: 'scheduled' | 'preview'
  scheduledAt?: Date
  link?: JobLink
  /** Widget: nguồn gọi, key viết riêng đã lưu trong CRM, và nguồn ảnh biên tập viên chọn. */
  widgetOrigin?: string
  widgetConnection?: { id: string, sealed: string, model: string }
  /** Key ảnh website gửi kèm hoặc key ảnh khách lưu trong CRM. */
  ownImage?: { sealed: string, model: string, id: string }
  /** Ảnh bằng API của công ty (Credit, hạn mức ảnh, hoặc chế độ single). */
  serviceImages?: boolean
  guard: (tx: Tx) => Promise<void>
}

/** Tạo bài từ API /v1 hoặc widget, giữ đúng quy tắc và mã lỗi bản cũ. */
export async function createSiteJob(ctx: PublicContext, writing: Writing, options: SiteWriteOptions, now = new Date()): Promise<CreatedJob> {
  try { validateWritingLanguage(writing, Boolean(options.link?.sourceJobId)) }
  catch (error) { throw new ApiError(400, 'invalid_language_config', (error as Error).message) }
  if (writing.translation_of_job_id && !writing.translation_source) throw new ApiError(400, 'invalid_translation_parent', 'Chỉ bản dịch mới được chỉ định lần viết gốc.')
  const { api_key: _key, keyAI: _keyAI, ...fingerprint } = writing
  const requestHash = createHmac('sha256', ctx.encryptionKey).update(JSON.stringify({
    writing: fingerprint, key: writing.api_key ?? writing.keyAI ?? null, mode: options.mode, scheduledAt: options.scheduledAt?.toISOString() ?? null,
    link: options.link ?? null, widgetKey: options.widgetConnection?.id ?? null, imageKey: options.ownImage?.id ?? null, serviceImages: options.serviceImages ?? null,
  })).digest('hex')
  const existing = await replayJob(ctx.db, options.site.id, options.site.customerId, options.clientRequestId, requestHash, options.widgetOrigin)
  if (existing) return existing
  const plan = await planFor(ctx.db, options.site.customerId, ctx.mode)
  const customerMode = keyModeOf(plan)
  if (customerMode === 'own' && writing.key_mode === 'service') {
    throw new ApiError(403, 'service_not_allowed', 'Khách hàng chưa được cấp quyền dùng số lượng bài viết của CRM.')
  }
  const keyMode = writing.key_mode ?? customerMode
  const sentKey = Boolean(writing.provider || writing.base_url || writing.api_key || writing.keyAI)
  if (keyMode === 'service' && sentKey) throw new ApiError(400, 'personal_key_not_allowed', 'Khách hàng dùng quota không được gửi key AI cá nhân.')
  if (options.widgetConnection && (keyMode !== 'own' || sentKey)) throw new ApiError(400, 'connection_conflict', 'Chỉ chọn một kết nối AI cá nhân.')
  if (options.widgetConnection && options.widgetConnection.model !== writing.model) {
    throw new ApiError(403, 'widget_key_forbidden', 'Quyền dùng key CRM đã thay đổi. Mở lại widget để cập nhật.')
  }
  const ownConnection = keyMode === 'own'
    ? { sealed: options.widgetConnection?.sealed ?? sealOwnConnection(writing, ctx.encryptionKey), model: writing.model }
    : undefined
  const expected = writing.expected_quota
  const createOptions: CreateOptions = {
    requestHash, publishAt: false, useResearch: writing.use_research, guard: options.guard,
    excludeContentIds: writing.exclude_content_ids ?? [],
    language: {
      languages: writing.languages ?? null, translationSource: writing.translation_source ?? null,
      translationOfJobId: writing.translation_of_job_id ?? null, articleRef: writing.article_ref ?? null,
    },
    ...(options.link ? { link: options.link } : {}),
    ...(options.widgetOrigin ? { widgetOrigin: options.widgetOrigin } : {}),
    ...(ownConnection ? { ownConnection } : {}),
    ...(options.ownImage ? { ownImage: { sealed: options.ownImage.sealed, model: options.ownImage.model } } : {}),
    ...(expected ? { expectedQuota: expected.mode === 'credits'
      ? { mode: 'credits' as const, creditValueVnd: expected.credit_value_vnd, creditHold: expected.credit_hold } : { mode: 'articles' as const } } : {}),
  }
  if (expected && keyMode !== 'service') throw new ApiError(409, 'quota_changed', 'Gói viết bài hoặc mức tạm giữ đã thay đổi. Mở lại biểu mẫu để xác nhận.')
  return createJob(ctx.db, { mode: ctx.mode, role: 'admin', customerId: options.site.customerId }, {
    siteId: options.site.id, keyword: writing.keyword, tone: writing.tone, style: writing.style, length: writing.length,
    instructions: writing.instructions ?? null, locale: writing.locale ?? writing.languages?.source ?? 'vi',
    scheduleAt: options.scheduledAt ?? null, autoDeliver: options.mode === 'scheduled', clientRequestId: options.clientRequestId,
    key: keyMode === 'own' ? { source: 'own' } : { source: 'service', model: writing.model },
    ...(writing.generate_images ? { generateImages: true } : {}), ...(writing.image_model && !options.ownImage ? { imageModel: writing.image_model } : {}),
    ...(options.serviceImages ? { imageSource: 'service' as const } : {}),
    ...(writing.use_extra_credits === false ? { useExtraCredits: false } : {}),
    ...(writing.generate_images && (writing.image_cover !== undefined || writing.inline_images !== undefined)
      ? { images: { ...(writing.image_cover !== undefined ? { cover: writing.image_cover } : {}), ...(writing.inline_images !== undefined ? { inline: writing.inline_images } : {}) } } : {}),
  }, now, createOptions)
}

// ---------------------------------------------------------------------------
// Dữ liệu trả về
// ---------------------------------------------------------------------------

type JobRow = {
  id: string, status: string, mode: string, version: number, keyword: string, target_words: number, use_research: number,
  scheduled_at: Date | null, started_at: Date | null, completed_at: Date | null, created_at: Date, writing_stage: string | null,
  error_code: string | null, error_message: string | null, source_job_id: string | null, retry_of_job_id: string | null,
  translation_of_job_id: string | null, locale: string, group_id: string, model_code: string, tone: string, style: string,
}

export const jobColumns = ['j.id', 'j.status', 'j.mode', 'j.version', 'j.keyword', 'j.target_words', 'j.use_research', 'j.scheduled_at', 'j.started_at',
  'j.completed_at', 'j.created_at', 'j.writing_stage', 'j.error_code', 'j.error_message', 'j.source_job_id', 'j.retry_of_job_id',
  'j.translation_of_job_id', 'j.locale', 'j.group_id', 'j.model_code', 'j.tone', 'j.style', 'g.article_ref', 'g.original_locale', 'g.original_job_id',
  'i.languages', 'i.instructions', 'i.exclude_content_ids'] as const

export function jobQuery(db: Database | Tx) {
  return db.selectFrom('jobs as j').innerJoin('article_groups as g', 'g.id', 'j.group_id').leftJoin('job_inputs as i', 'i.job_id', 'j.id').select(jobColumns)
}
export type JobView = Awaited<ReturnType<ReturnType<typeof jobQuery>['executeTakeFirstOrThrow']>>

/** languages và locale chỉ có khi website gửi cấu hình nhiều ngôn ngữ. */
export function languageSummary(row: Pick<JobView, 'languages' | 'locale'>) {
  return row.languages ? { languages: row.languages as unknown as LanguageConfig, locale: row.locale } : {}
}

export function articleIdentity(row: Pick<JobView, 'group_id' | 'article_ref' | 'original_locale' | 'original_job_id' | 'translation_of_job_id'>) {
  return {
    article_group_id: row.group_id, article_ref: row.article_ref, original_locale: row.original_locale,
    original_job_id: row.original_job_id, translation_of_job_id: row.translation_of_job_id,
  }
}

/** Phản hồi khi tạo bài (202). */
export function jobSummary(row: JobView) {
  return {
    ...languageSummary(row), ...articleIdentity(row), job_id: row.id, status: row.status, scheduled_at: iso(row.scheduled_at), version: row.version,
    source_article_id: row.source_job_id, retry_of_job_id: row.retry_of_job_id, use_research: row.use_research === 1,
  }
}

/** Trạng thái một bài (GET /v1/article-jobs/:id và widget). */
export async function jobStatus(db: Database, row: JobView, options: { deliveryStatus: string | null, widget: boolean }) {
  const ready = row.status === 'ready'
  const article = ready ? await db.selectFrom('articles').select(['focus_keyword', 'seo_report', 'seo_repair_status']).where('job_id', '=', row.id).executeTakeFirst() : undefined
  return {
    job_id: row.id, status: row.status, mode: row.mode, source_article_id: row.source_job_id,
    writing_stage: row.status === 'writing' ? row.writing_stage : null,
    ...languageSummary(row), ...articleIdentity(row),
    keyword: ready ? article?.focus_keyword ?? row.keyword : row.keyword, length: row.target_words, use_research: row.use_research === 1,
    scheduled_at: options.widget ? null : iso(row.scheduled_at), version: row.version,
    started_at: iso(row.started_at), completed_at: iso(row.completed_at),
    seo_report: ready ? article?.seo_report ?? null : null, seo_repair_status: ready ? article?.seo_repair_status ?? null : null,
    error_code: row.error_code, error_message: row.error_message, created_at: row.created_at.toISOString(), delivery_status: options.deliveryStatus,
  }
}

/** Kết quả: 200 mảng một bài, 202 khi đang chạy, 409 khi lỗi hoặc đã hủy. */
export async function jobResult(ctx: PublicContext, row: JobView, options: { images?: boolean } = {}): Promise<{ status: number, body: unknown }> {
  if (row.status === 'failed' || row.status === 'canceled') throw new ApiError(409, row.error_code ?? row.status, row.error_message ?? 'Yêu cầu đã dừng.')
  if (row.status !== 'ready') return { status: 202, body: { status: row.status } }
  const composed = await composeArticle(ctx.db, row.id, ctx.publicUrl)
  if (!composed) throw apiNotFound()
  const { FocusKeyword, ...article } = composed.article
  // Widget: danh sách ảnh để biên tập viên tải về và đăng lên máy chủ website (không có Base64).
  const images = options.images ? composed.images.filter(image => imageInArticle(image) && image.url && image.fileName).map(image => ({
    Slot: image.slot, Role: image.slot === 0 ? 'cover' : 'inline', FileName: image.fileName, Url: image.url,
    Alt: image.alt, Caption: image.caption, Width: image.width, Height: image.height,
  })) : null
  return { status: 200, body: [{ ...article, ...(FocusKeyword ? { FocusKeyword } : {}), ...(images ? { Images: images } : {}) }] }
}

// ---------------------------------------------------------------------------
// Model và hạn mức
// ---------------------------------------------------------------------------

/** Mã nhà cung cấp theo kiểu bản cũ: nhà cung cấp tương thích OpenAI có tiền tố openai-compatible-. */
const legacyProvider = (code: string) => /^[0-9a-f-]{36}$/.test(code) ? `openai-compatible-${code}` : code

export async function modelsFor(db: Database, mode: CrmMode, customerId: string) {
  const plan = await planFor(db, customerId, mode)
  const grant = await customerImageGrant(db, mode, customerId)
  const providers = new Map((await db.selectFrom('ai_providers').select(['code', 'display_name']).execute()).map(row => [row.code, row.display_name]))
  const images = grant.kind !== 'none' ? (await availableModels(db, 'image')).filter(model => modelAllowed(plan, model)) : []
  const imageModel = images.find(model => model.isDefault) ?? images[0]
  const text = (await availableModels(db, 'text')).filter(model => modelAllowed(plan, model))
  const data = []
  for (const model of text) {
    const base = {
      provider: legacyProvider(model.providerCode), model: model.code, display_name: model.name,
      upstream_model: model.upstreamModel, provider_display_name: providers.get(model.providerCode) ?? model.providerCode,
    }
    if (plan.kind !== 'credits') { data.push(base); continue }
    const quote = await creditQuote(db, { maxLength: plan.maxLength, textModel: model.code })
    if (!quote) continue
    // Mức giữ khi bật "Tạo ảnh cho bài viết" bằng ảnh của công ty (model ảnh mặc định, 3 ảnh), để widget gửi đúng expected_quota.
    const withImages = imageModel && grant.kind === 'credits'
      ? await creditQuote(db, { maxLength: plan.maxLength, textModel: model.code, imageModel: imageModel.code })
      : null
    data.push({ ...base, ...quote, ...(withImages ? { image_credit_hold: withImages.credit_hold, image_credit_holds: withImages.credit_holds } : {}) })
  }
  data.sort((a, b) => a.display_name.localeCompare(b.display_name) || a.model.localeCompare(b.model))
  return {
    plan, data, grant,
    imageModels: images.map(model => ({ model: model.code, display_name: model.name, is_default: model.isDefault })),
  }
}

/** Số dư hiển thị trong widget. Bản cũ chỉ trả cho gói Credit, hoặc cho khách có tài khoản đăng nhập. */
export async function widgetQuota(db: Database, customerId: string, personal: boolean, mode: CrmMode = 'company') {
  const balance = await customerBalance(db, customerId, new Date(), mode)
  const plan = balance.plan
  if (plan.kind === 'own' || (!personal && plan.kind !== 'credits')) return {}
  return {
    quota_mode: plan.kind === 'credits' ? 'credits' : 'articles',
    ...(plan.kind === 'credits' ? { credit_value_vnd: plan.creditValueVnd } : {}),
    credits: {
      // month giữ tên cũ: phần còn lại của cả gói, tới ends_at. today chỉ có khi gói giới hạn theo ngày.
      active: balance.active, today: balance.day?.remaining, month: balance.total?.remaining,
      ...(plan.kind === 'credits' || plan.kind === 'articles' ? { name: plan.name, ends_at: plan.endsAt, auto_renew: plan.autoRenew } : {}),
      // Credit mua thêm, dùng khi phần của gói không đủ.
      ...(plan.kind === 'credits' ? { extra: balance.extra.remaining } : {}),
      max_length: plan.maxLength,
    },
  }
}

/** GET /v1/usage. Gói Không giới hạn trả như gói theo số bài nhưng không có số dư. */
export async function usageFor(db: Database, customerId: string, at: Date, models: string[], mode: CrmMode = 'company') {
  const balance = await customerBalance(db, customerId, at, mode)
  const plan = balance.plan
  const terms = plan.kind === 'own' ? null : plan
  const period = (value: typeof balance.day) => value ? { limit: value.limit, used: value.used, reserved: value.reserved, remaining: value.remaining, resets_at: value.resetsAt } : null
  return {
    ...(plan.kind === 'credits' ? { quota_mode: 'credits', credit_value_vnd: plan.creditValueVnd } : {}),
    key_mode: keyModeOf(plan), allowed_models: models, max_length: terms?.maxLength ?? null,
    active_from: terms?.startsAt ?? null, active_until: terms?.endsAt ?? null,
    active: balance.active,
    ...(plan.kind === 'credits' || plan.kind === 'articles' ? { plan_name: plan.name, plan_days: plan.days, auto_renew: plan.autoRenew } : {}),
    // month giữ tên cũ: hạn mức của cả gói, resets_at là lúc gói hết hạn. day là null khi gói không giới hạn theo ngày.
    day: period(balance.day), month: period(balance.total),
    ...(plan.kind === 'credits' ? { extra: { reserved: balance.extra.reserved, remaining: balance.extra.remaining } } : {}),
  }
}
