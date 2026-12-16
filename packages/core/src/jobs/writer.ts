import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import { unseal } from '../crypto.ts'
import { chatJson, generateImage, ProviderError, type ChatResult, type Connection, type TokenUsage } from '../ai/openai.ts'
import { costColumns, currentPrice, type Usage } from '../ai/pricing.ts'
import { providerBusy } from '../ai/providers.ts'
import type { FetchPolicy, Resolver } from '../ai/public-fetch.ts'
import { finishArticleQuota, finishImageQuota, seoPasses, settleCredits } from '../customers/quota.ts'
import { MediaError, storeImage } from '../media/media.ts'
import { selectLinkCandidates } from '../sites/catalog.ts'
import { cleanArticle, InvalidArticle, linksOf, sameLinks } from '../writing/article.ts'
import {
  articleTask, needsRomanizedSlug, normalizeImagePlans, normalizeOutline, outlineTask, parseGeneratedJson, repairTask, translationTask,
  type Article, type ImagePlan, type Outline, type Task, type WritingInput,
} from '../writing/prompts.ts'
import { researchWith, type ResearchReview } from '../writing/research.ts'
import { evaluateSeo, SEO_LIMITS, slugify, type SeoFinding, type SeoReport } from '../writing/seo.ts'
import { runtimeSettings, type RuntimeSettings } from '../settings/runtime.ts'
import { finishCanceled, ownProviderCode } from './create.ts'
import { jobCostVnd } from './cost.ts'
import { researchChoices } from '../customers/research.ts'
import { crmMode } from '../system.ts'
import { clearOwnImageKey, imageChargeKey } from './images.ts'

/**
 * Worker viết bài: nhận việc, lập dàn ý, viết, kiểm tra và sửa SEO, tạo ảnh, hoàn tất.
 * Mỗi bước lưu kết quả để lần thử sau dùng lại. Không gọi AI trong transaction.
 */

export interface WriterContext {
  db: Database
  encryptionKey: Buffer
  mediaDir: string
  /** Nhà cung cấp do quản trị thêm: theo AI_ALLOW_PRIVATE_NETWORK. */
  policy: FetchPolicy
  /** Key riêng của khách: mặc định luôn chặn mạng nội bộ. Chỉ test mới đặt khác. */
  customerPolicy?: FetchPolicy
  /** Tải ảnh từ url nhà cung cấp trả về: mặc định chỉ HTTPS công khai. */
  downloadPolicy?: FetchPolicy
  resolve?: Resolver
  leaseMs?: number
  /** Chờ giữa các lần thử lại một ảnh. */
  imageRetryDelayMs?: number
  /** Chu kỳ kiểm tra yêu cầu "Dừng viết" khi bài đang viết. */
  cancelPollMs?: number
  /**
   * Nơi tìm nghiên cứu web (trang kết quả HTML của DuckDuckGo). Không đặt thì bỏ qua bước nghiên cứu,
   * như khi tắt trong Cài đặt. Worker luôn đặt.
   */
  /** Địa chỉ gọi của từng công cụ tìm kiếm (test thay bằng máy chủ giả). Không đặt: không nghiên cứu. */
  research?: { endpoint: string, tavilyEndpoint?: string, braveEndpoint?: string, policy?: FetchPolicy }
}

/** Mặc định của Cài đặt → Vận hành → Số lần thử viết. */
export const maxAttempts = 3
export const defaultLeaseMs = 10 * 60_000
/** Chờ trước lần thử thứ 2, thứ 3 và các lần sau. */
export const retryDelaysMs = [30_000, 120_000, 300_000] as const
export const imageAttempts = 3
export const defaultCancelPollMs = 2_000
const strict: FetchPolicy = { allowPrivate: false }

export class WriteError extends Error {
  override name = 'WriteError'
  readonly code: string
  readonly retryable: boolean
  constructor(code: string, message: string, retryable: boolean) {
    super(message)
    this.code = code
    this.retryable = retryable
  }
}

/** Worker khác đã nhận bài này (lease hết hạn). Dừng ngay, không ghi gì thêm. */
class LeaseLost extends Error { override name = 'LeaseLost' }
/** Khách bấm "Dừng viết". Hủy lần gọi AI đang chạy, chốt chi phí, chuyển bài sang Đã hủy. */
class Canceled extends Error { override name = 'Canceled' }

export interface Claim { jobId: string, leaseToken: string }
export type RunOutcome = 'ready' | 'queued' | 'failed' | 'canceled' | 'lost'

const retryableProvider = new Set(['timeout', 'unreachable', 'rate_limited', 'provider_error', 'bad_response', 'empty_reply', 'too_large'])
/** Lỗi xảy ra sau khi đã gửi yêu cầu: nhà cung cấp có thể đã tính tiền. */
const maybeCharged = new Set(['timeout', 'unreachable', 'bad_response', 'too_large'])

function classify(error: unknown): { code: string, message: string, retryable: boolean } {
  if (error instanceof WriteError) return { code: error.code, message: error.message, retryable: error.retryable }
  if (error instanceof ProviderError) {
    return { code: `ai_${error.code}`.slice(0, 80), message: `Lỗi khi gọi AI: ${error.message}`.slice(0, 1000), retryable: retryableProvider.has(error.code) }
  }
  if (error instanceof InvalidArticle) return { code: 'ai_invalid_article', message: error.message, retryable: true }
  return { code: 'internal_error', message: 'Lỗi hệ thống khi viết bài. Xem nhật ký worker.', retryable: true }
}

async function emit(db: Database | Tx, customerId: string, topic: 'job' | 'delivery', entityId: string) {
  await db.insertInto('realtime_events').values({ customer_id: customerId, topic, entity_id: entityId }).execute()
}

// ---------------------------------------------------------------------------
// Nhận việc
// ---------------------------------------------------------------------------

/**
 * Nhận một bài đến hạn (đang chờ hoặc đã tới giờ hẹn). SKIP LOCKED để nhiều worker không nhận trùng.
 * Bài dùng key của hệ thống chờ nếu nhà cung cấp đã đủ số bài viết cùng lúc.
 */
