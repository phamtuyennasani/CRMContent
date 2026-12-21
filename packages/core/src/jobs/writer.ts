import { createHash, randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import { unseal } from '../crypto.ts'
import { chatJson, generateImage, ProviderError, type ChatResult, type Connection, type TokenUsage } from '../ai/openai.ts'
import { costColumns, currentPrice, type Usage } from '../ai/pricing.ts'
import { providerBusy } from '../ai/providers.ts'
import { hasCapacity, ProviderLimitError, registerCall, tokenBudget, waitForCall } from '../ai/limits.ts'
import type { FetchPolicy, Resolver } from '../ai/public-fetch.ts'
import { finishArticleQuota, finishImageQuota, outlineRetryTokenLimit, outlineTokenLimit, seoPasses, settleCredits } from '../customers/quota.ts'
import { MediaError, storeImage } from '../media/media.ts'
import { selectLinkCandidates } from '../sites/catalog.ts'
import { siteImageOverlays } from '../sites/overlays.ts'
import { cleanArticle, InvalidArticle, linkResolver, linksOf, sameLinks, urlsInText } from '../writing/article.ts'
import {
  answerGaps, articleTask, imagePlanTask, needsRomanizedSlug, normalizeImagePlans, normalizeOutline, outlineTask, parseGeneratedJson, repairTask, translationTask,
  type Article, type ImagePlan, type Outline, type Task, type WritingInput,
} from '../writing/prompts.ts'
import { articleSections } from '../writing/compose.ts'
import { researchWith, type ResearchReview } from '../writing/research.ts'
import { composeArticle } from './manage.ts'
import { evaluateSeo, preservesEditorialContent, SEO_LIMITS, slugify, type SeoFinding, type SeoReport } from '../writing/seo.ts'
import { runtimeSettings, type RuntimeSettings } from '../settings/runtime.ts'
import { finishCanceled, ownProviderCode } from './create.ts'
import { jobCostVnd } from './cost.ts'
import { vietnamDay } from '../customers/period.ts'
import { researchChoices } from '../customers/research.ts'
import { crmMode } from '../system.ts'
import { clearOwnImageKey, imageChargeKey } from './images.ts'

/**
 * Worker viết bài: nhận việc, lập dàn ý, viết, kiểm tra và sửa SEO, soạn mô tả ảnh từ bài đã viết, tạo ảnh, hoàn tất.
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
  if (error instanceof ProviderLimitError) return { code: 'provider_limits', message: error.message, retryable: false }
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
    const candidates = tx.selectFrom('jobs').select(['id', 'customer_id', 'key_mode', 'provider_code', 'available_at'])
      .where('available_at', '<=', now).where('cancel_requested_at', 'is', null)
      .orderBy('available_at').orderBy('id').limit(1).forUpdate().skipLocked()
    // Mỗi lần bỏ qua cả nhà cung cấp bận, kể cả khi có rất nhiều bài cùng nhà cung cấp ở đầu hàng.
    const busy: string[] = []
    for (;;) {
      const eligible = busy.length ? candidates.where(eb => eb.or([
        eb('key_mode', '=', 'own'), eb('provider_code', 'not in', busy),
      ])) : candidates
      // Từng trạng thái đi theo ix_jobs_queue. IN kèm ORDER BY có thể khóa cả hàng đợi để sắp xếp.
      const immediate = await eligible.where('status', '=', 'queued').executeTakeFirst()
      const scheduled = await eligible.where('status', '=', 'scheduled').executeTakeFirst()
      const row = !immediate ? scheduled : !scheduled ? immediate
        : scheduled.available_at < immediate.available_at ||
          (scheduled.available_at.getTime() === immediate.available_at.getTime() && scheduled.id < immediate.id)
          ? scheduled : immediate
      if (!row) return null
      if (row.key_mode === 'service' && (await providerBusy(tx, row.provider_code) || !await hasCapacity(tx, row.provider_code))) {
        busy.push(row.provider_code)
        continue
      }
      const leaseToken = randomUUID()
      await tx.updateTable('jobs').set(eb => ({
        status: 'writing', writing_stage: 'outline', lease_token: leaseToken, lease_expires_at: new Date(now.getTime() + leaseMs),
        attempt_count: eb('attempt_count', '+', 1), started_at: eb.fn.coalesce('started_at', eb.val(now)), error_code: null, error_message: null,
      })).where('id', '=', row.id).execute()
      await emit(tx, row.customer_id, 'job', row.id)
      return { jobId: row.id, leaseToken }
    }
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
  /** Trần token dàn ý quản trị đặt riêng cho model. null: dùng mặc định. */
  outlineTokens: number | null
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
    .select(['m.upstream_model', 'm.enabled', 'm.image_size', 'm.outline_tokens', 'm.provider_code', 'p.enabled as provider_enabled', 'p.base_url', 'p.api_key_encrypted'])
    .where('m.code', '=', modelCode).executeTakeFirst()
  if (!row || !row.enabled || !row.provider_enabled) {
    throw new WriteError('model_unavailable', `Model "${modelCode}" đã bị tắt hoặc xóa. Bật lại model hoặc viết lại bằng model khác.`, false)
  }
  return {
    connection: { baseUrl: row.base_url, apiKey: unseal(row.api_key_encrypted, ctx.encryptionKey) }, model: row.upstream_model,
    imageSize: row.image_size, outlineTokens: row.outline_tokens, policy: ctx.policy, keyMode: 'service', providerCode: row.provider_code, modelCode,
  }
}

