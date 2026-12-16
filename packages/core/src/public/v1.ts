import { sql, withTransaction, type Tx } from '@crm/db'
import { z } from 'zod'
import { consume } from '../rate-limit.ts'
import { planActive, planOf } from '../customers/plan.ts'
import { creditHold, imageBalance, imageCreditHold, reserveQuota } from '../customers/quota.ts'
import { refundCanceled } from '../jobs/create.ts'
import { availableModels } from '../ai/providers.ts'
import { contentIdSchema } from '../sites/catalog.ts'
import { normalizeInternalUrl, searchTerms } from '../sites/urls.ts'
import { validateWritingLanguage, type LanguageConfig } from '../writing/languages.ts'
import { ApiError, apiNotFound, errorResponse, iso, json, readBody, type PublicRequest, type PublicResponse } from './http.ts'
import { authenticateSite, lockSite, toAuthedSite, type AuthedSite } from './site-auth.ts'
import { widgetOrigin } from './widget-access.ts'
import { digest } from '../crypto.ts'
import { researchAccess } from '../customers/research.ts'
import {
  createSiteJob, jobQuery, jobResult, jobStatus, jobSummary, keyModeOf, languageSummary, articleIdentity, modelsFor, sealOwnConnection, sealWebImage,
  usageFor, widgetQuota, writingFields, type JobView, type PublicContext, type SiteWriteOptions, type Writing,
} from './writing.ts'

/** API /v1 cho website và widget (docs/02, phần A). Không chuyển hướng; lỗi luôn có dạng {"error": {...}}. */

export type { PublicContext } from './writing.ts'

const bodyLimit = 1024 * 1024
/** Bản dịch gửi kèm cả bài gốc, nên widget nhận tối đa 512 KB. */
export const widgetBodyLimit = 512 * 1024
const siteContentLimit = 800_000

const uuid = z.uuid()
const periodSchema = z.iso.date()
const timestampSchema = z.iso.datetime({ offset: true })

function requestId(request: PublicRequest): string {
  const value = request.headers.get('idempotency-key')
  if (!value || value.length > 160 || !/^[\x21-\x7E]+$/.test(value)) {
    throw new ApiError(400, 'invalid_request', 'Cần header Idempotency-Key (1–160 ký tự ASCII).')
  }
  return value
}

const dayStart = (date: string) => new Date(`${date}T00:00:00+07:00`)
const dayEnd = (date: string) => new Date(dayStart(date).getTime() + 86_400_000)

function readCursor(cursor: string | undefined): [Date, string] | null {
  if (!cursor) return null
  try {
    const [at, id] = z.tuple([timestampSchema, uuid]).parse(JSON.parse(Buffer.from(cursor, 'base64url').toString()))
    return [new Date(at), id]
  } catch { throw new ApiError(400, 'invalid_cursor', 'Mã phân trang không hợp lệ.') }
}
const writeCursor = (at: Date, id: string) => Buffer.from(JSON.stringify([at.toISOString(), id])).toString('base64url')

const listFields = z.object({
  cursor: z.string().max(512).optional(), limit: z.coerce.number().int().min(1).max(100).default(25), q: z.string().trim().max(160).optional(),
  from: periodSchema.optional(), to: periodSchema.optional(),
  status: z.enum(['scheduled', 'queued', 'writing', 'ready', 'failed', 'canceled', 'all']).optional(),
}).refine(query => !query.from || !query.to || query.from <= query.to, 'Ngày bắt đầu phải trước ngày kết thúc.')

const queryOf = (request: PublicRequest) => Object.fromEntries(new URL(request.target, 'http://x').searchParams)

async function siteJob(ctx: PublicContext, site: Pick<AuthedSite, 'id' | 'customerId'>, jobId: string, extra?: (query: ReturnType<typeof jobQuery>) => ReturnType<typeof jobQuery>) {
  if (!uuid.safeParse(jobId).success) throw apiNotFound()
  let query = jobQuery(ctx.db).where('j.id', '=', jobId).where('j.site_id', '=', site.id).where('j.customer_id', '=', site.customerId)
  if (extra) query = extra(query)
  const row = await query.executeTakeFirst()
  if (!row) throw apiNotFound()
  return row
}

async function latestDelivery(ctx: PublicContext, jobId: string) {
  const row = await ctx.db.selectFrom('deliveries').select('status').where('job_id', '=', jobId).orderBy('created_at', 'desc').limit(1).executeTakeFirst()
  return row?.status ?? null
}

async function summaryOf(ctx: PublicContext, jobId: string) {
  return jobSummary(await jobQuery(ctx.db).where('j.id', '=', jobId).executeTakeFirstOrThrow())
}

// ---------------------------------------------------------------------------
// API máy chủ gọi máy chủ
// ---------------------------------------------------------------------------

const createFields = writingFields.extend({ mode: z.enum(['scheduled', 'preview']).optional(), scheduled_at: timestampSchema.optional() }).strict()
const patchFields = writingFields.omit({ expected_quota: true, use_research: true, article_ref: true, translation_of_job_id: true, generate_images: true, image_model: true,
  image_cover: true, inline_images: true })
  .partial().extend({ use_research: z.boolean().optional(), scheduled_at: timestampSchema.optional() }).strict()
  .refine(body => Object.keys(body).length > 0, 'Cần ít nhất một trường thay đổi.')