export async function claimJob(ctx: WriterContext, now = new Date()): Promise<Claim | null> {
  const leaseMs = ctx.leaseMs ?? defaultLeaseMs
  return withTransaction(ctx.db, async tx => {
    const rows = await tx.selectFrom('jobs').select(['id', 'customer_id', 'key_mode', 'provider_code'])
      .where('status', 'in', ['queued', 'scheduled']).where('available_at', '<=', now).where('cancel_requested_at', 'is', null)
      .orderBy('available_at').orderBy('id').limit(10).forUpdate().skipLocked().execute()
    const busy = new Map<string, boolean>()
    for (const row of rows) {
      if (row.key_mode === 'service') {
        if (!busy.has(row.provider_code)) {
          busy.set(row.provider_code, await providerBusy(tx, row.provider_code))
        }
        if (busy.get(row.provider_code)) continue
      }
      const leaseToken = randomUUID()
      await tx.updateTable('jobs').set(eb => ({
        status: 'writing', writing_stage: 'outline', lease_token: leaseToken, lease_expires_at: new Date(now.getTime() + leaseMs),
        attempt_count: eb('attempt_count', '+', 1), started_at: eb.fn.coalesce('started_at', eb.val(now)), error_code: null, error_message: null,
      })).where('id', '=', row.id).execute()
      await emit(tx, row.customer_id, 'job', row.id)
      return { jobId: row.id, leaseToken }
    }
    return null
  })
}

// ---------------------------------------------------------------------------
// Viết một bài
// ---------------------------------------------------------------------------

interface Target {
  connection: Connection
  /** Tên model gửi cho nhà cung cấp. */
  model: string
  imageSize: string | null
  policy: FetchPolicy
  keyMode: 'own' | 'service'
  providerCode: string
  modelCode: string
}

type Job = Awaited<ReturnType<typeof loadJob>>
async function loadJob(db: Database, jobId: string) {
  return db.selectFrom('jobs').selectAll().where('id', '=', jobId).executeTakeFirstOrThrow()
}

async function serviceTarget(ctx: WriterContext, modelCode: string): Promise<Target> {
  const row = await ctx.db.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
    .select(['m.upstream_model', 'm.enabled', 'm.image_size', 'm.provider_code', 'p.enabled as provider_enabled', 'p.base_url', 'p.api_key_encrypted'])
    .where('m.code', '=', modelCode).executeTakeFirst()
  if (!row || !row.enabled || !row.provider_enabled) {
    throw new WriteError('model_unavailable', `Model "${modelCode}" đã bị tắt hoặc xóa. Bật lại model hoặc viết lại bằng model khác.`, false)
  }
  return {
    connection: { baseUrl: row.base_url, apiKey: unseal(row.api_key_encrypted, ctx.encryptionKey) }, model: row.upstream_model,
    imageSize: row.image_size, policy: ctx.policy, keyMode: 'service', providerCode: row.provider_code, modelCode,
  }
}

function ownTarget(ctx: WriterContext, sealed: string | null, modelCode: string): Target {
  if (!sealed) throw new WriteError('connection_missing', 'Không còn API key riêng của bài này. Viết lại bài để chọn key.', false)
  const value = JSON.parse(unseal(sealed, ctx.encryptionKey)) as { baseUrl: string, apiKey: string, model: string, imageSize?: string | null }
  return {
    connection: { baseUrl: value.baseUrl, apiKey: value.apiKey }, model: value.model, imageSize: value.imageSize ?? null,
    policy: ctx.customerPolicy ?? strict, keyMode: 'own', providerCode: ownProviderCode, modelCode,
  }
}

interface StoredProgress { outline: Outline, images: ImagePlan[] }