function ownTarget(ctx: WriterContext, sealed: string | null, modelCode: string): Target {
  if (!sealed) throw new WriteError('connection_missing', 'Không còn API key riêng của bài này. Viết lại bài để chọn key.', false)
  const value = JSON.parse(unseal(sealed, ctx.encryptionKey)) as { baseUrl: string, apiKey: string, model: string, imageSize?: string | null }
  return {
    connection: { baseUrl: value.baseUrl, apiKey: value.apiKey }, model: value.model, imageSize: value.imageSize ?? null, outlineTokens: null,
    policy: ctx.customerPolicy ?? strict, keyMode: 'own', providerCode: ownProviderCode, modelCode,
  }
}

interface StoredProgress { outline: Outline, images: ImagePlan[] }

/** Gia hạn trước khi gọi AI chưa đủ. Kiểm tra lại sau khi khóa dòng, ngay trong transaction ghi kết quả. */
async function lockClaim(tx: Tx, claim: Claim, allowStopping = false) {
  const current = await tx.selectFrom('jobs').select(['cancel_requested_at', 'lease_expires_at'])
    .where('id', '=', claim.jobId).where('status', '=', 'writing').where('lease_token', '=', claim.leaseToken)
    .forUpdate().executeTakeFirst()
  if (!current?.lease_expires_at || current.lease_expires_at <= new Date()) throw new LeaseLost()
  if (!allowStopping && current.cancel_requested_at) throw new Canceled()
}

type Save = <T>(write: (tx: Tx) => Promise<T>, allowStopping?: boolean) => Promise<T>

/** Đăng ký và chốt mỗi lần gọi dưới khóa của bài hoặc ảnh, không giữ transaction khi chờ mạng. */
function recorder(job: Job, leaseToken: string, chargeKey: string, save: Save, signal: AbortSignal) {
  return async <T extends { usage: TokenUsage | null }>(
    stage: 'outline' | 'draft' | 'seo_repair' | 'image_plan' | 'image', target: Target, prompt: string, outputLimit: number | null,
    send: (retry: () => Promise<void>) => Promise<T>, describe?: (result: T) => Record<string, unknown>): Promise<T> => {
    const call = {
      id: randomUUID(), customer_id: job.customer_id, site_id: job.site_id, job_id: job.id, stage, charge_key: chargeKey,
      key_mode: target.keyMode, provider_code: target.providerCode, model_code: target.modelCode, lease_token: leaseToken,
      output_limit: outputLimit, budget_tokens: tokenBudget(prompt, outputLimit ?? 0),
    }
    const reserve = (retry: boolean) => waitForCall(() => save(tx => registerCall(tx, call, retry)), signal)
    let requestedAt = await reserve(false)
    const active = (tx: Tx) => tx.updateTable('ai_calls').where('id', '=', call.id).where('status', '=', 'running')
    let result: T
    try {
      result = await send(async () => { requestedAt = await reserve(true) })
    } catch (error) {
      if (error instanceof LeaseLost || signal.reason instanceof LeaseLost) throw new LeaseLost()
      const canceled = error instanceof Canceled || signal.reason instanceof Canceled
      const code = canceled ? 'canceled' : error instanceof ProviderError ? error.code : 'error'
      await save(tx => active(tx).set({
        status: canceled ? 'abandoned' : 'failed', finished_at: new Date(), error_code: code.slice(0, 80),
        error_message: canceled ? 'Dừng theo yêu cầu.' : error instanceof Error ? error.message.slice(0, 1000) : null,
        ...(target.keyMode === 'service' ? canceled || maybeCharged.has(code)
          ? { cost_source: 'pending' as const } : { cost_usd: '0', cost_source: 'provider' as const } : {}),
      }).execute(), true)
      if (canceled) throw new Canceled()
      throw error
    }
    // Nếu yêu cầu dừng đến cùng phản hồi hợp lệ, vẫn chốt chi phí đã phát sinh trước khi hủy.
    const usage: Usage | null = stage === 'image' ? { images: 1 } : result.usage
    await save(async tx => {
      const updated = await active(tx).set({
        status: 'succeeded', finished_at: new Date(),
        input_tokens: result.usage?.input ?? null, output_tokens: result.usage?.output ?? null,
        token_usage: result.usage ? JSON.stringify(result.usage) : null,
        ...(describe ? { generation: JSON.stringify(describe(result)) } : {}),
        ...(target.keyMode === 'service' ? costColumns(await currentPrice(tx, target.modelCode, requestedAt), usage) : {}),
      }).executeTakeFirst()
      if (!updated.numUpdatedRows) throw new LeaseLost()
    }, true)
    return result
  }
}