const rewriteFields = writingFields.pick({ instructions: true, provider: true, base_url: true, api_key: true, keyAI: true, key_mode: true, exclude_content_ids: true }).strict()

async function createArticleJob(ctx: PublicContext, request: PublicRequest) {
  const site = await authenticateSite(ctx.db, request)
  const { mode, scheduled_at, ...writing } = createFields.parse(readBody(request, bodyLimit))
  const chosen = mode ?? (scheduled_at ? 'scheduled' : 'preview')
  if ((chosen === 'scheduled') !== Boolean(scheduled_at)) throw new ApiError(400, 'invalid_schedule_time', 'Giờ hẹn buộc với lịch viết và dành riêng cho lịch viết.')
  const created = await createSiteJob(ctx, writing, {
    site, clientRequestId: requestId(request), mode: chosen, ...(scheduled_at ? { scheduledAt: new Date(scheduled_at) } : {}),
    guard: tx => lockSite(tx, site).then(() => undefined),
  })
  return json(202, await summaryOf(ctx, created.jobId))
}

async function getArticleJob(ctx: PublicContext, request: PublicRequest, jobId: string) {
  const site = await authenticateSite(ctx.db, request)
  const row = await siteJob(ctx, site, jobId)
  return json(200, await jobStatus(ctx.db, row, { deliveryStatus: await latestDelivery(ctx, row.id), widget: false }))
}

async function getArticleResult(ctx: PublicContext, request: PublicRequest, jobId: string) {
  const site = await authenticateSite(ctx.db, request)
  const result = await jobResult(ctx, await siteJob(ctx, site, jobId))
  return json(result.status, result.body)
}

async function listModels(ctx: PublicContext, request: PublicRequest) {
  const site = await authenticateSite(ctx.db, request)
  const { plan, data, imageModels } = await modelsFor(ctx.db, ctx.mode, site.customerId)
  return json(200, {
    key_mode: keyModeOf(plan), data, ...(imageModels.length ? { image_models: imageModels } : {}),
    ...await widgetQuota(ctx.db, site.customerId, false),
  }, { 'Cache-Control': 'no-store' })
}

async function usage(ctx: PublicContext, request: PublicRequest) {
  const site = await authenticateSite(ctx.db, request)
  const { date } = z.object({ date: periodSchema.optional() }).parse(queryOf(request))
  const { data } = await modelsFor(ctx.db, ctx.mode, site.customerId)
  return json(200, await usageFor(ctx.db, site.customerId, date ? dayStart(date) : new Date(), data.map(model => model.model)))
}

async function listArticles(ctx: PublicContext, request: PublicRequest) {
  const site = await authenticateSite(ctx.db, request)
  const { from, to, q, cursor, limit } = listFields.parse(queryOf(request))
  const after = readCursor(cursor)
  let query = ctx.db.selectFrom('jobs as j').innerJoin('article_groups as g', 'g.id', 'j.group_id').leftJoin('job_inputs as i', 'i.job_id', 'j.id')
    .innerJoin('articles as a', 'a.job_id', 'j.id')
    .select(['j.id', 'j.source_job_id', 'j.group_id', 'j.translation_of_job_id', 'j.locale', 'j.keyword', 'j.model_code', 'j.mode', 'j.completed_at',
      'g.article_ref', 'g.original_locale', 'g.original_job_id', 'i.languages', 'a.title'])
    .where('j.site_id', '=', site.id).where('j.customer_id', '=', site.customerId).where('j.status', '=', 'ready').where('j.completed_at', 'is not', null)
  if (from) query = query.where('j.completed_at', '>=', dayStart(from))
  if (to) query = query.where('j.completed_at', '<', dayEnd(to))
  if (q) {
    const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    query = query.where(eb => eb.or([eb('j.keyword', 'like', pattern), eb('a.title', 'like', pattern)]))
  }
  if (after) query = query.where(eb => eb.or([eb('j.completed_at', '<', after[0]), eb.and([eb('j.completed_at', '=', after[0]), eb('j.id', '<', after[1])])]))
  const rows = await query.orderBy('j.completed_at', 'desc').orderBy('j.id', 'desc').limit(limit + 1).execute()
  const shown = rows.slice(0, limit)
  const last = shown.at(-1)
  return json(200, {
    data: shown.map(row => ({
      ...articleIdentity(row), ...languageSummary(row), article_id: row.id, source_article_id: row.source_job_id, Title: row.title,
      keyword: row.keyword, model: row.model_code, mode: row.mode, completed_at: iso(row.completed_at),
    })),
    next_cursor: rows.length > limit && last ? writeCursor(last.completed_at!, last.id) : null,
  })
}

function scheduleView(row: JobView) {
  return {
    ...languageSummary(row), ...articleIdentity(row), job_id: row.id, status: row.status, version: row.version, scheduled_at: iso(row.scheduled_at),
    model: row.model_code, keyword: row.keyword, tone: row.tone, style: row.style, length: row.target_words, instructions: row.instructions,
    use_research: row.use_research === 1, exclude_content_ids: (row.exclude_content_ids as string[] | null) ?? [],
  }
}