export async function runJob(ctx: WriterContext, claim: Claim): Promise<{ outcome: RunOutcome, error?: unknown }> {
  const { db } = ctx
  const { jobId, leaseToken } = claim
  const leaseMs = ctx.leaseMs ?? defaultLeaseMs
  const controller = new AbortController()
  let job = await loadJob(db, jobId)
  if (job.status !== 'writing' || job.lease_token !== leaseToken) return { outcome: 'lost' }
  const settings = await runtimeSettings(db)

  /** Có yêu cầu dừng thì hủy lần gọi AI đang chạy. Trả về true khi đã dừng. */
  const checkCanceled = async () => {
    if (controller.signal.aborted) return true
    const row = await db.selectFrom('jobs').select('cancel_requested_at').where('id', '=', jobId).executeTakeFirst()
    if (!row?.cancel_requested_at) return false
    controller.abort(new Canceled())
    return true
  }
  const renew = async (stage?: NonNullable<Job['writing_stage']>) => {
    // Kiểm tra trước mỗi bước và mỗi ảnh: đã có yêu cầu dừng thì không gọi AI thêm.
    if (await checkCanceled()) throw controller.signal.reason
    const result = await db.updateTable('jobs').set({ lease_expires_at: new Date(Date.now() + leaseMs), ...(stage ? { writing_stage: stage } : {}) })
      .where('id', '=', jobId).where('lease_token', '=', leaseToken).where('status', '=', 'writing').executeTakeFirst()
    if (!Number(result.numUpdatedRows)) {
      controller.abort(new LeaseLost())
      throw new LeaseLost()
    }
    if (stage) await emit(db, job.customer_id, 'job', jobId)
  }
  const heartbeat = setInterval(() => { renew().catch(() => undefined) }, Math.max(1_000, Math.floor(leaseMs / 3)))
  heartbeat.unref()
  const watch = setInterval(() => { checkCanceled().catch(() => undefined) }, ctx.cancelPollMs ?? defaultCancelPollMs)
  watch.unref()

  /** Ghi mỗi lần gọi AI vào ai_calls, kèm số token và chi phí (chỉ với key của hệ thống). */
  const recordCall = async <T extends { usage: TokenUsage | null, responseId?: string | null }>(
    stage: 'outline' | 'draft' | 'seo_repair' | 'image', target: Target, outputLimit: number | null,
    send: () => Promise<T>, describe?: (result: T) => Record<string, unknown>): Promise<T> => {
    const id = randomUUID()
    const requestedAt = new Date()
    await db.insertInto('ai_calls').values({
      id, customer_id: job.customer_id, site_id: job.site_id, job_id: jobId, stage, charge_key: 'article', status: 'running',
      key_mode: target.keyMode, provider_code: target.providerCode, model_code: target.modelCode, lease_token: leaseToken,
      output_limit: outputLimit, requested_at: requestedAt,
    }).execute()
    try {
      const result = await send()
      const usage: Usage | null = stage === 'image' ? { images: 1 } : result.usage
      await db.updateTable('ai_calls').set({
        status: 'succeeded', finished_at: new Date(),
        input_tokens: result.usage?.input ?? null, output_tokens: result.usage?.output ?? null,
        token_usage: result.usage ? JSON.stringify(result.usage) : null,
        ...(describe ? { generation: JSON.stringify(describe(result)) } : {}),
        ...(target.keyMode === 'service' ? costColumns(await currentPrice(db, target.modelCode, requestedAt), usage) : {}),
      }).where('id', '=', id).execute()
      return result
    } catch (error) {
      if (controller.signal.reason instanceof Canceled) {
        // Đã gửi yêu cầu nên nhà cung cấp có thể đã tính tiền: chờ đối soát chi phí.
        await db.updateTable('ai_calls').set({
          status: 'abandoned', finished_at: new Date(), error_code: 'canceled', error_message: 'Dừng theo yêu cầu.',
          ...(target.keyMode === 'service' ? { cost_source: 'pending' as const } : {}),
        }).where('id', '=', id).execute()
        throw controller.signal.reason
      }
      const code = error instanceof ProviderError ? error.code : 'error'
      await db.updateTable('ai_calls').set({
        status: 'failed', finished_at: new Date(), error_code: code.slice(0, 80),
        error_message: error instanceof Error ? error.message.slice(0, 1000) : null,
        ...(target.keyMode === 'service' ? maybeCharged.has(code) ? { cost_source: 'pending' as const } : { cost_usd: '0', cost_source: 'provider' as const } : {}),
      }).where('id', '=', id).execute()
      throw error
    }
  }

  // Thời gian chờ mỗi lần gọi AI theo Cài đặt → Vận hành.
  const timeoutSeconds = { outline: settings.outlineTimeoutSeconds, draft: settings.aiTimeoutSeconds, seo_repair: settings.seoRepairTimeoutSeconds }
  const chat = async (stage: 'outline' | 'draft' | 'seo_repair', target: Target, task: Task): Promise<ChatResult> =>
    recordCall(stage, target, task.maxTokens,
      () => chatJson(target.connection, target.model, { ...task, timeoutMs: timeoutSeconds[stage] * 1000 },
        { policy: target.policy, ...(ctx.resolve ? { resolve: ctx.resolve } : {}), signal: controller.signal }),
      result => ({ finishReason: result.finishReason, outputCharacters: result.text.length, latencyMs: result.latencyMs }))

  // 6. Hoàn tất: trừ hạn mức, tạo lệnh gửi webhook nếu bật tự gửi.
  const finish = async (): Promise<{ outcome: RunOutcome }> => {
    job = await loadJob(db, jobId)
    // Gói Credit: chi phí AI bằng key hệ thống (bài viết bằng key riêng thì chỉ có ảnh).
    const actualVnd = await jobCostVnd(db, jobId)
    const now = new Date()
    await withTransaction(db, async tx => {
      // Khóa dòng job: yêu cầu dừng ghi trước thì bài bị hủy; bài xong trước thì yêu cầu dừng bị từ chối.
      const current = await tx.selectFrom('jobs').select('cancel_requested_at').where('id', '=', jobId).forUpdate().executeTakeFirst()
      if (current?.cancel_requested_at) throw new Canceled()
      const done = await tx.updateTable('jobs').set({
        status: 'ready', writing_stage: null, lease_token: null, lease_expires_at: null, completed_at: now,
        connection_encrypted: null, image_connection_encrypted: null, error_code: null, error_message: null,
      }).where('id', '=', jobId).where('lease_token', '=', leaseToken).where('status', '=', 'writing').executeTakeFirst()
      if (!Number(done.numUpdatedRows)) throw new LeaseLost()
      if (job.quota_mode === 'articles') await finishArticleQuota(tx, jobId, 'used')
      await settleCredits(tx, jobId, actualVnd)
      // Hạn mức ảnh: trừ đúng số ảnh tạo được bằng API của công ty.
      if (job.generate_images && job.image_provider_code !== ownProviderCode) {
        const made = await tx.selectFrom('article_images').select(eb => eb.fn.countAll<number>().as('n')).where('job_id', '=', jobId).where('status', '=', 'ready').executeTakeFirstOrThrow()
        await finishImageQuota(tx, jobId, Number(made.n))
      }
      if (job.auto_deliver) await queueDelivery(tx, job, 'article.ready', now)
      await emit(tx, job.customer_id, 'job', jobId)
    })
    return { outcome: 'ready' }
  }

  try {
    const inputs = await db.selectFrom('job_inputs').select(['instructions', 'keyword_brief', 'exclude_content_ids', 'languages', 'translation_source']).where('job_id', '=', jobId).executeTakeFirst()
    const translationSource = inputs?.translation_source as Record<string, unknown> | null | undefined
    const site = await db.selectFrom('sites').select(['id', 'domain', 'catalog_synced_at']).where('id', '=', job.site_id).executeTakeFirstOrThrow()
    const source = job.source_job_id
      ? await db.selectFrom('articles').select(['title', 'summary', 'content']).where('job_id', '=', job.source_job_id).executeTakeFirst()
      : undefined
    const text = job.key_mode === 'service' ? await serviceTarget(ctx, job.model_code) : ownTarget(ctx, job.connection_encrypted, job.model_code)
    const input: WritingInput = {
      keyword: job.keyword, tone: job.tone, style: job.style, length: job.target_words, instructions: inputs?.instructions ?? null,
      keywordBrief: inputs?.keyword_brief as WritingInput['keywordBrief'],
      locale: job.locale, siteDomain: site.domain, generateImages: Boolean(job.generate_images),
      ...(job.generate_images ? { images: { cover: Boolean(job.image_cover), inline: job.inline_images } } : {}),
      source: source ? { Title: source.title, Desc: source.summary, Content: source.content } : null,
      languages: (inputs?.languages as WritingInput['languages']) ?? null,
    }
    if (translationSource) {
      await translate(ctx, job, input, translationSource, text, chat, renew)
      return await finish()
    }

    // 1. Nghiên cứu web (dùng lại kết quả lần thử trước). Lỗi thì viết tiếp không có nghiên cứu.
    const saved = await db.selectFrom('job_progress').select(['outline', 'research_review']).where('job_id', '=', jobId).executeTakeFirst()
    let research = saved?.research_review as ResearchReview | null | undefined
    if (!research && !saved?.outline) {
      research = await researchStep(ctx, job, settings, renew)
      const value = JSON.stringify(research)
      await db.insertInto('job_progress').values({ job_id: jobId, research_review: value }).onDuplicateKeyUpdate({ research_review: value }).execute()
    }
    input.research = research?.status === 'found' ? research.sources : null

    // 2. Dàn ý (dùng lại nếu lần thử trước đã có). AI trả sai thì dùng dàn ý dự phòng, không hủy bài.
    let progress = saved?.outline as StoredProgress | null | undefined
    if (!progress) {
      await renew('outline')
      const task = outlineTask(input)
      const result = await chat('outline', text, task)
      let parsed: unknown = null
      try { parsed = parseGeneratedJson(result.text) } catch { /* Dùng dàn ý dự phòng. */ }
      const outline = normalizeOutline(parsed, input)
      progress = { outline, images: input.generateImages ? normalizeImagePlans(parsed, outline, input.images) : [] }
      const value = progress
      await withTransaction(db, async tx => {
        await tx.insertInto('job_progress').values({ job_id: jobId, outline: JSON.stringify(value) })
          .onDuplicateKeyUpdate({ outline: JSON.stringify(value) }).execute()
        await tx.deleteFrom('article_images').where('job_id', '=', jobId).where('status', '=', 'pending').execute()
        for (const plan of value.images) {
          await tx.insertInto('article_images').values({
            id: randomUUID(), job_id: jobId, slot: plan.slot, section_index: plan.sectionIndex,
            prompt: plan.prompt, alt: plan.alt, caption: plan.caption, status: 'pending',
          }).execute()
        }
      })
    }
    const outline = progress.outline

    // 3. Viết bài (dùng lại bản nháp nếu đã có).
    let article = await loadArticle(db, jobId)
    if (!article) {
      await renew('draft')
      const excluded = Array.isArray(inputs?.exclude_content_ids) ? inputs.exclude_content_ids as string[] : []
      const candidates = site.catalog_synced_at
        ? await selectLinkCandidates(db, { siteId: site.id, domain: site.domain, keyword: job.keyword, context: outline.sections.map(s => s.heading).join(' '), excludeIds: excluded })
        : []
      const allowedLinks = new Set([...candidates.map(item => item.url), ...(source ? linksOf(source.content) : [])])
      const task = articleTask(input, outline, candidates.length ? candidates : null, progress.images)
      const result = await chat('draft', text, task)
      if (result.finishReason === 'length') {
        throw new WriteError('ai_truncated', 'AI dùng hết giới hạn token đầu ra trước khi viết xong bài. Token suy luận cũng tính vào giới hạn này.', true)
      }
      let parsed: unknown
      try { parsed = parseGeneratedJson(result.text) } catch {
        throw new WriteError('ai_invalid_json', 'AI trả JSON không hợp lệ hoặc chưa đóng đủ cấu trúc.', true)
      }
      article = cleanArticle(parsed, { allowedLinks })
      const used = linksOf(article.Content)
      await saveArticle(db, jobId, article, job.keyword, { internal_link_report: JSON.stringify({ candidates: candidates.length, used: [...new Set(used)], items: candidates.slice(0, 30).map(item => ({ title: item.title, url: item.url })) }) })
    }

    // 4. Kiểm tra SEO, sửa tối đa 2 lượt các cảnh báo sửa được. Sửa lỗi thì giữ bản nháp, không hủy bài.
    await renew('seo_check')
    const evaluate = (value: Article) => evaluateSeo(value, { keyword: job.keyword, locale: job.locale, siteUrl: site.domain, targetWords: job.target_words })
    let report: SeoReport = evaluate(article)
    const issuesOf = (value: SeoReport): SeoFinding[] => value.findings.filter(item => item.applicable && !item.passed && item.repairable && !item.advisory)
    let repairStatus: 'not_needed' | 'applied' | 'kept_draft' | 'skipped' = issuesOf(report).length ? 'kept_draft' : 'not_needed'
    for (let pass = 0; pass < seoPasses && issuesOf(report).length; pass += 1) {
      const { task, fields } = repairTask(input, article, issuesOf(report))
      if (!fields.length) break
      await renew('seo_repair')
      try {
        const result = await chat('seo_repair', text, task)
        if (result.finishReason === 'length') continue
        const patch = parseGeneratedJson(result.text) as Record<string, unknown>
        const allowed = Object.fromEntries(fields.filter(field => patch?.[field] !== undefined).map(field => [field, patch[field]]))
        const revised = cleanArticle({ ...article, ...allowed }, { allowedLinks: new Set(linksOf(article.Content)) })
        if (!sameLinks(article.Content, revised.Content)) revised.Content = article.Content
        const next = evaluate(revised)
        if (next.score > report.score) {
          article = revised
          report = next
          repairStatus = 'applied'
        }
      } catch (error) {
        if (controller.signal.aborted) throw controller.signal.reason
        if (error instanceof LeaseLost) throw error
        if (error instanceof ProviderError && !retryableProvider.has(error.code)) throw error
        repairStatus = repairStatus === 'applied' ? 'applied' : 'skipped'
        break
      }
    }
    await saveArticle(db, jobId, article, job.keyword, {
      seo_score: report.score, seo_report: JSON.stringify(report), seo_repair_status: repairStatus,
    })

    // 5. Tạo ảnh sau khi bài đã viết xong, để bài lỗi không tốn tiền ảnh. Ảnh lỗi không làm hỏng bài.
    if (job.generate_images) await generateImages(ctx, job, article.Slug, progress.images, renew, recordCall, controller.signal)

    return await finish()
  } catch (error) {
    if (error instanceof LeaseLost || controller.signal.reason instanceof LeaseLost) return { outcome: 'lost' }
    if (error instanceof Canceled || controller.signal.reason instanceof Canceled) return { outcome: await settleCanceled(ctx, jobId, leaseToken) }
    const outcome = await settleFailure(ctx, jobId, leaseToken, classify(error))
    return { outcome, error }
  } finally {
    clearInterval(heartbeat)
    clearInterval(watch)
  }
}