export async function runJob(ctx: WriterContext, claim: Claim): Promise<{ outcome: RunOutcome, error?: unknown }> {
  const { db } = ctx
  const { jobId, leaseToken } = claim
  const leaseMs = ctx.leaseMs ?? defaultLeaseMs
  const controller = new AbortController()
  const job = await loadJob(db, jobId)
  if (job.status !== 'writing' || job.lease_token !== leaseToken || !job.lease_expires_at || job.lease_expires_at <= new Date()) return { outcome: 'lost' }
  const settings = await runtimeSettings(db)
  const save: Save = (write, allowStopping) => withTransaction(db, async tx => {
    await lockClaim(tx, claim, allowStopping)
    return write(tx)
  })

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
    try {
      await save(async tx => {
        await tx.updateTable('jobs').set({ lease_expires_at: new Date(Date.now() + leaseMs), ...(stage ? { writing_stage: stage } : {}) })
          .where('id', '=', jobId).execute()
        if (stage) await emit(tx, job.customer_id, 'job', jobId)
      })
    } catch (error) {
      if (error instanceof LeaseLost || error instanceof Canceled) controller.abort(error)
      throw error
    }
  }
  const heartbeat = setInterval(() => { renew().catch(() => undefined) }, Math.max(1_000, Math.floor(leaseMs / 3)))
  heartbeat.unref()
  const watch = setInterval(() => { checkCanceled().catch(() => undefined) }, ctx.cancelPollMs ?? defaultCancelPollMs)
  watch.unref()

  const recordCall = recorder(job, leaseToken, 'article', save, controller.signal)

  // Thời gian chờ mỗi lần gọi AI theo Cài đặt → Vận hành.
  const timeoutSeconds = {
    outline: settings.outlineTimeoutSeconds, draft: settings.aiTimeoutSeconds, seo_repair: settings.seoRepairTimeoutSeconds,
    // Soạn mô tả ảnh phải đọc lại cả bài: chờ như bước sửa SEO.
    image_plan: settings.seoRepairTimeoutSeconds,
  }
  const chat = async (stage: 'outline' | 'draft' | 'seo_repair' | 'image_plan', target: Target, task: Task, seconds = timeoutSeconds[stage]): Promise<ChatResult> =>
    recordCall(stage, target, task.system + task.prompt, task.maxTokens,
      beforeCompatibilityRetry => chatJson(target.connection, target.model, { ...task, timeoutMs: seconds * 1000 },
        { policy: target.policy, resolve: ctx.resolve, signal: controller.signal, beforeCompatibilityRetry }),
      result => ({ finishReason: result.finishReason, outputCharacters: result.text.length, latencyMs: result.latencyMs }))

  // 6. Hoàn tất: trừ hạn mức, tạo lệnh gửi webhook nếu bật tự gửi.
  const finish = async (finalReport: SeoReport): Promise<{ outcome: RunOutcome }> => {
    const now = new Date()
    await save(async tx => {
      const current = await tx.selectFrom('jobs').select(['auto_deliver', 'publish_at']).where('id', '=', jobId).executeTakeFirstOrThrow()
      const held = Boolean(current.auto_deliver && finalReport.reviewRequired)
      await tx.updateTable('articles').set({
        seo_score: finalReport.score, seo_report: JSON.stringify({ ...finalReport, autoDeliveryHeld: held }),
      }).where('job_id', '=', jobId).execute()
      const actualVnd = await jobCostVnd(tx, jobId)
      const done = await tx.updateTable('jobs').set({
        // Giữ nguyên lịch viết. Bỏ lịch tự gửi để nút Gửi bài thủ công vẫn dùng được sau khi duyệt.
        ...(held ? { auto_deliver: 0, publish_at: null } : {}),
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
      if (current.auto_deliver && !held) await queueDelivery(tx, { ...job, publish_at: current.publish_at }, 'article.ready', now)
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
      today: vietnamDay(new Date()),
    }
    if (translationSource) {
      const translated = await translate(ctx, job, input, translationSource, text, chat, renew, save)
      return await finish(translated)
    }

    // 1. Nghiên cứu web (dùng lại kết quả lần thử trước). Lỗi thì viết tiếp không có nghiên cứu.
    const saved = await db.selectFrom('job_progress').select(['outline', 'research_review']).where('job_id', '=', jobId).executeTakeFirst()
    let research = saved?.research_review as ResearchReview | null | undefined
    if (!research && !saved?.outline) {
      research = await researchStep(ctx, job, settings, renew)
      const value = JSON.stringify(research)
      await save(tx => tx.insertInto('job_progress').values({ job_id: jobId, research_review: value }).onDuplicateKeyUpdate({ research_review: value }).execute())
    }
    input.research = research?.status === 'found' ? research.sources : null

    // 2. Dàn ý (dùng lại nếu lần thử trước đã có). AI trả sai thì dùng dàn ý dự phòng, không hủy bài.
    let progress = saved?.outline as StoredProgress | null | undefined
    if (!progress) {
      await renew('outline')
      const base = outlineTask(input)
      // Giới hạn riêng của model thay cho phần mặc định; phần cộng thêm cho prompt ảnh giữ nguyên.
      const task = { ...base, maxTokens: base.maxTokens + (text.outlineTokens ?? outlineTokenLimit) - outlineTokenLimit }
      // Model được nới giới hạn thường là model suy luận chạy lâu: cho chờ như bước viết bài, để không quá giờ giữa chừng.
      const longWait = Math.max(timeoutSeconds.outline, timeoutSeconds.draft)
      const read = (value: string): unknown => { try { return parseGeneratedJson(value) } catch { return null } }
      const result = await chat('outline', text, task, task.maxTokens > base.maxTokens ? longWait : undefined)
      let parsed = read(result.text)
      // Model suy luận có thể dùng hết giới hạn token mà chưa trả xong dàn ý. Gọi lại một lần với giới hạn và thời gian chờ
      // của bước viết bài; lần này vẫn hỏng hoặc lỗi thì mới dùng dàn ý dự phòng.
      if (!parsed && (result.finishReason === 'length' || !result.text.trim())) {
        await renew()
        try {
          const retry = await chat('outline', text, { ...task, maxTokens: outlineRetryTokenLimit(task.maxTokens, input.length) }, longWait)
          parsed = read(retry.text)
        } catch (error) {
          if (controller.signal.aborted) throw controller.signal.reason
          if (error instanceof LeaseLost) throw error
          if (error instanceof ProviderError && !retryableProvider.has(error.code)) throw error
        }
      }
      const outline = normalizeOutline(parsed, input)
      // Mô tả ảnh soạn sau, khi bài đã viết xong (bước 5).
      progress = { outline, images: [] }
      const value = progress
      await save(async tx => {
        await tx.insertInto('job_progress').values({ job_id: jobId, outline: JSON.stringify(value) })
          .onDuplicateKeyUpdate({ outline: JSON.stringify(value) }).execute()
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
      // URL người dùng gõ trong hướng dẫn thêm cũng được phép giữ, không chỉ trang trong danh mục.
      const requested = urlsInText(input.instructions)
      const resolveLink = linkResolver([...requested, ...candidates.map(item => item.url), ...(source ? linksOf(source.content) : [])], site.domain)
      const task = articleTask({ ...input, requestedLinks: requested }, outline, candidates.length ? candidates : null)
      const result = await chat('draft', text, task)
      if (result.finishReason === 'length') {
        throw new WriteError('ai_truncated', 'AI dùng hết giới hạn token đầu ra trước khi viết xong bài. Token suy luận cũng tính vào giới hạn này.', true)
      }
      let parsed: unknown
      try { parsed = parseGeneratedJson(result.text) } catch {
        throw new WriteError('ai_invalid_json', 'AI trả JSON không hợp lệ hoặc chưa đóng đủ cấu trúc.', true)
      }
      article = cleanArticle(parsed, { resolveLink })
      const used = linksOf(article.Content)
      const items = [...requested.map(url => ({ title: 'Từ hướng dẫn thêm', url })), ...candidates.filter(item => !requested.includes(item.url)).map(item => ({ title: item.title, url: item.url }))]
      await saveArticle(save, jobId, article, job.keyword, { internal_link_report: JSON.stringify({ candidates: items.length, used: [...new Set(used)], items: items.slice(0, 30),
        catalog: !site.catalog_synced_at ? 'unsynced' : candidates.length ? 'matched' : 'no_match' }) })
    }

    // 4. Kiểm tra SEO, sửa tối đa 2 lượt các cảnh báo sửa được. Sửa lỗi thì giữ bản nháp, không hủy bài.
    await renew('seo_check')
    const scope = { keyword: job.keyword, locale: job.locale, siteUrl: site.domain, targetWords: job.target_words, outline, research }
    const evaluate = (value: Article) => evaluateSeo(value, scope)
    let report: SeoReport = evaluate(article)
    const issuesOf = (value: SeoReport): SeoFinding[] => value.findings.filter(item => item.applicable && !item.passed && item.repairable && !item.advisory)
    const needsRepair = () => issuesOf(report).length > 0 || answerGaps(report) > 0
    let repairStatus: 'not_needed' | 'applied' | 'kept_draft' | 'skipped' = needsRepair() ? 'kept_draft' : 'not_needed'
    for (let pass = 0; pass < seoPasses && needsRepair(); pass += 1) {
      const { task, fields } = repairTask(input, article, issuesOf(report), outline, report)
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
        const improved = next.score > report.score || (next.score === report.score && answerGaps(next) < answerGaps(report))
        if (improved && preservesEditorialContent(report, next, article, revised)) {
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
    await saveArticle(save, jobId, article, job.keyword, {
      seo_score: report.score, seo_report: JSON.stringify(report), seo_repair_status: repairStatus,
    })

    // 5. Soạn mô tả ảnh từ bài đã viết xong (dùng lại nếu lần thử trước đã có), rồi tạo ảnh.
    // Làm sau cùng để ảnh bám nội dung thật và bài lỗi không tốn tiền ảnh. Ảnh lỗi không làm hỏng bài.
    if (job.generate_images) {
      if (!progress.images?.length) {
        await renew('images')
        const longWait = Math.max(timeoutSeconds.image_plan, timeoutSeconds.draft)
        const value: StoredProgress = { outline, images: await planImages(input, article, text, chat, controller.signal, longWait) }
        await save(async tx => {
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
        progress = value
      }
      await generateImages(ctx, job, article.Slug, progress.images, renew, recordCall, controller.signal, save)
    }

    if (job.generate_images) {
      const composed = await composeArticle(db, jobId, '')
      if (composed) report = evaluateSeo(composed.article, { ...scope, coverAlt: composed.article.Image?.Alt })
    }
    return await finish(report)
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

type Chat = (stage: 'outline' | 'draft' | 'seo_repair' | 'image_plan', target: Target, task: Task, seconds?: number) => Promise<ChatResult>

/**
 * Soạn mô tả ảnh từ nội dung thật của bài đã viết. Bài đã xong nên lỗi ở bước này không làm hỏng bài:
 * AI trả sai, bị cắt hoặc lỗi mạng thì dùng mô tả dự phòng dựng từ nội dung từng phần.
 */
async function planImages(input: WritingInput, article: Article, text: Target, chat: Chat, signal: AbortSignal, longWait: number): Promise<ImagePlan[]> {
  const body = articleSections(article.Content)
  const base = imagePlanTask(input, article, body)
  // Model suy luận đã được nới giới hạn dàn ý cũng cần chừng đó chỗ ở bước này.
  const extra = Math.max(0, (text.outlineTokens ?? outlineTokenLimit) - outlineTokenLimit)
  const task = { ...base, maxTokens: base.maxTokens + extra }
  const read = (value: string): unknown => { try { return parseGeneratedJson(value) } catch { return null } }
  let parsed: unknown = null
  try {
    const result = await chat('image_plan', text, task, extra ? longWait : undefined)
    parsed = read(result.text)
    // Model dùng hết giới hạn token mà chưa trả xong: gọi lại một lần với giới hạn của bước viết bài.
    if (!parsed && (result.finishReason === 'length' || !result.text.trim())) {
      const retry = await chat('image_plan', text, { ...task, maxTokens: outlineRetryTokenLimit(task.maxTokens, input.length) }, longWait)
      parsed = read(retry.text)
    }
  } catch (error) {
    if (signal.aborted) throw signal.reason
    if (error instanceof LeaseLost || error instanceof Canceled) throw error
  }
  return normalizeImagePlans(parsed, { title: article.Title, summary: article.Desc, sections: body.sections }, input.images)
}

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
  renew: (stage?: NonNullable<Job['writing_stage']>) => Promise<void>, save: Save) {
  const { db } = ctx
  const previous = await loadArticle(db, job.id)
  if (previous) {
    const saved = await db.selectFrom('articles').select('focus_keyword').where('job_id', '=', job.id).executeTakeFirstOrThrow()
    return evaluateSeo(previous, { keyword: saved.focus_keyword ?? job.keyword, locale: input.locale, siteUrl: input.siteDomain, targetWords: input.length })
  }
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
  await saveArticle(save, job.id, article, focus, { seo_score: report.score, seo_report: JSON.stringify(report), seo_repair_status: 'skipped' })
  return report
}

async function queueDelivery(tx: Tx, job: Pick<Job, 'id' | 'customer_id' | 'publish_at'>, event: 'article.ready', now: Date) {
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

async function saveArticle(save: Save, jobId: string, article: Article, keyword: string, extra: {
  seo_score?: number, seo_report?: string, seo_repair_status?: 'not_needed' | 'applied' | 'kept_draft' | 'skipped', internal_link_report?: string,
} = {}) {
  const values = {
    title: article.Title, seo_title: article.SeoTitle, content: article.Content, slug: article.Slug, summary: article.Desc,
    description: article.Description, keywords: JSON.stringify(article.Keywords), focus_keyword: keyword, ...extra,
  }
  await save(tx => tx.insertInto('articles').values({ job_id: jobId, ...values }).onDuplicateKeyUpdate(values).execute())
}

type Renew = (stage?: 'images') => Promise<void>
type RecordCall = ReturnType<typeof recorder>

async function generateImages(ctx: WriterContext, job: Job, articleSlug: string, plans: ImagePlan[], renew: Renew, recordCall: RecordCall, signal: AbortSignal, save: Save) {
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
    await save(tx => tx.updateTable('article_images').set({ status: 'failed', error_code: code, error_message: message })
      .where('job_id', '=', job.id).where('status', '=', 'pending').execute())
    return
  }
  // Logo hoặc khung của website, đóng lên ảnh ngay khi lưu.
  const overlays = await siteImageOverlays(db, job.site_id)
  for (const row of rows) {
    let attempts = 0
    let failure: { code: string, message: string } | null = null
    while (attempts < imageAttempts) {
      attempts += 1
      await renew()
      try {
        const result = await recordCall('image', target, row.prompt, null, beforeCompatibilityRetry =>
          generateImage(target.connection, target.model, row.prompt, target.imageSize, { policy: target.policy, resolve: ctx.resolve, signal, beforeCompatibilityRetry }))
        const subject = plans?.find(plan => plan.slot === row.slot)?.subject
        const stored = await storeImage(db, ctx.mediaDir, result.image, {
          policy: ctx.downloadPolicy ?? strict, ...(ctx.resolve ? { resolve: ctx.resolve } : {}),
          description: { slot: row.slot, articleSlug, alt: row.alt, subject },
          overlay: row.slot === 0 ? overlays.cover : overlays.inline,
        })
        await save(tx => tx.updateTable('article_images').set({ status: 'ready', media_id: stored.id, attempt_count: row.attempt_count + attempts, error_code: null, error_message: null })
          .where('id', '=', row.id).execute())
        failure = null
        break
      } catch (error) {
        if (signal.aborted) throw signal.reason
        if (error instanceof LeaseLost || error instanceof Canceled) throw error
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
      const { code, message } = failure
      await save(tx => tx.updateTable('article_images').set({ status: 'failed', attempt_count: row.attempt_count + attempts, error_code: code.slice(0, 80), error_message: message.slice(0, 1000) })
        .where('id', '=', row.id).execute())
    }
  }
}

// ---------------------------------------------------------------------------
// Tạo lại từng ảnh của bài đã xong
// ---------------------------------------------------------------------------

/** Lease của một lần tạo lại ảnh, gia hạn trong lúc chờ lượt và chờ phản hồi. */
export const imageLeaseMs = 5 * 60_000
export interface ImageClaim { imageId: string, jobId: string, leaseToken: string }
export type ImageOutcome = 'ready' | 'failed' | 'lost'

/** Nhận một ảnh đang chờ tạo lại. Chỉ ảnh của bài đã viết xong. */
export async function claimImage(ctx: WriterContext, now = new Date()): Promise<ImageClaim | null> {
  return withTransaction(ctx.db, async tx => {
    const candidates = tx.selectFrom('article_images as i').innerJoin('jobs as j', 'j.id', 'i.job_id')
      .select(['i.id', 'i.job_id', 'j.customer_id', 'j.image_provider_code'])
      .where('i.status', '=', 'queued').where('i.available_at', '<=', now).where('j.status', '=', 'ready')
      .orderBy('i.available_at').orderBy('i.id').limit(1).forUpdate().skipLocked()
    const busy: string[] = []
    for (;;) {
      const row = await (busy.length ? candidates.where('j.image_provider_code', 'not in', busy) : candidates).executeTakeFirst()
      if (!row) return null
      const code = row.image_provider_code
      if (code && code !== ownProviderCode && !await hasCapacity(tx, code)) {
        busy.push(code)
        continue
      }
      const leaseToken = randomUUID()
      await tx.updateTable('article_images').set({ status: 'generating', lease_token: leaseToken, lease_expires_at: new Date(now.getTime() + imageLeaseMs) })
        .where('id', '=', row.id).execute()
      await emit(tx, row.customer_id, 'job', row.job_id)
      return { imageId: row.id, jobId: row.job_id, leaseToken }
    }
  })
}

/**
 * Tạo ảnh mới theo mô tả đã sửa. Xong thì thay ảnh trong bài; lỗi thì giữ ảnh cũ và ghi lý do.
 * Gói Credit: trừ theo chi phí thật của lần tạo lại, hoàn phần dư (kể cả khi lỗi).
 */
export async function runImage(ctx: WriterContext, claim: ImageClaim): Promise<ImageOutcome> {
  const controller = new AbortController()
  const save: Save = write => withTransaction(ctx.db, async tx => {
    const row = await tx.selectFrom('article_images').select('lease_expires_at')
      .where('id', '=', claim.imageId).where('job_id', '=', claim.jobId)
      .where('status', '=', 'generating').where('lease_token', '=', claim.leaseToken).forUpdate().executeTakeFirst()
    if (!row?.lease_expires_at || row.lease_expires_at <= new Date()) throw new LeaseLost()
    return write(tx)
  })
  // Có thể phải chờ lượt hoặc tải ảnh lâu. Đừng để worker khác nhận việc khi đang xử lý.
  const heartbeat = setInterval(() => {
    save(tx => tx.updateTable('article_images').set({ lease_expires_at: new Date(Date.now() + imageLeaseMs) })
      .where('id', '=', claim.imageId).execute()).catch(error => {
        if (error instanceof LeaseLost) controller.abort(error)
      })
  }, Math.floor(imageLeaseMs / 3))
  heartbeat.unref()
  try {
    return await generateReplacement(ctx, claim, save, controller.signal)
  } catch (error) {
    if (error instanceof LeaseLost || controller.signal.aborted) return 'lost'
    throw error
  } finally {
    clearInterval(heartbeat)
  }
}

async function generateReplacement(ctx: WriterContext, claim: ImageClaim, save: Save, signal: AbortSignal): Promise<ImageOutcome> {
  const { db } = ctx
  const row = await db.selectFrom('article_images').selectAll().where('id', '=', claim.imageId).executeTakeFirst()
  if (!row || row.status !== 'generating' || row.lease_token !== claim.leaseToken) return 'lost'
  const job = await loadJob(db, claim.jobId)
  const chargeKey = imageChargeKey(row.id, row.regenerate_count)
  const recordCall = recorder(job, claim.leaseToken, chargeKey, save, signal)
  const article = await db.selectFrom('articles').select('slug').where('job_id', '=', job.id).executeTakeFirst()
  const saved = await db.selectFrom('job_progress').select('outline').where('job_id', '=', job.id).executeTakeFirst()
  const subject = (saved?.outline as StoredProgress | null | undefined)?.images?.find(plan => plan.slot === row.slot)?.subject
  let mediaId: string | null = null
  let failure: { code: string, message: string } | null = null
  let attempts = 0
  try {
    const overlays = await siteImageOverlays(db, job.site_id)
    const target = job.image_provider_code === ownProviderCode
      ? ownTarget(ctx, job.image_connection_encrypted, job.image_model_code!)
      : await serviceTarget(ctx, job.image_model_code!)
    while (attempts < imageAttempts) {
      attempts += 1
      try {
        const result = await recordCall('image', target, row.prompt, null, beforeCompatibilityRetry =>
          generateImage(target.connection, target.model, row.prompt, target.imageSize, { policy: target.policy, resolve: ctx.resolve, signal, beforeCompatibilityRetry }))
        const stored = await storeImage(db, ctx.mediaDir, result.image, {
          policy: ctx.downloadPolicy ?? strict, ...(ctx.resolve ? { resolve: ctx.resolve } : {}),
          description: { slot: row.slot, articleSlug: article?.slug ?? '', alt: row.alt, subject },
          overlay: row.slot === 0 ? overlays.cover : overlays.inline,
        })
        mediaId = stored.id
        failure = null
        break
      } catch (error) {
        if (error instanceof LeaseLost || signal.aborted) throw new LeaseLost()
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
    if (error instanceof LeaseLost) throw error
    failure = classify(error)
  }
  return save(async tx => {
    const actualVnd = await jobCostVnd(tx, job.id, chargeKey)
    const done = await tx.updateTable('article_images').set(mediaId
      ? { status: 'ready', media_id: mediaId, attempt_count: attempts, error_code: null, error_message: null, lease_token: null, lease_expires_at: null }
      : {
          status: row.media_id ? 'ready' : 'failed', attempt_count: attempts, lease_token: null, lease_expires_at: null,
          error_code: (failure?.code ?? 'image_failed').slice(0, 80),
          error_message: ((row.media_id ? 'Tạo lại không được, vẫn dùng ảnh cũ. ' : '') + (failure?.message ?? 'Không tạo được ảnh.')).slice(0, 1000),
        })
      .where('id', '=', row.id).where('lease_token', '=', claim.leaseToken).where('status', '=', 'generating').executeTakeFirst()
    if (!done.numUpdatedRows) throw new LeaseLost()
    await settleCredits(tx, job.id, actualVnd, chargeKey)
    await finishImageQuota(tx, job.id, mediaId ? 1 : 0, chargeKey)
    await clearOwnImageKey(tx, job.id)
    await emit(tx, job.customer_id, 'job', job.id)
    return mediaId ? 'ready' : 'failed'
  })
}

/** Chỉ sau khi xác nhận đã tiếp quản đúng lease, trong cùng transaction. */
async function abandonCalls(tx: Tx, jobId: string, token: string, now: Date) {
  await tx.updateTable('ai_calls').set({
    status: 'abandoned', finished_at: now, error_code: 'worker_lost',
    cost_source: sql<'pending' | null>`IF(key_mode = 'service', 'pending', NULL)`,
  }).where('job_id', '=', jobId).where('lease_token', '=', token).where('status', '=', 'running').execute()
}

/** Ảnh đang tạo mà worker đã dừng (hết lease): giữ ảnh cũ, báo lỗi, chốt Credit (chờ đối soát nếu có lần gọi dở). */
export async function recoverExpiredImages(ctx: WriterContext, now = new Date()): Promise<number> {
  const rows = await ctx.db.selectFrom('article_images').select(['id', 'job_id', 'media_id', 'lease_token', 'regenerate_count'])
    .where('status', '=', 'generating').where('lease_expires_at', '<', now).limit(50).execute()
  let recovered = 0
  for (const row of rows) {
    const chargeKey = imageChargeKey(row.id, row.regenerate_count)
    const done = await withTransaction(ctx.db, async tx => {
      const updated = await tx.updateTable('article_images').set({
        status: row.media_id ? 'ready' : 'failed', lease_token: null, lease_expires_at: null, error_code: 'worker_lost',
        error_message: (row.media_id ? 'Tạo lại không được, vẫn dùng ảnh cũ. ' : '') + 'Worker dừng giữa chừng khi tạo ảnh. Bấm tạo lại lần nữa.',
      }).where('id', '=', row.id).where('lease_token', '=', row.lease_token!).where('status', '=', 'generating')
        .where('lease_expires_at', '<', now).executeTakeFirst()
      if (!Number(updated.numUpdatedRows)) return false
      await abandonCalls(tx, row.job_id, row.lease_token!, now)
      const actualVnd = await jobCostVnd(tx, row.job_id, chargeKey)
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
    else query = query.where('lease_expires_at', '>', new Date())
    const updated = await query.executeTakeFirst()
    if (!Number(updated.numUpdatedRows)) return 'lost'
    await abandonCalls(tx, jobId, leaseToken, now)
    if (!retry) {
      const actualVnd = await jobCostVnd(tx, jobId)
      await tx.deleteFrom('articles').where('job_id', '=', jobId).execute()
      await tx.deleteFrom('article_images').where('job_id', '=', jobId).where('status', '<>', 'ready').execute()
      if (job.quota_mode === 'articles') await finishArticleQuota(tx, jobId, 'released')
      await settleCredits(tx, jobId, actualVnd)
      await finishImageQuota(tx, jobId, 0)
      // Bài lỗi không gửi webhook: website chỉ nhận bài đã viết xong.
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
    if (!job.lease_expires_at || (expiredBefore ? job.lease_expires_at >= expiredBefore : job.lease_expires_at <= new Date())) return 'lost'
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
    const outcome = await settleFailure(ctx, row.id, row.lease_token!, {
      code: 'worker_lost', message: 'Worker dừng giữa chừng khi đang viết bài.', retryable: true,
    }, now)
    if (outcome !== 'lost') recovered += 1
  }
  return recovered
}