async function listSchedules(ctx: PublicContext, request: PublicRequest) {
  const site = await authenticateSite(ctx.db, request)
  const { from, to, cursor, limit, status = 'scheduled' } = listFields.parse(queryOf(request))
  const after = readCursor(cursor)
  let query = jobQuery(ctx.db).where('j.site_id', '=', site.id).where('j.customer_id', '=', site.customerId).where('j.mode', '=', 'scheduled').where('j.scheduled_at', 'is not', null)
  if (from) query = query.where('j.scheduled_at', '>=', dayStart(from))
  if (to) query = query.where('j.scheduled_at', '<', dayEnd(to))
  if (status !== 'all') query = query.where('j.status', '=', status)
  if (after) query = query.where(eb => eb.or([eb('j.scheduled_at', '>', after[0]), eb.and([eb('j.scheduled_at', '=', after[0]), eb('j.id', '>', after[1])])]))
  const rows = await query.orderBy('j.scheduled_at').orderBy('j.id').limit(limit + 1).execute()
  const shown = rows.slice(0, limit)
  const last = shown.at(-1)
  return json(200, { data: shown.map(scheduleView), next_cursor: rows.length > limit && last ? writeCursor(last.scheduled_at!, last.id) : null })
}

const versionConflict = (version: number) => new ApiError(412, 'version_conflict', 'Lịch đã thay đổi. Hãy tải lại.', { version })
const scheduleConflict = (status: string) => new ApiError(409, 'schedule_not_editable', 'Chỉ có thể thay đổi lịch còn chờ.', { status })

async function lockedSchedule(tx: Tx, site: AuthedSite, jobId: string) {
  if (!uuid.safeParse(jobId).success) throw apiNotFound()
  const job = await tx.selectFrom('jobs').selectAll().where('id', '=', jobId).where('site_id', '=', site.id)
    .where('customer_id', '=', site.customerId).where('mode', '=', 'scheduled').forUpdate().executeTakeFirst()
  if (!job) throw apiNotFound()
  return job
}