type Chat = (stage: 'outline' | 'draft' | 'seo_repair', target: Target, task: Task) => Promise<ChatResult>

/** Bài tắt nghiên cứu, Cài đặt tắt nghiên cứu hoặc worker không đặt nơi tìm: ghi "disabled" để lần thử sau không tìm lại. */
async function researchStep(ctx: WriterContext, job: Job, settings: RuntimeSettings, renew: (stage?: 'research') => Promise<void>): Promise<ResearchReview> {
  if (!job.use_research || !settings.researchEnabled || !ctx.research) {
    return { status: 'disabled', query: job.keyword, checkedAt: new Date().toISOString(), sources: [] }
  }
  await renew('research')
  const { endpoint, tavilyEndpoint, braveEndpoint, policy } = ctx.research
  const endpoints = { duckduckgo: endpoint, tavily: tavilyEndpoint, brave: braveEndpoint }
  // Key riêng của khách trước; key của công ty chỉ khi chế độ single hoặc công ty cho khách dùng.
  const choices = (await researchChoices(ctx.db, ctx.encryptionKey, await crmMode(ctx.db), job.customer_id))
    .map(choice => endpoints[choice.provider] ? { ...choice, endpoint: endpoints[choice.provider]! } : choice)
  if (!choices.length) return { status: 'disabled', query: job.keyword, checkedAt: new Date().toISOString(), sources: [] }
  return researchWith(job.keyword, choices, {
    locale: job.locale, timeoutMs: settings.researchTimeoutSeconds * 1000, maxResults: settings.researchMaxResults,
    ...(policy ? { policy } : {}), ...(ctx.resolve ? { resolve: ctx.resolve } : {}),
  })
}

