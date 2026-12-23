import 'server-only'
import { notFound } from 'next/navigation'
import {
  availableModels, canUse, creditHoldsByImages, creditQuote, maxInlineImages, customerBalance, evaluateSeo, getDelivery, getJob,
  jobReportCostVnd, listConnections, readyMaxAttempts, deliverySettings, imageCreditHold, imageHolds, maxImageRegenerations, modelAllowed, customerAccess, ownProviderCode, listJobs, mediaPrefix, runtimeSettings, sanitizeArticleContent,
  imageInArticle, mediaUrl, storedImageName, startOfVietnamDay, UserError, customerImageGrant, imageBalance, researchAccess,
  type Actor, type JobStatus, type DeliveryStatus, type Outline, type ResearchReview,
} from '@crm/core'
import { sql, type Database } from '@crm/db'
import { isDay, shiftDay, value, type Params } from '@/components/articles/format'
import { runtime } from './runtime'
import { requirePage } from './session'

export async function articleContext(feature: 'articles' | 'calendar' | 'overview' = 'articles') {
  const { session, env } = await requirePage(feature)
  if (session.role === 'customer' && !session.customerId) notFound()
  const { db } = await runtime()
  const actor: Actor = { mode: env.mode, role: session.role, customerId: session.customerId }
  const companyAdmin = canUse(env.mode, session.role, 'customers')
  return { db, actor, env, session, companyAdmin }
}

export type Context = Awaited<ReturnType<typeof articleContext>>

const webhook = sql<number>`(s.webhook_url is not null and s.webhook_url <> '' and s.webhook_secret_encrypted is not null)`

export async function readScope({ db, actor, companyAdmin }: Context) {
  let sites = db.selectFrom('sites as s').select(['s.id', 's.domain', 's.customer_id', webhook.as('webhook')])
  if (actor.customerId) sites = sites.where('s.customer_id', '=', actor.customerId)
  const [customers, choices] = await Promise.all([
    companyAdmin ? db.selectFrom('customers').select(['id', 'name']).orderBy('name').execute() : [],
    sites.orderBy('s.domain').execute(),
  ])
  return { customers, sites: choices.map(site => ({ ...site, webhook: Number(site.webhook) === 1 })), companyAdmin }
}
export type Scope = Awaited<ReturnType<typeof readScope>>

export function siteIds(params: Params) {
  const ids = params.site ?? []
  return (Array.isArray(ids) ? ids : [ids]).filter(Boolean).slice(0, 100)
}

// Mỗi yêu cầu chỉ có một dòng, kể cả khi website nhận thêm thông báo lỗi.
export function jobQuery({ db, actor, companyAdmin }: Context, params: Params) {
  if (actor.role === 'customer' && !actor.customerId) notFound()
  let query = db.selectFrom('jobs as j')
    .innerJoin('sites as s', 's.id', 'j.site_id')
    .innerJoin('customers as c', 'c.id', 'j.customer_id')
    .leftJoin('deliveries as d', join => join.onRef('d.job_id', '=', 'j.id').on('d.event', '=', 'article.ready'))
  const customer = actor.customerId || (companyAdmin && value(params.customer))
  if (customer) query = query.where('j.customer_id', '=', customer)
  const sites = siteIds(params)
  if (sites.length) query = query.where('j.site_id', 'in', sites)
  return query
}

export const commonColumns = [
  'j.id', 'j.site_id', 'j.keyword', 'j.status', 'j.writing_stage', 'j.created_at', 'j.scheduled_at', 'j.started_at',
  'j.completed_at', 'j.publication_canceled_at', 'j.delivery_history_removed_at', 'j.lease_expires_at', 'j.cancel_requested_at', 's.domain', 'd.status as delivery', 'd.id_post',
] as const

export const failedWrite = sql<boolean>`j.status = 'failed' and not exists (
  select 1 from jobs retry where retry.retry_of_job_id = j.id and retry.customer_id = j.customer_id and retry.status <> 'canceled')`