/** Sửa lịch: cần If-Match với version hiện tại. Đổi giờ, model hay độ dài thì giữ lại hạn mức theo giá trị mới. */
async function patchSchedule(ctx: PublicContext, request: PublicRequest, jobId: string) {
  const site = await authenticateSite(ctx.db, request)
  const patch = patchFields.parse(readBody(request, bodyLimit))
  const match = /^"?(\d+)"?$/.exec(request.headers.get('if-match') ?? '')?.[1]
  if (!match) throw new ApiError(428, 'version_required', 'Gửi version hiện tại trong header If-Match.')
  const updated = await withTransaction(ctx.db, async tx => {
    await lockSite(tx, site)
    await tx.selectFrom('customers').select('id').where('id', '=', site.customerId).forUpdate().execute()
    const job = await lockedSchedule(tx, site, jobId)
    if (job.status !== 'scheduled') throw scheduleConflict(job.status)
    if (job.version !== Number(match)) throw versionConflict(job.version)
    if (patch.key_mode && patch.key_mode !== job.key_mode) {
      throw new ApiError(409, 'key_mode_not_editable', 'Không thể đổi nguồn AI của lịch đã tạo. Hãy tạo lịch mới để chọn nguồn AI khác.')
    }
    const inputs = await tx.selectFrom('job_inputs').selectAll().where('job_id', '=', job.id).executeTakeFirstOrThrow()
    const when = patch.scheduled_at ? new Date(patch.scheduled_at) : job.scheduled_at!
    if (patch.scheduled_at && when <= new Date()) throw new ApiError(400, 'invalid_schedule_time', 'Giờ hẹn phải ở tương lai.')
    const languages = (patch.languages ?? inputs.languages ?? undefined) as LanguageConfig | undefined
    const writing = {
      model: patch.model ?? job.model_code, keyword: patch.keyword ?? job.keyword, tone: patch.tone ?? job.tone, style: patch.style ?? job.style,
      length: patch.length ?? job.target_words, instructions: patch.instructions ?? inputs.instructions ?? undefined,
      use_research: patch.use_research ?? job.use_research === 1,
      exclude_content_ids: patch.exclude_content_ids ?? (inputs.exclude_content_ids as string[]) ?? [],
      ...(languages ? { languages, locale: patch.locale ?? job.locale } : {}),
      ...(patch.translation_source ?? inputs.translation_source ? { translation_source: (patch.translation_source ?? inputs.translation_source) as Writing['translation_source'] } : {}),
      provider: patch.provider, base_url: patch.base_url, api_key: patch.api_key, keyAI: patch.keyAI,
    }
    try { validateWritingLanguage(writing) } catch (error) { throw new ApiError(400, 'invalid_language_config', (error as Error).message) }
    const group = await tx.selectFrom('article_groups').select('original_locale').where('id', '=', job.group_id).executeTakeFirstOrThrow()
    if (writing.languages && writing.languages.source !== group.original_locale) throw new ApiError(409, 'article_language_conflict', 'Không thể đổi ngôn ngữ gốc của nhóm bài đã tạo.')

    const customer = await tx.selectFrom('customers').selectAll().where('id', '=', site.customerId).executeTakeFirstOrThrow()
    const models = (await tx.selectFrom('customer_models').select('model_code').where('customer_id', '=', site.customerId).execute()).map(row => row.model_code)
    const plan = planOf(customer, models)
    let modelCode = job.model_code
    let providerCode = job.provider_code
    let connection = job.connection_encrypted
    let credit
    if (job.key_mode === 'service') {
      if (plan.kind === 'own' || plan.kind !== job.quota_mode) throw new ApiError(409, 'quota_mode_changed', 'Gói viết bài đã thay đổi. Hãy tạo lịch mới để dùng gói hiện tại.')
      if (writing.provider || writing.base_url || writing.api_key || writing.keyAI) throw new ApiError(400, 'personal_key_not_allowed', 'Khách hàng dùng quota không được gửi key AI cá nhân.')
      if (!planActive(plan, when)) throw new ApiError(403, 'package_inactive', 'Ngày viết nằm ngoài thời hạn gói.')
      if (plan.maxLength !== null && writing.length > plan.maxLength) throw new ApiError(400, 'length_limit', 'Độ dài bài vượt giới hạn của gói.', { max_length: plan.maxLength })
      const model = (await availableModels(ctx.db, 'text')).find(item => item.code === writing.model)
      if (!model) throw new ApiError(400, 'model_unavailable', 'Model hiện không được cung cấp.', { model: writing.model })
      if (plan.kind === 'articles' && !plan.models.includes(model.code)) throw new ApiError(403, 'model_not_allowed', 'Gói hiện tại chưa cấp quyền dùng model này.')
      modelCode = model.code
      providerCode = model.providerCode
      if (plan.kind === 'credits') {
        credit = await creditHold(tx, { creditValueVnd: plan.creditValueVnd, maxLength: plan.maxLength, words: writing.length, textModel: model.code,
          imageModel: job.generate_images && job.image_provider_code !== 'own' ? job.image_model_code : null, images: (job.image_cover ? 1 : 0) + job.inline_images, at: when })
      }
      // Giữ lại hạn mức theo giờ, model và độ dài mới. Lỗi thì transaction trả về như cũ.
      await tx.deleteFrom('quota_reservations').where('job_id', '=', job.id).where('charge_key', '=', 'article').where('status', '=', 'reserved').execute()
      await reserveQuota(tx, { customerId: site.customerId, jobId: job.id, when, keyMode: 'service', ...(credit ? { credit } : {}) })
    } else {
      const reuse = writing.model === job.model_code && !writing.provider && !writing.base_url && !writing.api_key && !writing.keyAI
      if (!reuse) connection = sealOwnConnection({ ...writing, use_research: writing.use_research } as Writing, ctx.encryptionKey, job.connection_encrypted)
      modelCode = writing.model
    }
    await tx.updateTable('jobs').set({
      scheduled_at: when, available_at: when, model_code: modelCode, provider_code: providerCode, connection_encrypted: connection,
      keyword: writing.keyword, tone: writing.tone, style: writing.style, target_words: writing.length, use_research: writing.use_research ? 1 : 0,
      locale: writing.locale ?? job.locale, version: job.version + 1, ...(job.publish_at ? { publish_at: when } : {}),
    }).where('id', '=', job.id).execute()
    await tx.updateTable('job_inputs').set({
      instructions: writing.instructions ?? null, exclude_content_ids: JSON.stringify([...new Set(writing.exclude_content_ids)]),
      languages: writing.languages ? JSON.stringify(writing.languages) : null,
      translation_source: writing.translation_source ? JSON.stringify(writing.translation_source) : null,
    }).where('job_id', '=', job.id).execute()
    await tx.insertInto('realtime_events').values({ customer_id: site.customerId, topic: 'job', entity_id: job.id }).execute()
    return job.id
  })
  const view = scheduleView(await jobQuery(ctx.db).where('j.id', '=', updated).executeTakeFirstOrThrow())
  return json(200, view, { ETag: `"${view.version}"` })
}

async function deleteSchedule(ctx: PublicContext, request: PublicRequest, jobId: string) {
  const site = await authenticateSite(ctx.db, request)
  readBody(request, bodyLimit)
  await withTransaction(ctx.db, async tx => {
    await lockSite(tx, site)
    const job = await lockedSchedule(tx, site, jobId)
    if (job.status === 'canceled') return
    if (job.status !== 'scheduled') throw scheduleConflict(job.status)
    await tx.updateTable('jobs').set({ status: 'canceled', completed_at: new Date(), connection_encrypted: null, image_connection_encrypted: null, version: job.version + 1 })
      .where('id', '=', job.id).execute()
    await refundCanceled(tx, job)
    await tx.insertInto('realtime_events').values({ customer_id: site.customerId, topic: 'job', entity_id: job.id }).execute()
  })
  return { status: 204, headers: {} }
}