/**
 * Bản dịch: dịch bản gốc website đã duyệt trong một lần gọi AI. Giữ nguyên liên kết của bản gốc,
 * không lập dàn ý, không sửa SEO tự động (chỉ chấm điểm).
 */
async function translate(ctx: WriterContext, job: Job, input: WritingInput, source: Record<string, unknown>, text: Target, chat: Chat,
  renew: (stage?: NonNullable<Job['writing_stage']>) => Promise<void>) {
  const { db } = ctx
  if (await loadArticle(db, job.id)) return
  await renew('draft')
  const result = await chat('draft', text, translationTask(input, source))
  if (result.finishReason === 'length') {
    throw new WriteError('ai_truncated', 'AI dùng hết giới hạn token đầu ra trước khi dịch xong bài.', true)
  }
  let parsed: unknown
  try { parsed = parseGeneratedJson(result.text) } catch {
    throw new WriteError('ai_invalid_json', 'AI trả JSON không hợp lệ hoặc chưa đóng đủ cấu trúc.', true)
  }
  const raw = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>
  const focus = typeof raw.FocusKeyword === 'string' && raw.FocusKeyword.trim() ? raw.FocusKeyword.trim().slice(0, 500) : null
  if (!focus) throw new InvalidArticle('AI trả trường thiếu hoặc không hợp lệ: FocusKeyword.', ['FocusKeyword'])
  const { FocusKeyword: _focus, ...fields } = raw
  // Tiếng không dùng chữ Latin: slug phải là chữ Latin; thiếu thì lấy từ tiêu đề hoặc tạo mã ngắn.
  if (needsRomanizedSlug(input.locale)) {
    const latin = (value: unknown) => typeof value === 'string' && !/[/?#%]/.test(value) ? slugify(value).slice(0, SEO_LIMITS.slugMax).replace(/-$/, '') : ''
    const candidate = [fields.Slug, fields.Title, source.Title].map(latin).find(value => /^[a-z0-9-]+$/.test(value) && value)
    fields.Slug = candidate ?? `article-${createHash('sha256').update(JSON.stringify([source.Title, source.Content])).digest('hex').slice(0, 12)}`
  }
  const article = cleanArticle(fields, { allowedLinks: new Set(linksOf(String(source.Content ?? ''))) })
  const report = evaluateSeo(article, { keyword: focus, locale: input.locale, siteUrl: input.siteDomain, targetWords: input.length })
  await saveArticle(db, job.id, article, focus, { seo_score: report.score, seo_report: JSON.stringify(report), seo_repair_status: 'skipped' })
}

async function queueDelivery(tx: Tx, job: Pick<Job, 'id' | 'customer_id' | 'publish_at'>, event: 'article.ready' | 'article.failed', now: Date) {
  // Đọc lại trong transaction (dòng job đã bị khóa bởi lệnh cập nhật trạng thái): khách có thể vừa hủy lịch đăng.
  const current = await tx.selectFrom('jobs').select('publication_canceled_at').where('id', '=', job.id).executeTakeFirst()
  if (current?.publication_canceled_at) return
  const id = randomUUID()
  const inserted = await tx.insertInto('deliveries').ignore().values({
    id, job_id: job.id, event, status: 'pending',
    next_attempt_at: job.publish_at && job.publish_at > now ? job.publish_at : now,
  }).executeTakeFirst()
  if (Number(inserted.numInsertedOrUpdatedRows)) await emit(tx, job.customer_id, 'delivery', id)
}

async function loadArticle(db: Database, jobId: string): Promise<Article | null> {
  const row = await db.selectFrom('articles').selectAll().where('job_id', '=', jobId).executeTakeFirst()
  if (!row) return null
  return {
    Title: row.title, SeoTitle: row.seo_title ?? row.title, Content: row.content, Slug: row.slug,
    Desc: row.summary, Description: row.description, Keywords: row.keywords as string[],
  }
}

async function saveArticle(db: Database, jobId: string, article: Article, keyword: string, extra: {
  seo_score?: number, seo_report?: string, seo_repair_status?: 'not_needed' | 'applied' | 'kept_draft' | 'skipped', internal_link_report?: string,
} = {}) {
  const values = {
    title: article.Title, seo_title: article.SeoTitle, content: article.Content, slug: article.Slug, summary: article.Desc,
    description: article.Description, keywords: JSON.stringify(article.Keywords), focus_keyword: keyword, ...extra,
  }
  await db.insertInto('articles').values({ job_id: jobId, ...values }).onDuplicateKeyUpdate(values).execute()
}

type Renew = (stage?: 'images') => Promise<void>
type RecordCall = <T extends { usage: TokenUsage | null, responseId?: string | null }>(stage: 'image', target: Target, outputLimit: number | null,
  send: () => Promise<T>) => Promise<T>

async function generateImages(ctx: WriterContext, job: Job, articleSlug: string, plans: ImagePlan[], renew: Renew, recordCall: RecordCall, signal: AbortSignal) {
  const { db } = ctx
  const rows = await db.selectFrom('article_images').select(['id', 'slot', 'prompt', 'alt', 'attempt_count'])
    .where('job_id', '=', job.id).where('status', '=', 'pending').orderBy('slot').execute()
  if (!rows.length) return
  await renew('images')
  let target: Target
  try {
    target = job.image_provider_code === ownProviderCode
      ? ownTarget(ctx, job.image_connection_encrypted, job.image_model_code!)
      : await serviceTarget(ctx, job.image_model_code!)
  } catch (error) {
    const { code, message } = classify(error)
    await db.updateTable('article_images').set({ status: 'failed', error_code: code, error_message: message })
      .where('job_id', '=', job.id).where('status', '=', 'pending').execute()
    return
  }
  for (const row of rows) {
    let attempts = 0
    let failure: { code: string, message: string } | null = null
    while (attempts < imageAttempts) {
      attempts += 1
      await renew()
      try {
        const result = await recordCall('image', target, null, () => generateImage(target.connection, target.model, row.prompt, target.imageSize,
          { policy: target.policy, ...(ctx.resolve ? { resolve: ctx.resolve } : {}), signal }))
        const subject = plans?.find(plan => plan.slot === row.slot)?.subject
        const stored = await storeImage(db, ctx.mediaDir, result.image, {
          policy: ctx.downloadPolicy ?? strict, ...(ctx.resolve ? { resolve: ctx.resolve } : {}),
          description: { slot: row.slot, articleSlug, alt: row.alt, subject },
        })
        await db.updateTable('article_images').set({ status: 'ready', media_id: stored.id, attempt_count: row.attempt_count + attempts, error_code: null, error_message: null })
          .where('id', '=', row.id).execute()
        failure = null
        break
      } catch (error) {
        if (signal.aborted) throw signal.reason
        if (error instanceof MediaError) failure = { code: error.code, message: error.message }
        else {
          const known = classify(error)
          failure = { code: known.code, message: known.message }
          // Nhà cung cấp từ chối (thường do chính sách nội dung) hoặc key sai: không thử lại.
          if (!known.retryable) break
        }
        if (attempts < imageAttempts && ctx.imageRetryDelayMs !== 0) {
          await sleep(ctx.imageRetryDelayMs ?? 5_000, undefined, { signal }).catch(() => { throw signal.reason })
        }
      }
    }
    if (failure) {
      await db.updateTable('article_images').set({ status: 'failed', attempt_count: row.attempt_count + attempts, error_code: failure.code.slice(0, 80), error_message: failure.message.slice(0, 1000) })
        .where('id', '=', row.id).execute()
    }
  }
}

// ---------------------------------------------------------------------------
// Tạo lại từng ảnh của bài đã xong
// ---------------------------------------------------------------------------

/** Lease của một lần tạo lại ảnh (gia hạn trước mỗi lần gọi). */
export const imageLeaseMs = 5 * 60_000
export interface ImageClaim { imageId: string, jobId: string, leaseToken: string }
export type ImageOutcome = 'ready' | 'failed' | 'lost'

/** Nhận một ảnh đang chờ tạo lại. Chỉ ảnh của bài đã viết xong. */
export async function claimImage(ctx: WriterContext, now = new Date()): Promise<ImageClaim | null> {
  return withTransaction(ctx.db, async tx => {
    const row = await tx.selectFrom('article_images as i').innerJoin('jobs as j', 'j.id', 'i.job_id')
      .select(['i.id', 'i.job_id', 'j.customer_id'])
      .where('i.status', '=', 'queued').where('i.available_at', '<=', now).where('j.status', '=', 'ready')
      .orderBy('i.available_at').orderBy('i.id').limit(1).forUpdate().skipLocked().executeTakeFirst()
    if (!row) return null
    const leaseToken = randomUUID()
    await tx.updateTable('article_images').set({ status: 'generating', lease_token: leaseToken, lease_expires_at: new Date(now.getTime() + imageLeaseMs) })
      .where('id', '=', row.id).execute()
    await emit(tx, row.customer_id, 'job', row.job_id)
    return { imageId: row.id, jobId: row.job_id, leaseToken }
  })
}

/**
 * Tạo ảnh mới theo mô tả đã sửa. Xong thì thay ảnh trong bài; lỗi thì giữ ảnh cũ và ghi lý do.
 * Gói Credit: trừ theo chi phí thật của lần tạo lại, hoàn phần dư (kể cả khi lỗi).
 */
export async function runImage(ctx: WriterContext, claim: ImageClaim): Promise<ImageOutcome> {
  const { db } = ctx
  const row = await db.selectFrom('article_images').selectAll().where('id', '=', claim.imageId).executeTakeFirst()
  if (!row || row.status !== 'generating' || row.lease_token !== claim.leaseToken) return 'lost'
  const job = await loadJob(db, claim.jobId)
  const chargeKey = imageChargeKey(row.id, row.regenerate_count)
  const article = await db.selectFrom('articles').select('slug').where('job_id', '=', job.id).executeTakeFirst()
  const saved = await db.selectFrom('job_progress').select('outline').where('job_id', '=', job.id).executeTakeFirst()
  const subject = (saved?.outline as StoredProgress | null | undefined)?.images?.find(plan => plan.slot === row.slot)?.subject
  let mediaId: string | null = null
  let failure: { code: string, message: string } | null = null
  let attempts = 0
  try {
    const target = job.image_provider_code === ownProviderCode
      ? ownTarget(ctx, job.image_connection_encrypted, job.image_model_code!)
      : await serviceTarget(ctx, job.image_model_code!)
    while (attempts < imageAttempts) {
      attempts += 1
      const renewed = await db.updateTable('article_images').set({ lease_expires_at: new Date(Date.now() + imageLeaseMs) })
        .where('id', '=', row.id).where('lease_token', '=', claim.leaseToken).where('status', '=', 'generating').executeTakeFirst()
      if (!Number(renewed.numUpdatedRows)) return 'lost'
      const callId = randomUUID()
      const requestedAt = new Date()
      let called = false
      await db.insertInto('ai_calls').values({
        id: callId, customer_id: job.customer_id, site_id: job.site_id, job_id: job.id, stage: 'image', charge_key: chargeKey, status: 'running',
        key_mode: target.keyMode, provider_code: target.providerCode, model_code: target.modelCode, lease_token: claim.leaseToken, requested_at: requestedAt,
      }).execute()
      try {
        const result = await generateImage(target.connection, target.model, row.prompt, target.imageSize,
          { policy: target.policy, ...(ctx.resolve ? { resolve: ctx.resolve } : {}) })
        called = true
        await db.updateTable('ai_calls').set({
          status: 'succeeded', finished_at: new Date(),
          ...(target.keyMode === 'service' ? costColumns(await currentPrice(db, target.modelCode, requestedAt), { images: 1 }) : {}),
        }).where('id', '=', callId).execute()
        const stored = await storeImage(db, ctx.mediaDir, result.image, {
          policy: ctx.downloadPolicy ?? strict, ...(ctx.resolve ? { resolve: ctx.resolve } : {}),
          description: { slot: row.slot, articleSlug: article?.slug ?? '', alt: row.alt, subject },
        })
        mediaId = stored.id
        failure = null
        break
      } catch (error) {
        if (!called) {
          const code = error instanceof ProviderError ? error.code : 'error'
          await db.updateTable('ai_calls').set({
            status: 'failed', finished_at: new Date(), error_code: code.slice(0, 80),
            error_message: error instanceof Error ? error.message.slice(0, 1000) : null,
            ...(target.keyMode === 'service' ? maybeCharged.has(code) ? { cost_source: 'pending' as const } : { cost_usd: '0', cost_source: 'provider' as const } : {}),
          }).where('id', '=', callId).execute()
        }
        if (error instanceof MediaError) failure = { code: error.code, message: error.message }
        else {
          const known = classify(error)
          failure = { code: known.code, message: known.message }
          if (!known.retryable) break
        }
        if (attempts < imageAttempts && ctx.imageRetryDelayMs !== 0) await sleep(ctx.imageRetryDelayMs ?? 5_000)
      }
    }
  } catch (error) {
    failure = classify(error)
  }
  const actualVnd = await jobCostVnd(db, job.id, chargeKey)
  return withTransaction(db, async tx => {
    const done = await tx.updateTable('article_images').set(mediaId
      ? { status: 'ready', media_id: mediaId, attempt_count: attempts, error_code: null, error_message: null, lease_token: null, lease_expires_at: null }
      : {
          status: row.media_id ? 'ready' : 'failed', attempt_count: attempts, lease_token: null, lease_expires_at: null,
          error_code: (failure?.code ?? 'image_failed').slice(0, 80),
          error_message: ((row.media_id ? 'Tạo lại không được, vẫn dùng ảnh cũ. ' : '') + (failure?.message ?? 'Không tạo được ảnh.')).slice(0, 1000),
        })
      .where('id', '=', row.id).where('lease_token', '=', claim.leaseToken).where('status', '=', 'generating').executeTakeFirst()
    // Chi phí đã phát sinh vẫn chốt dù ảnh đã bị hủy hay bài đã đổi.
    await settleCredits(tx, job.id, actualVnd, chargeKey)
    await finishImageQuota(tx, job.id, mediaId ? 1 : 0, chargeKey)
    await clearOwnImageKey(tx, job.id)
    await emit(tx, job.customer_id, 'job', job.id)
    return !Number(done.numUpdatedRows) ? 'lost' : mediaId ? 'ready' : 'failed'
  })
}

/** Ảnh đang tạo mà worker đã dừng (hết lease): giữ ảnh cũ, báo lỗi, chốt Credit (chờ đối soát nếu có lần gọi dở). */
export async function recoverExpiredImages(ctx: WriterContext, now = new Date()): Promise<number> {
  const rows = await ctx.db.selectFrom('article_images').select(['id', 'job_id', 'media_id', 'lease_token', 'regenerate_count'])
    .where('status', '=', 'generating').where('lease_expires_at', '<', now).limit(50).execute()
  let recovered = 0
  for (const row of rows) {
    await ctx.db.updateTable('ai_calls').set({
      status: 'abandoned', finished_at: now, error_code: 'worker_lost',
      cost_source: sql<'pending' | null>`IF(key_mode = 'service', 'pending', NULL)`,
    }).where('job_id', '=', row.job_id).where('lease_token', '=', row.lease_token!).where('status', '=', 'running').execute()
    const chargeKey = imageChargeKey(row.id, row.regenerate_count)
    const actualVnd = await jobCostVnd(ctx.db, row.job_id, chargeKey)
    const done = await withTransaction(ctx.db, async tx => {
      const updated = await tx.updateTable('article_images').set({
        status: row.media_id ? 'ready' : 'failed', lease_token: null, lease_expires_at: null, error_code: 'worker_lost',
        error_message: (row.media_id ? 'Tạo lại không được, vẫn dùng ảnh cũ. ' : '') + 'Worker dừng giữa chừng khi tạo ảnh. Bấm tạo lại lần nữa.',
      }).where('id', '=', row.id).where('lease_token', '=', row.lease_token!).where('status', '=', 'generating').executeTakeFirst()
      if (!Number(updated.numUpdatedRows)) return false
      await settleCredits(tx, row.job_id, actualVnd, chargeKey)
      await finishImageQuota(tx, row.job_id, 0, chargeKey)
      await clearOwnImageKey(tx, row.job_id)
      const job = await tx.selectFrom('jobs').select('customer_id').where('id', '=', row.job_id).executeTakeFirstOrThrow()
      await emit(tx, job.customer_id, 'job', row.job_id)
      return true
    })
    if (done) recovered += 1
  }
  return recovered
}

// ---------------------------------------------------------------------------
// Lỗi, thử lại, phục hồi
// ---------------------------------------------------------------------------

/**
 * Lỗi tạm thời và còn lượt: đưa bài về hàng đợi, giữ dàn ý và bản nháp để lần sau dùng lại.
 * Hết lượt hoặc lỗi không sửa được bằng cách thử lại: bài lỗi, hoàn lượt (gói số bài) hoặc trừ phần AI đã tiêu (gói Credit).
 */
async function settleFailure(ctx: WriterContext, jobId: string, leaseToken: string,
  error: { code: string, message: string, retryable: boolean }, expiredBefore?: Date): Promise<RunOutcome> {
  const job = await loadJob(ctx.db, jobId)
  if (job.status !== 'writing' || job.lease_token !== leaseToken) return 'lost'
  const now = new Date()
  const { writerMaxAttempts } = await runtimeSettings(ctx.db)
  const retry = error.retryable && job.attempt_count < writerMaxAttempts
  const actualVnd = !retry ? await jobCostVnd(ctx.db, jobId) : null
  const outcome = await withTransaction(ctx.db, async (tx): Promise<RunOutcome> => {
    let query = tx.updateTable('jobs').set(retry ? {
      status: 'queued', writing_stage: null, lease_token: null, lease_expires_at: null,
      available_at: new Date(now.getTime() + (retryDelaysMs[Math.min(job.attempt_count, retryDelaysMs.length) - 1] ?? 30_000)),
      error_code: error.code, error_message: error.message,
    } : {
      status: 'failed', writing_stage: null, lease_token: null, lease_expires_at: null, completed_at: now,
      connection_encrypted: null, image_connection_encrypted: null, error_code: error.code, error_message: error.message,
    }).where('id', '=', jobId).where('lease_token', '=', leaseToken).where('status', '=', 'writing').where('cancel_requested_at', 'is', null)
    if (expiredBefore) query = query.where('lease_expires_at', '<', expiredBefore)
    const updated = await query.executeTakeFirst()
    if (!Number(updated.numUpdatedRows)) return 'lost'
    if (!retry) {
      await tx.deleteFrom('articles').where('job_id', '=', jobId).execute()
      await tx.deleteFrom('article_images').where('job_id', '=', jobId).where('status', '<>', 'ready').execute()
      if (job.quota_mode === 'articles') await finishArticleQuota(tx, jobId, 'released')
      await settleCredits(tx, jobId, actualVnd)
      await finishImageQuota(tx, jobId, 0)
      if (job.auto_deliver) await queueDelivery(tx, job, 'article.failed', now)
    }
    await emit(tx, job.customer_id, 'job', jobId)
    return retry ? 'queued' : 'failed'
  })
  // Không cập nhật được: worker khác đã nhận bài, hoặc khách vừa bấm "Dừng viết" (khi đó hủy bài).
  return outcome === 'lost' ? settleCanceled(ctx, jobId, leaseToken, expiredBefore) : outcome
}

/**
 * Dừng theo yêu cầu: chuyển bài sang Đã hủy, trả hạn mức, gói Credit trừ phần AI đã chạy.
 * Lần gọi AI bị cắt ngang chờ đối soát chi phí như khi worker dừng giữa chừng.
 */
async function settleCanceled(ctx: WriterContext, jobId: string, leaseToken: string, expiredBefore?: Date): Promise<RunOutcome> {
  const now = new Date()
  return withTransaction(ctx.db, async tx => {
    const job = await tx.selectFrom('jobs').select(['id', 'customer_id', 'status', 'quota_mode', 'attempt_count', 'lease_token', 'lease_expires_at', 'cancel_requested_at'])
      .where('id', '=', jobId).forUpdate().executeTakeFirst()
    if (!job || job.status !== 'writing' || job.lease_token !== leaseToken || !job.cancel_requested_at) return 'lost'
    if (expiredBefore && !(job.lease_expires_at && job.lease_expires_at < expiredBefore)) return 'lost'
    await tx.updateTable('ai_calls').set({
      status: 'abandoned', finished_at: now, error_code: 'canceled',
      cost_source: sql<'pending' | null>`IF(key_mode = 'service', 'pending', NULL)`,
    }).where('job_id', '=', jobId).where('lease_token', '=', leaseToken).where('status', '=', 'running').execute()
    await finishCanceled(tx, job, now)
    return 'canceled'
  })
}

/** Bài "đang viết" mà worker đã dừng (hết lease): đánh dấu lần gọi AI dở là bỏ dở, rồi thử lại hoặc báo lỗi. */
export async function recoverExpiredJobs(ctx: WriterContext, now = new Date()): Promise<number> {
  const rows = await ctx.db.selectFrom('jobs').select(['id', 'lease_token'])
    .where('status', '=', 'writing').where('lease_expires_at', '<', now).orderBy('lease_expires_at').limit(50).execute()
  let recovered = 0
  for (const row of rows) {
    await ctx.db.updateTable('ai_calls').set({
      status: 'abandoned', finished_at: now, error_code: 'worker_lost',
      cost_source: sql<'pending' | null>`IF(key_mode = 'service', 'pending', NULL)`,
    }).where('job_id', '=', row.id).where('lease_token', '=', row.lease_token!).where('status', '=', 'running').execute()
    const outcome = await settleFailure(ctx, row.id, row.lease_token!, {
      code: 'worker_lost', message: 'Worker dừng giữa chừng khi đang viết bài.', retryable: true,
    }, now)
    if (outcome !== 'lost') recovered += 1
  }
  return recovered
}