export const failedDelivery = sql<boolean>`d.status = 'failed' and j.status = 'ready' and j.publication_canceled_at is null`
export const pendingCredit = sql<boolean>`exists (select 1 from quota_reservations r where r.job_id = j.id and r.status = 'reserved' and r.pending_reason is not null)`
export const missingCost = sql<boolean>`exists (select 1 from ai_calls a where a.job_id = j.id and a.key_mode = 'service' and a.cost_source = 'pending')`
export const recovery = (now: Date) => sql<boolean>`((j.status = 'writing' and j.lease_expires_at <= ${now}) or (d.status = 'sending' and d.lease_expires_at <= ${now}))`
export const running = (now: Date) => sql<boolean>`((j.status = 'writing' and j.lease_expires_at > ${now}) or (d.status = 'sending' and d.lease_expires_at > ${now}))`
export const activeJob = (row: { status: JobStatus, delivery: DeliveryStatus | null }) =>
  row.status === 'writing' || row.status === 'queued' || row.delivery === 'sending' || row.delivery === 'pending'

function filtered(ctx: Context, params: Params) {
  const search = value(params.q).replace(/^#/, '').slice(0, 500)
  const from = value(params.from)
  const to = value(params.to)
  const write = value(params.write) as JobStatus
  const send = value(params.delivery) as DeliveryStatus | 'none'
  const source = value(params.source)
  let query = jobQuery(ctx, params)
  // Cột mã (id, client_request_id) là ASCII: so sánh với chuỗi có dấu tiếng Việt sẽ lỗi collation, nên chỉ tìm theo mã khi từ khóa là ASCII.
  const ascii = /^[\x20-\x7e]*$/.test(search)
  if (search) query = query.where(eb => eb.or([
    sql<boolean>`locate(${search}, j.keyword) > 0`,
    ...(ascii ? [sql<boolean>`locate(${search.toLowerCase()}, j.id) > 0`, sql<boolean>`locate(${search.toLowerCase()}, j.client_request_id) > 0`] : []),
    sql<boolean>`exists (select 1 from articles a where a.job_id = j.id and locate(${search}, a.title) > 0)`,
    sql<boolean>`locate(${search}, s.domain) > 0`, ...(ctx.companyAdmin ? [sql<boolean>`locate(${search}, c.name) > 0`] : []),
  ]))
  if (isDay(from)) query = query.where(sql<boolean>`coalesce(j.scheduled_at, j.created_at) >= ${startOfVietnamDay(from)}`)
  if (isDay(to)) query = query.where(sql<boolean>`coalesce(j.scheduled_at, j.created_at) < ${startOfVietnamDay(shiftDay(to, 1))}`)
  if (write) query = query.where('j.status', '=', write)
  if (send === 'none') query = query.where('d.id', 'is', null).where('j.delivery_history_removed_at', 'is', null).where('j.publication_canceled_at', 'is', null)
  else if (send) query = query.where('d.status', '=', send)
  if (source === 'translation') query = query.where('j.is_translation', '=', 1)
  if (source === 'rewrite') query = query.where(eb => eb.or([eb('j.mode', '=', 'rewrite'), eb('j.retry_of_job_id', 'is not', null)]))
  if (source === 'preview' || source === 'scheduled') query = query.where('j.mode', '=', source).where('j.is_translation', '=', 0).where('j.retry_of_job_id', 'is', null)
  return query
}

export const pageSize = 20

function rowsQuery(query: ReturnType<typeof jobQuery>, ctx: Context) {
  return query.leftJoin('quota_reservations as r', join => join.onRef('r.job_id', '=', 'j.id').on('r.charge_key', '=', 'article'))
    .leftJoin('quota_reservations as ir', join => join.onRef('ir.job_id', '=', 'j.id').on('ir.charge_key', '=', 'images'))
    .leftJoin('articles as article', join => join.onRef('article.job_id', '=', 'j.id').on('j.status', '=', 'ready'))
    .leftJoin('article_images as i', join => join.onRef('i.job_id', '=', 'article.job_id').on('i.slot', '=', 0))
    .leftJoin('media_files as m', join => join.onRef('m.id', '=', 'i.media_id').on('m.mime_type', '=', 'image/webp'))
    .select([...commonColumns, 'j.group_id', 'j.mode', 'j.locale', 'j.is_translation', 'j.translation_of_job_id',
      'article.title as articleTitle', 'article.seo_score as seoScore', 'i.status as coverStatus', 'm.id as coverId', 'm.file_path as coverPath',
      'j.retry_of_job_id', 'j.error_message', 'j.model_code', 'j.key_mode', 'j.auto_deliver', 'j.publish_at', 'j.generate_images',
      'd.error_message as deliveryError', 'd.attempt_count as attempts', 'd.http_status', 'r.amount', 'r.quota_mode', 'r.status as quotaStatus',
      'j.image_provider_code', 'ir.amount as imageAmount', 'ir.status as imageQuotaStatus',
      sql<number>`coalesce(json_unquote(json_extract(article.seo_report, '$.reviewRequired')) = 'true', 0)`.as('needsReview'),
      sql<number>`coalesce(json_unquote(json_extract(article.seo_report, '$.autoDeliveryHeld')) = 'true', 0)`.as('autoHeld'),
      webhook.as('webhook'), pendingCredit.as('unsettled'),
      sql<number | null>`(select ji.refresh from job_inputs ji where ji.job_id = j.id)`.as('refresh'),
      ctx.companyAdmin ? 'c.name as customer' : sql<null>`null`.as('customer'),
    ]).orderBy('j.created_at', 'desc').orderBy('j.id', 'desc')
}

type RawRow = Awaited<ReturnType<ReturnType<typeof rowsQuery>['executeTakeFirstOrThrow']>>

function articleRow({ coverId, coverPath, coverStatus, ...row }: RawRow) {
  const filename = coverId && coverPath && coverStatus && imageInArticle({ mediaId: coverId, status: coverStatus })
    ? storedImageName(coverId, coverPath) : null
  return {
    ...row, coverUrl: filename ? mediaUrl('', filename) : null,
    unsettled: Number(row.unsettled) === 1, webhook: Number(row.webhook) === 1,
    needsReview: Number(row.needsReview) === 1, autoHeld: Number(row.autoHeld) === 1,
  }
}

// Cộng chi phí theo lô rồi mới làm tròn như jobCostVnd.
export const costVnd = sql<string>`sum(cast(json_unquote(json_extract(pricing_snapshot, '$.vndExact')) as decimal(36,12)))`

async function costs(db: Database, ids: string[]) {
  if (!ids.length) return new Map<string, number | null>()
  const rows = await db.selectFrom('ai_calls').select(['job_id', costVnd.as('total'),
    sql<number>`sum(if(cost_source = 'provider', 0, 1))`.as('unknown')])
    .where('job_id', 'in', ids).where('key_mode', '=', 'service').groupBy('job_id').execute()
  return new Map(rows.map(row => [row.job_id, Number(row.unknown) ? null : Math.round(Number(row.total))]))
}

export async function readArticles(ctx: Context, params: Params, now: Date) {
  const base = filtered(ctx, params)
  const flags = {
    running: running(now), failed: failedWrite, delivery: failedDelivery,
    scheduled: sql<boolean>`j.status = 'scheduled'`, errors: sql<boolean>`((${failedWrite}) or (${failedDelivery}))`,
    overdue: sql<boolean>`j.status = 'scheduled' and j.scheduled_at < ${now}`,
    recovery: recovery(now), credit: pendingCredit, cost: missingCost,
  }
  const status = value(params.status)
  const grouped = value(params.group) === '1'
  const flag = Object.hasOwn(flags, status) && (ctx.companyAdmin || !['credit', 'cost'].includes(status))
    ? flags[status as keyof typeof flags] : null
  const query = flag ? base.where(flag) : base
  const [counts, totalRow, scope, balance] = await Promise.all([
    base.select([sql<number>`count(if(${flags.running},1,null))`.as('running'),
      sql<number>`count(if(${failedWrite},1,null))`.as('failed'), sql<number>`count(if(${failedDelivery},1,null))`.as('delivery'),
      sql<number>`count(if(${flags.scheduled},1,null))`.as('scheduled')]).executeTakeFirstOrThrow(),
    query.select((grouped ? sql<number>`count(distinct j.group_id)` : sql<number>`count(*)`).as('n')).executeTakeFirstOrThrow(),
    readScope(ctx), ctx.actor.customerId ? customerBalance(ctx.db, ctx.actor.customerId) : null,
  ])
  const total = Number(totalRow.n)
  const page = Math.max(1, Math.min(Math.ceil(total / pageSize), Math.trunc(Number(value(params.page))) || 1))
  const offset = (page - 1) * pageSize
  const groups = grouped ? await query.select(['j.group_id', sql<Date>`max(j.created_at)`.as('latest')])
    .groupBy('j.group_id').orderBy('latest', 'desc').orderBy('j.group_id').limit(pageSize).offset(offset).execute() : []
  const groupIds = groups.map(g => g.group_id)
  const simple = !grouped && page === 1 && !Object.keys(params).some(key => key !== 'page' && value(params[key]))
  const first = simple ? await listJobs(ctx.db, ctx.actor, { limit: pageSize }) : null
  const rows = !total ? [] : grouped
    ? await rowsQuery(jobQuery(ctx, {}).where('j.group_id', 'in', groupIds), ctx).execute()
    : first?.items.length ? await rowsQuery(query.where('j.id', 'in', first.items.map(j => j.id)), ctx).execute()
    : await rowsQuery(query, ctx).limit(pageSize).offset(offset).execute()
  const [amounts, versions] = await Promise.all([
    ctx.companyAdmin ? costs(ctx.db, rows.map(r => r.id)) : new Map<string, number>(),
    rows.length ? jobQuery(ctx, {}).select(['j.group_id', 'j.locale']).distinct()
      .where('j.group_id', 'in', [...new Set(rows.map(r => r.group_id))]).execute() : [],
  ])
  const articles = rows.map(row => ({ ...articleRow(row), cost: amounts.get(row.id),
    languages: versions.filter(v => v.group_id === row.group_id && v.locale !== row.locale).map(v => v.locale) }))
  return { scope, counts, articles, groupIds, total, page, balance }
}
export type ArticleRow = Awaited<ReturnType<typeof readArticles>>['articles'][number]

export async function readArticle(ctx: Context, id: string) {
  const { db, actor, env } = ctx
  const baseUrl = env.publicUrl.toString()
  const job = await getJob(db, actor, id, baseUrl).catch(error => {
    if (error instanceof UserError && error.code === 'not_found') notFound()
    throw error
  })
  const row = articleRow(await rowsQuery(jobQuery(ctx, {}).where('j.id', '=', job.id), ctx).executeTakeFirstOrThrow())
  const [versions, progress, saved, deliveries, calls, input, cost] = await Promise.all([
    jobQuery(ctx, {}).select(['j.id', 'j.locale', 'j.status', 'j.created_at']).where('j.group_id', '=', row.group_id)
      .orderBy('j.created_at', 'desc').orderBy('j.id', 'desc').execute(),
    db.selectFrom('job_progress').select(['outline', 'research_review']).where('job_id', '=', job.id).executeTakeFirst(),
    db.selectFrom('articles').select(['internal_link_report']).where('job_id', '=', job.id).executeTakeFirst(),
    Promise.all(job.deliveries.map(d => getDelivery(db, actor, d.id))),
    db.selectFrom('ai_calls').select(['stage', 'status', 'model_code', 'requested_at', 'finished_at', 'input_tokens', 'output_tokens', 'error_message', 'key_mode',
      ctx.companyAdmin ? 'cost_source' : sql<null>`null`.as('cost_source'),
      ctx.companyAdmin ? sql<string>`json_unquote(json_extract(pricing_snapshot, '$.vndExact'))`.as('amount') : sql<null>`null`.as('amount'),
    ]).where('job_id', '=', job.id).orderBy('requested_at').execute(),
    row.is_translation ? db.selectFrom('job_inputs').select('translation_source').where('job_id', '=', job.id).executeTakeFirst() : null,
    ctx.companyAdmin ? jobReportCostVnd(db, job.id) : null,
  ])
  const [request, site, acknowledged, sending, holds] = await Promise.all([
    db.selectFrom('jobs').select(['client_request_id', 'image_model_code', 'image_provider_code', 'image_cover', 'inline_images', 'customer_id', 'use_extra_credits'])
      .where('id', '=', job.id).executeTakeFirstOrThrow(),
    db.selectFrom('sites').select('webhook_url').where('id', '=', job.siteId).executeTakeFirst(),
    db.selectFrom('deliveries').select(['id', 'acknowledged_at']).where('job_id', '=', job.id).execute(),
    deliverySettings(db),
    job.generateImages ? imageHolds(db, job.id) : {},
  ])
  // Nút "Đóng lại logo, khung": website đang đóng ảnh, hoặc bài có ảnh đã đóng (để trả về bản gốc khi website tắt đóng ảnh).
  const stampable = job.status === 'ready' && job.images.some(image => image.mediaId && image.status === 'ready')
  const canRestamp = stampable && Boolean(
    await db.selectFrom('site_image_overlays').select('site_id').where('site_id', '=', job.siteId)
      .where(eb => eb.or([eb('cover_mode', '<>', 'none'), eb('inline_mode', '<>', 'none')])).executeTakeFirst()
    ?? await db.selectFrom('article_images as i').innerJoin('media_files as m', 'm.id', 'i.media_id').select('i.id')
      .where('i.job_id', '=', job.id).where('i.status', '=', 'ready').where('m.original_path', 'is not', null).executeTakeFirst())
  // Gói Credit: mức giữ cho một lần tạo lại ảnh, để hiện trước khi bấm.
  let imageQuote: string | null = null
  if (job.generateImages && request.image_model_code && request.image_provider_code !== ownProviderCode) {
    const { plan } = await customerAccess(db, actor.mode, request.customer_id, new Date())
    if (plan.kind === 'credits') imageQuote = await imageCreditHold(db, { imageModel: request.image_model_code })
      .then(hold => hold.amount, () => null)
  }
  const article = job.article
  const outline = (progress?.outline as unknown as { outline?: Outline } | null)?.outline
  const research = progress?.research_review as unknown as ResearchReview | null
  // Dùng bài ghép hiện tại để báo cáo cả ảnh đã sửa và các bài chưa có báo cáo AEO, GEO.
  const seo = article ? evaluateSeo(article, {
    keyword: job.keyword, siteUrl: 'https://' + row.domain, locale: job.locale, targetWords: job.targetWords,
    outline, research, coverAlt: article.Image?.Alt,
  }) : null
  // Nhãn trạng thái và hộp xác nhận gửi dùng cùng kết quả với thẻ Biên tập, kể cả khi mở bài cũ.
  if (seo && job.status === 'ready') {
    row.needsReview = seo.reviewRequired || row.autoHeld
    row.seoScore = seo.score
  }
  const html = article ? sanitizeArticleContent(article.Content, { mediaPrefix: mediaPrefix(baseUrl) }) : ''
  const links = saved?.internal_link_report as { candidates: number, catalog?: 'unsynced' | 'matched' | 'no_match', used: string[], items?: { title: string, url: string }[] } | null
  const parent = input?.translation_source as { Content?: string } | null
  const original = parent?.Content ? sanitizeArticleContent(parent.Content) : null
  const extra = {
    clientRequestId: request.client_request_id, imageModel: request.image_model_code, customerId: request.customer_id,
    imageCover: Number(request.image_cover) === 1, inlineImages: Number(request.inline_images),
    webhookUrl: site?.webhook_url ?? null, readyMaxAttempts, retryMinutes: sending.retryMinutes,
    acknowledged: Object.fromEntries(acknowledged.map(d => [d.id, d.acknowledged_at])) as Record<string, Date | null>,
    /** Người viết đã chọn không dùng Credit mua thêm cho bài này. */
    planCreditsOnly: request.use_extra_credits === 0,
    imageHolds: holds as Record<string, string>, imageQuote, maxImageRegenerations, ownImages: request.image_provider_code === ownProviderCode, canRestamp,
    imageCounts: Object.fromEntries((await db.selectFrom('article_images').select(['id', 'regenerate_count']).where('job_id', '=', job.id).execute())
      .map(row => [row.id, row.regenerate_count])) as Record<string, number>,
  }
  return { job, row, versions, deliveries, calls, seo, html, outline, research, links, original, cost, extra }
}
export type ArticleDetail = Awaited<ReturnType<typeof readArticle>>

export async function writerOptions(ctx: Context, customer: string, at: Date, words = 1200, model = '') {
  const { db, actor } = ctx
  const id = actor.customerId || customer
  const company = actor.mode === 'company'
  if (!id || (!ctx.companyAdmin && actor.customerId && actor.customerId !== customer)) throw new UserError('not_found', 'Chọn khách hàng.')
  const [balance, grant, connections, providers, text, images, research, imageQuota] = await Promise.all([
    company ? customerBalance(db, id, at) : null,
    customerImageGrant(db, actor.mode, id, at),
    actor.customerId ? listConnections(db, actor.customerId) : [],
    db.selectFrom('ai_providers').select(['code', 'display_name']).where('enabled', '=', 1).execute(),
    availableModels(db, 'text'), availableModels(db, 'image'), researchAccess(db, actor.mode, id),
    imageBalance(db, actor.mode, id, at),
  ])
  const plan = balance?.plan
  const names = new Map(providers.map(p => [p.code, p.display_name]))
  const models = await Promise.all(text.filter(m => !plan || (plan.kind !== 'own' && modelAllowed(plan, m))).map(async m => ({
    code: m.code, label: m.name, provider: names.get(m.providerCode),
    quote: plan?.kind === 'credits' ? await creditQuote(db, { maxLength: plan.maxLength, textModel: m.code }) : null,
  })))
  const selected = models.find(m => m.code === model) ?? models.find(m => plan?.kind !== 'credits' || m.quote) ?? models[0]
  // Ảnh bằng API của công ty: theo quyền ảnh của khách (gói Credit trừ theo giá Credit của model ảnh, gói khác theo số ảnh/tháng).
  const imageModels = await Promise.all((grant.kind !== 'none' ? images.filter(m => !plan || modelAllowed(plan, m)) : []).map(async m => {
    const priced = grant.kind !== 'credits' || m.creditPrice !== null
    // holds[i]: tổng Credit giữ khi viết bằng hạn mức kèm i + 1 ảnh. imageHolds[i]: chỉ Credit của i + 1 ảnh (bài viết bằng key riêng).
    const holds = plan?.kind === 'credits' && selected?.quote && priced
      ? await creditHoldsByImages(db, { maxLength: plan.maxLength, textModel: selected.code, imageModel: m.code, words }) : null
    const imageHolds = plan?.kind === 'credits' && priced
      ? await Promise.all(Array.from({ length: maxInlineImages + 1 }, async (_, i) =>
        Number((await imageCreditHold(db, { imageModel: m.code, images: i + 1 })).amount))) : null
    return { code: m.code, label: m.name, provider: names.get(m.providerCode), priced, holds, imageHolds }
  }))
  return {
    customer: id, balance, models, imageModels, maxInlineImages, model: selected?.code ?? '', research: research.available,
    imageQuota: imageQuota ? { remaining: imageQuota.remaining, limit: imageQuota.limit, monthly: imageQuota.monthly } : null,
    keys: connections.filter(c => c.purpose === 'text').map(({ id, name, model, isDefault }) => ({ id, name, model, isDefault })),
    ownImage: connections.find(c => c.purpose === 'image' && c.isDefault)?.model,
  }
}
export type WriterOptions = Awaited<ReturnType<typeof writerOptions>>