async function createRewrite(ctx: PublicContext, request: PublicRequest, articleId: string) {
  const site = await authenticateSite(ctx.db, request)
  const additions = rewriteFields.parse(readBody(request, bodyLimit) ?? {})
  const article = await siteJob(ctx, site, articleId, query => query.where('j.status', '=', 'ready'))
  const job = await ctx.db.selectFrom('jobs').select(['key_mode', 'generate_images']).where('id', '=', article.id).executeTakeFirstOrThrow()
  const instructions = [article.instructions, additions.instructions].filter(Boolean).join('\n\n').slice(-8000)
  const keyMode = additions.key_mode ?? (job.key_mode === 'own' ? 'own' : undefined)
  const languages = article.languages as unknown as LanguageConfig | null
  const writing: Writing = {
    model: article.model_code, keyword: article.keyword, tone: article.tone, style: article.style, length: article.target_words,
    ...(instructions ? { instructions } : {}), use_research: article.use_research === 1,
    exclude_content_ids: additions.exclude_content_ids ?? (article.exclude_content_ids as string[] | null) ?? [],
    ...(languages ? { languages, locale: article.locale } : {}),
    ...(keyMode ? { key_mode: keyMode } : {}),
    ...(additions.provider ? { provider: additions.provider } : {}), ...(additions.base_url ? { base_url: additions.base_url } : {}),
    ...(additions.api_key ? { api_key: additions.api_key } : {}), ...(additions.keyAI ? { keyAI: additions.keyAI } : {}),
  }
  const created = await createSiteJob(ctx, writing, {
    site, clientRequestId: requestId(request), mode: 'preview', link: { groupId: article.group_id, sourceJobId: article.id },
    guard: tx => lockSite(tx, site).then(() => undefined),
  })
  return json(202, await summaryOf(ctx, created.jobId))
}

// ---------------------------------------------------------------------------
// Danh mục bài của website (website đẩy lên, CRM không tự đọc URL)
// ---------------------------------------------------------------------------

const plain = (max: number, required = false) => z.string().trim().max(max)
  .refine(value => !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value), 'Chỉ nhận văn bản thuần, không có HTML hoặc ký tự điều khiển.')
  .refine(value => !required || value.length > 0, 'Cần có nội dung.')
const contentItem = z.object({
  id: contentIdSchema, url: z.string().trim().min(1).max(2048), title: plain(300, true), summary: plain(1200),
  categories: z.array(plain(120, true)).max(10).default([]),
}).strict()
const pullConfigured = () => new ApiError(409, 'content_catalog_pull_configured', 'Website đang đọc danh mục từ URL đã cấu hình. Hãy cập nhật dữ liệu tại Laravel rồi kiểm tra lại danh mục.')

async function pushSiteContent(ctx: PublicContext, request: PublicRequest) {
  const site = await authenticateSite(ctx.db, request)
  const { items } = z.object({ items: z.array(contentItem).min(1).max(100) }).strict().parse(readBody(request, siteContentLimit))
  const ids = new Set<string>()
  for (const item of items) {
    if (ids.has(item.id)) throw new ApiError(400, 'duplicate_content_id', 'Mỗi mã nội dung chỉ được xuất hiện một lần trong lô.')
    ids.add(item.id)
  }
  return withTransaction(ctx.db, async tx => {
    const current = await lockSite(tx, site)
    if (current.catalog_url) throw pullConfigured()
    const urls = new Set<string>()
    const normalized = items.map(item => {
      const url = normalizeInternalUrl(item.url, current.domain)
      if (!url) throw new ApiError(400, 'invalid_internal_url', 'URL nội dung phải là HTTP(S) tuyệt đối thuộc đúng website, không có tài khoản hoặc fragment.')
      if (urls.has(url)) throw new ApiError(400, 'duplicate_content_url', 'Mỗi URL chỉ được xuất hiện một lần trong lô.')
      urls.add(url)
      return { ...item, url, categories: [...new Set(item.categories)] }
    })
    for (const item of normalized) {
      const collision = await tx.selectFrom('site_contents').select('id').where('site_id', '=', site.id)
        .where(sql<boolean>`url_hash = UNHEX(SHA2(${item.url}, 256))`).where('external_id', '<>', item.id).executeTakeFirst()
      if (collision) throw new ApiError(409, 'duplicate_content_url', 'URL này đã thuộc một mã nội dung khác trên website.')
    }
    const now = new Date()
    for (const item of normalized) {
      const values = {
        url: item.url, title: item.title, summary: item.summary, categories: JSON.stringify(item.categories),
        search_terms: JSON.stringify(searchTerms([item.title, item.summary, ...item.categories].join(' '))), updated_at: now,
      }
      await tx.insertInto('site_contents').values({ site_id: site.id, external_id: item.id, ...values }).onDuplicateKeyUpdate(values).execute()
    }
    const count = await tx.selectFrom('site_contents').select(eb => eb.fn.countAll<number>().as('n')).where('site_id', '=', site.id).executeTakeFirstOrThrow()
    await tx.updateTable('sites').set({ catalog_synced_at: now, catalog_count: Number(count.n) }).where('id', '=', site.id).execute()
    return json(200, { upserted: normalized.length, synced_at: now.toISOString() })
  })
}

async function listSiteContent(ctx: PublicContext, request: PublicRequest) {
  const site = await authenticateSite(ctx.db, request)
  const { cursor, limit } = z.object({ cursor: contentIdSchema.optional(), limit: z.coerce.number().int().min(1).max(100).default(25) }).strict().parse(queryOf(request))
  let query = ctx.db.selectFrom('site_contents').select(['external_id', 'url', 'title', 'summary', 'categories', 'updated_at']).where('site_id', '=', site.id)
  if (cursor) query = query.where('external_id', '>', cursor)
  const rows = await query.orderBy('external_id').limit(limit + 1).execute()
  const total = await ctx.db.selectFrom('site_contents').select(eb => eb.fn.countAll<number>().as('n')).where('site_id', '=', site.id).executeTakeFirstOrThrow()
  const synced = await ctx.db.selectFrom('sites').select('catalog_synced_at').where('id', '=', site.id).executeTakeFirstOrThrow()
  return json(200, {
    data: rows.slice(0, limit).map(row => ({ id: row.external_id, url: row.url, title: row.title, summary: row.summary, categories: row.categories, updated_at: row.updated_at.toISOString() })),
    next_cursor: rows.length > limit ? rows[limit - 1]!.external_id : null, total: Number(total.n), synced_at: iso(synced.catalog_synced_at),
  })
}

async function deleteSiteContent(ctx: PublicContext, request: PublicRequest, id: string) {
  const site = await authenticateSite(ctx.db, request)
  if (!contentIdSchema.safeParse(id).success) throw apiNotFound()
  readBody(request, bodyLimit)
  await withTransaction(ctx.db, async tx => {
    const current = await lockSite(tx, site)
    if (current.catalog_url) throw pullConfigured()
    await tx.deleteFrom('site_contents').where('site_id', '=', site.id).where('external_id', '=', id).execute()
    const count = await tx.selectFrom('site_contents').select(eb => eb.fn.countAll<number>().as('n')).where('site_id', '=', site.id).executeTakeFirstOrThrow()
    await tx.updateTable('sites').set({ catalog_synced_at: new Date(), catalog_count: Number(count.n) }).where('id', '=', site.id).execute()
  })
  return { status: 204, headers: {} }
}

// ---------------------------------------------------------------------------
// Widget gọi từ trình duyệt
// ---------------------------------------------------------------------------

/**
 * Widget gắn trên trang quản trị website, xác thực bằng token của website (Authorization: Bearer) và Origin.
 * Nguồn viết: hạn mức CRM ("service"), key riêng đã lưu trong CRM (chế độ company) hoặc key website gửi kèm.
 */

const widgetHeaders = ['authorization', 'content-type', 'idempotency-key']

interface WidgetSite extends AuthedSite { origin: string }

const widgetDenied = () => new ApiError(401, 'invalid_site_token', 'Token website không hợp lệ hoặc đã bị thu hồi.')

/** Origin phải khớp tên miền website trước khi đọc token; lỗi sau bước này vẫn có header CORS. */
async function widgetSite(ctx: PublicContext, request: PublicRequest): Promise<WidgetSite> {
  const auth = /^Bearer ([A-Za-z0-9_-]{16,256})$/i.exec(request.headers.get('authorization') ?? '')
  if (!auth) throw widgetDenied()
  const row = await ctx.db.selectFrom('sites').select(['id', 'customer_id', 'token_hash', 'domain', 'proof_required', 'signing_public_key', 'catalog_url'])
    .where('token_hash', '=', digest(auth[1]!)).executeTakeFirst()
  if (!row) throw widgetDenied()
  const header = request.headers.get('origin')
  const origin = header ? widgetOrigin(header, row.domain, !ctx.production) : null
  if (!origin) throw new ApiError(403, 'invalid_widget_origin', 'Website không được phép sử dụng widget này.')
  return { ...toAuthedSite(row), origin }
}

async function widgetLimit(ctx: PublicContext, request: PublicRequest, site: WidgetSite, action: string, max: number) {
  const wait = await consume(ctx.db, { action: `widget-${action}`, subject: `${site.id}:${request.ip}`, max, windowSeconds: 60 })
  if (wait) throw new ApiError(429, 'rate_limit', 'Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút.')
}

/** Preflight không mang token, nên chỉ kiểm phương thức và header; yêu cầu thật mới kiểm Origin theo website. */
function widgetPreflight(request: PublicRequest, expected: 'GET' | 'POST'): PublicResponse {
  const origin = request.headers.get('origin')
  const method = request.headers.get('access-control-request-method')
  const headers = (request.headers.get('access-control-request-headers') ?? '').split(',').map(value => value.trim().toLowerCase()).filter(Boolean)
  if (!origin || method !== expected || headers.some(header => !widgetHeaders.includes(header))) {
    throw new ApiError(403, 'invalid_widget_preflight', 'Yêu cầu widget không được phép.')
  }
  return { status: 204, headers: {
    'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Access-Control-Allow-Methods': expected,
    'Access-Control-Allow-Headers': widgetHeaders.join(', '), 'Access-Control-Max-Age': '600',
  } }
}

/** Key viết bài khách đã lưu trong CRM (chế độ company). */
async function savedConnections(ctx: PublicContext, customerId: string) {
  if (ctx.mode !== 'company') return { text: [], image: null }
  const rows = await ctx.db.selectFrom('customer_ai_connections').select(['id', 'name', 'model', 'purpose', 'is_default', 'connection_encrypted'])
    .where('customer_id', '=', customerId).orderBy('is_default', 'desc').orderBy('created_at').orderBy('id').execute()
  return {
    text: rows.filter(row => row.purpose === 'text'),
    image: rows.find(row => row.purpose === 'image' && row.is_default === 1) ?? null,
  }
}

async function widgetModels(ctx: PublicContext, request: PublicRequest, site: WidgetSite) {
  await widgetLimit(ctx, request, site, 'read', 120)
  const { plan, data, imageModels, grant } = await modelsFor(ctx.db, ctx.mode, site.customerId)
  const saved = await savedConnections(ctx, site.customerId)
  const image = imageModels.find(model => model.is_default) ?? imageModels[0]
  // Ảnh bằng API của công ty: gói Credit trừ theo giá ảnh, gói khác theo số ảnh/tháng, chế độ single không trừ.
  let serviceImages: Record<string, unknown> | null = null
  if (image && grant.kind !== 'none') {
    if (grant.kind === 'credits') {
      // Giá ảnh có thể chưa nhập: khi đó không cho tạo ảnh bằng Credit.
      const one = await imageCreditHold(ctx.db, { creditValueVnd: grant.creditValueVnd, imageModel: image.model }).catch(() => null)
      const three = one && await imageCreditHold(ctx.db, { creditValueVnd: grant.creditValueVnd, imageModel: image.model, images: 3 })
      if (one && three) serviceImages = { model: image.model, kind: 'credits', credit_per_image: Number(one.amount), credit_hold: Number(three.amount) }
    } else if (grant.kind === 'quota') {
      const balance = await imageBalance(ctx.db, ctx.mode, site.customerId)
      serviceImages = { model: image.model, kind: 'quota', remaining: balance?.remaining ?? null, limit: balance?.limit ?? null }
    } else serviceImages = { model: image.model, kind: 'free' }
  }
  return json(200, {
    crm_mode: ctx.mode,
    service: plan.kind === 'own' ? null : { ...await widgetQuota(ctx.db, site.customerId, true), quota_mode: plan.kind, data },
    connections: saved.text.map(row => ({ id: row.id, name: row.name, model: row.model })),
    images: { service: serviceImages, connection: Boolean(saved.image) },
    research: (await researchAccess(ctx.db, ctx.mode, site.customerId)).available,
  })
}

const httpsUrl = z.string().trim().min(1).max(500)
const widgetWriting = writingFields.extend({
  /** Key riêng đã lưu trong CRM. */
  connection_id: z.uuid().optional(),
  /** Key tạo ảnh website gửi kèm (apiImageLocal), dùng cùng key viết của website. */
  image_base_url: httpsUrl.optional(),
  image_api_key: z.string().trim().min(1).max(2048).regex(/^[^\r\n\u0000]+$/).optional(),
  /** Nguồn ảnh biên tập viên chọn: API của công ty, key ảnh lưu trong CRM, hoặc apiImageLocal của website. */
  image_source: z.enum(['service', 'connection', 'web']).optional(),
}).strict()

async function widgetCreate(ctx: PublicContext, request: PublicRequest, site: WidgetSite) {
  await widgetLimit(ctx, request, site, 'write', 12)
  const { connection_id, image_base_url, image_api_key, image_source, ...writing } = widgetWriting.parse(readBody(request, widgetBodyLimit))
  const saved = connection_id || image_source === 'connection' ? await savedConnections(ctx, site.customerId) : null
  let connection: SiteWriteOptions['widgetConnection']
  if (connection_id) {
    const row = saved!.text.find(item => item.id === connection_id)
    if (!row) throw new ApiError(403, 'widget_key_forbidden', 'API key trong CRM đã thay đổi. Mở lại widget để cập nhật.')
    connection = { id: row.id, sealed: row.connection_encrypted, model: row.model }
  }
  const imageSource = writing.generate_images ? image_source ?? (image_api_key ? 'web' : 'service') : undefined
  if ((image_base_url || image_api_key) && imageSource !== 'web') throw new ApiError(400, 'connection_conflict', 'Chỉ gửi key tạo ảnh khi chọn ảnh bằng key của website.')
  let ownImage: SiteWriteOptions['ownImage']
  if (imageSource === 'web') ownImage = { ...sealWebImage(writing, image_base_url, image_api_key, ctx.encryptionKey), id: digest(`web:${image_api_key}`) }
  if (imageSource === 'connection') {
    if (!saved!.image) throw new ApiError(403, 'widget_key_forbidden', 'Khách hàng chưa có API key tạo ảnh trong CRM. Mở lại widget để cập nhật.')
    ownImage = { sealed: saved!.image.connection_encrypted, model: saved!.image.model, id: saved!.image.id }
  }
  const created = await createSiteJob(ctx, writing, {
    site, clientRequestId: requestId(request), mode: 'preview', widgetOrigin: site.origin,
    ...(connection ? { widgetConnection: connection } : {}), ...(ownImage ? { ownImage } : {}),
    ...(imageSource === 'service' ? { serviceImages: true } : {}),
    guard: tx => lockSite(tx, site).then(() => undefined),
  })
  return json(202, await summaryOf(ctx, created.jobId))
}

/** Widget chỉ đọc bản xem trước nó đã tạo từ đúng Origin. */
async function widgetJob(ctx: PublicContext, request: PublicRequest, site: WidgetSite, jobId: string) {
  await widgetLimit(ctx, request, site, 'read', 120)
  return siteJob(ctx, site, jobId, query => query.where('j.mode', '=', 'preview').where('j.widget_origin', '=', site.origin))
}

async function handleWidget(ctx: PublicContext, request: PublicRequest, rest: string[]): Promise<PublicResponse> {
  const [first, jobId, third, ...extra] = rest
  if (extra.length) throw apiNotFound()
  const isPreviews = first === 'previews'
  if (request.method === 'OPTIONS') {
    if (first === 'models' && !jobId) return widgetPreflight(request, 'GET')
    if (isPreviews && !jobId) return widgetPreflight(request, 'POST')
    if (isPreviews && jobId && (!third || third === 'result')) return widgetPreflight(request, 'GET')
    throw apiNotFound()
  }
  let site: WidgetSite
  try { site = await widgetSite(ctx, request) } catch (error) {
    // Chưa biết website: vẫn trả CORS để widget đọc được lỗi token hoặc origin.
    const origin = request.headers.get('origin')
    const response = errorResponse(error)
    return origin ? { ...response, headers: { ...response.headers, 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' } } : response
  }
  const cors = { 'Access-Control-Allow-Origin': site.origin, Vary: 'Origin', 'Cache-Control': 'no-store', 'Cross-Origin-Resource-Policy': 'cross-origin' }
  const respond = (response: PublicResponse) => ({ ...response, headers: { ...cors, ...response.headers } })
  try {
    if (first === 'models' && !jobId && request.method === 'GET') return respond(await widgetModels(ctx, request, site))
    if (isPreviews && !jobId && request.method === 'POST') return respond(await widgetCreate(ctx, request, site))
    if (isPreviews && jobId && !third && request.method === 'GET') {
      const row = await widgetJob(ctx, request, site, jobId)
      return respond(json(200, await jobStatus(ctx.db, row, { deliveryStatus: null, widget: true })))
    }
    if (isPreviews && jobId && third === 'result' && request.method === 'GET') {
      const result = await jobResult(ctx, await widgetJob(ctx, request, site, jobId), { images: true })
      return respond(json(result.status, result.body))
    }
    throw apiNotFound()
  } catch (error) {
    return respond(errorResponse(error))
  }
}

// ---------------------------------------------------------------------------
// Định tuyến
// ---------------------------------------------------------------------------

export async function handlePublic(ctx: PublicContext, request: PublicRequest): Promise<PublicResponse> {
  try {
    const path = request.target.split('?')[0]!
    const parts = path.split('/').slice(1)
    // Không gộp hay bỏ qua đoạn rỗng: /v1/models/ là đường dẫn khác /v1/models (như bản cũ).
    if (parts[0] !== 'v1' || parts.some(part => !part)) throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn.')
    const [, a, b, c, d, ...rest] = parts
    const method = request.method
    if (a === 'widget' && b) return await handleWidget(ctx, request, [b, c, d, ...rest].filter((part): part is string => part !== undefined))
    if (rest.length || d !== undefined) throw apiNotFound()
    if (a === 'article-jobs' && !b && method === 'POST') return await createArticleJob(ctx, request)
    if (a === 'article-jobs' && b && !c && method === 'GET') return await getArticleJob(ctx, request, b)
    if (a === 'article-jobs' && b && c === 'result' && method === 'GET') return await getArticleResult(ctx, request, b)
    if (a === 'models' && !b && method === 'GET') return await listModels(ctx, request)
    if (a === 'usage' && !b && method === 'GET') return await usage(ctx, request)
    if (a === 'articles' && !b && method === 'GET') return await listArticles(ctx, request)
    if (a === 'articles' && b && c === 'rewrites' && method === 'POST') return await createRewrite(ctx, request, b)
    if (a === 'schedules' && !b && method === 'GET') return await listSchedules(ctx, request)
    if (a === 'schedules' && b && !c && method === 'PATCH') return await patchSchedule(ctx, request, b)
    if (a === 'schedules' && b && !c && method === 'DELETE') return await deleteSchedule(ctx, request, b)
    if (a === 'site-content' && !b && method === 'POST') return await pushSiteContent(ctx, request)
    if (a === 'site-content' && !b && method === 'GET') return await listSiteContent(ctx, request)
    if (a === 'site-content' && b && !c && method === 'DELETE') return await deleteSiteContent(ctx, request, decodeURIComponent(b))
    throw new ApiError(404, 'NOT_FOUND', 'Không tìm thấy đường dẫn.')
  } catch (error) {
    return errorResponse(error)
  }
}

/** Dùng cho Next.js route handler: chuyển PublicResponse thành Response. */
export function toResponse(response: PublicResponse): Response {
  const headers = new Headers(response.headers)
  if (response.body === undefined) return new Response(null, { status: response.status, headers })
  headers.set('Content-Type', 'application/json; charset=utf-8')
  return new Response(JSON.stringify(response.body), { status: response.status, headers })
}

