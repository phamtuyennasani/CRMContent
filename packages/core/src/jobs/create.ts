import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ER_DUP_ENTRY, mysqlErrno, withTransaction, type Database, type Tx } from '@crm/db'
import { availableModels } from '../ai/providers.ts'
import { digest } from '../crypto.ts'
import { notFound, UserError } from '../errors.ts'
import type { CrmMode, Role } from '../mode.ts'
import { articleLength, planActive, planOf, type Plan } from '../customers/plan.ts'
import { creditHold, releaseQuota, reserveQuota, settleCredits, type CreditHold } from '../customers/quota.ts'
import { jobCostVnd } from './cost.ts'

/**
 * Tạo bài: "Viết ngay" hoặc "Lên lịch", tùy chọn tự gửi về website, chọn key (của hệ thống hoặc key riêng),
 * tùy chọn tạo ảnh. Giữ hạn mức trong cùng transaction với bài.
 */

export interface Actor {
  mode: CrmMode
  role: Role
  /** Khách hàng đang đăng nhập; null với quản trị. */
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
  /** Model ảnh của hệ thống; bỏ trống dùng model mặc định. */
  imageModel?: string
  /** Idempotency-Key. Gửi lại cùng mã và cùng nội dung thì trả về bài cũ. */
  clientRequestId?: string
}

export interface CreatedJob {
  jobId: string
  status: 'scheduled' | 'queued'
  /** Đã tồn tại từ lần gửi trước với cùng Idempotency-Key. */
  replayed: boolean
}

/** Khách hàng tự hẹn giờ: viết sớm 15 phút để giao đúng giờ hẹn. Quản trị và API: đến giờ mới viết. */
export const customerLeadMs = 15 * 60_000
/** Mỗi khách tối đa 100 bài đang chờ hoặc đang viết. */
export const maxPendingJobs = 100
/** Model của key riêng được ghi vào cột provider_code dưới mã này. */
export const ownProviderCode = 'own'

const fields = z.object({
  keyword: z.string().trim().min(2, 'Nhập từ khóa chính.').max(500, 'Từ khóa tối đa 500 ký tự.'),
  tone: z.string().trim().max(240, 'Giọng văn tối đa 240 ký tự.').optional().transform(value => value || 'Thân thiện, chuyên nghiệp'),
  style: z.string().trim().max(500, 'Phong cách tối đa 500 ký tự.').optional().transform(value => value || 'Bài viết chuẩn SEO, dễ đọc'),
  length: z.number().int('Độ dài phải là số nguyên.').min(articleLength.min, `Độ dài từ ${articleLength.min} từ.`).max(articleLength.max, `Độ dài tối đa ${articleLength.max.toLocaleString('vi-VN')} từ.`),
  instructions: z.string().trim().max(4000, 'Yêu cầu bổ sung tối đa 4.000 ký tự.').nullish().transform(value => value || null),
  locale: z.string().trim().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/, 'Mã ngôn ngữ không hợp lệ.').optional().transform(value => value || 'vi'),
  clientRequestId: z.string().trim().regex(/^[\x21-\x7e]{8,160}$/, 'Idempotency-Key dài 8–160 ký tự.').optional(),
})

interface Resolved {
  keyMode: 'own' | 'service'
  quotaMode: 'articles' | 'credits' | 'unlimited' | null
  providerCode: string
  modelCode: string
  connection: string | null
  image: { providerCode: string, modelCode: string, connection: string | null } | null
  credit: CreditHold | undefined
}

async function resolveKeys(db: Database, actor: Actor, customerId: string, input: CreateJobInput, words: number, when: Date): Promise<Resolved> {
  const customer = await db.selectFrom('customers').selectAll().where('id', '=', customerId).executeTakeFirstOrThrow()
  const models = (await db.selectFrom('customer_models').select('model_code').where('customer_id', '=', customerId).execute()).map(row => row.model_code)
  const plan: Plan = planOf(customer, models)

  if (input.key.source === 'own') {
    if (actor.mode !== 'company') throw new UserError('not_available', 'Key riêng chỉ có ở chế độ công ty.')
    let query = db.selectFrom('customer_ai_connections').select(['id', 'model', 'connection_encrypted'])
      .where('customer_id', '=', customerId).where('purpose', '=', 'text')
    query = input.key.connectionId ? query.where('id', '=', input.key.connectionId) : query.where('is_default', '=', 1)
    const connection = await query.executeTakeFirst()
    if (!connection) throw new UserError('not_available', 'Khách hàng chưa có API key riêng để viết bài. Thêm key ở "Gói & API key".')
    let image: Resolved['image'] = null
    if (input.generateImages) {
      // Bài viết bằng key riêng thì ảnh cũng dùng key riêng, không trộn với key của công ty.
      const own = await db.selectFrom('customer_ai_connections').select(['model', 'connection_encrypted'])
        .where('customer_id', '=', customerId).where('purpose', '=', 'image').where('is_default', '=', 1).executeTakeFirst()
      if (!own) throw new UserError('not_available', 'Chưa có API key tạo ảnh riêng. Thêm key tạo ảnh hoặc bỏ chọn "Tạo ảnh".')
      image = { providerCode: ownProviderCode, modelCode: own.model, connection: own.connection_encrypted }
    }
    return { keyMode: 'own', quotaMode: null, providerCode: ownProviderCode, modelCode: connection.model, connection: connection.connection_encrypted, image, credit: undefined }
  }

  if (plan.kind === 'own') throw new UserError('not_allowed', 'Gói của khách chỉ dùng API key riêng. Chọn key riêng hoặc đổi gói.')
  if (!planActive(plan, when)) throw new UserError('not_allowed', 'Ngày viết nằm ngoài thời hạn gói.')
  if (plan.maxLength !== null && words > plan.maxLength) {
    throw new UserError('not_allowed', `Gói hiện tại cho phép tối đa ${plan.maxLength.toLocaleString('vi-VN')} từ mỗi bài.`)
  }
  const text = await availableModels(db, 'text')
  if (!text.length) throw new UserError('not_available', 'Chưa có model viết bài nào đang bật. Thêm nhà cung cấp API và chọn model trước.')
  const wanted = input.key.model
  const model = wanted ? text.find(item => item.code === wanted) : text.find(item => item.isDefault) ?? text[0]
  if (!model) throw new UserError('not_available', 'Model này không tồn tại hoặc đang tắt.')
  if (plan.kind === 'articles' && !plan.models.includes(model.code)) throw new UserError('not_allowed', 'Gói hiện tại chưa được dùng model này.')

  let image: Resolved['image'] = null
  if (input.generateImages) {
    if (actor.mode === 'company' && !customer.allow_images) throw new UserError('not_allowed', 'Khách hàng chưa được phép tạo ảnh.')
    const images = await availableModels(db, 'image')
    if (!images.length) throw new UserError('not_available', 'Chưa cài model tạo ảnh.')
    const picked = input.imageModel ? images.find(item => item.code === input.imageModel) : images.find(item => item.isDefault) ?? images[0]
    if (!picked) throw new UserError('not_available', 'Model ảnh này không tồn tại hoặc đang tắt.')
    image = { providerCode: picked.providerCode, modelCode: picked.code, connection: null }
  }

  const credit = plan.kind === 'credits'
    ? await creditHold(db, { creditValueVnd: plan.creditValueVnd, maxLength: plan.maxLength, words, textModel: model.code, imageModel: image?.modelCode ?? null, at: when })
    : undefined
  return { keyMode: 'service', quotaMode: plan.kind, providerCode: model.providerCode, modelCode: model.code, connection: null, image, credit }
}

async function emit(tx: Tx, customerId: string, jobId: string) {
  await tx.insertInto('realtime_events').values({ customer_id: customerId, topic: 'job', entity_id: jobId }).execute()
}

/** Bài viết lại hoặc thử lại nằm chung nhóm với bài gốc. */
interface JobLink {
  groupId: string
  sourceJobId?: string
  retryOfJobId?: string
}

export async function createJob(db: Database, actor: Actor, input: CreateJobInput, now = new Date(), link?: JobLink): Promise<CreatedJob> {
  const parsed = fields.safeParse(input)
  if (!parsed.success) throw new UserError('invalid_input', parsed.error.issues[0]?.message ?? 'Yêu cầu viết bài không hợp lệ.')
  const values = parsed.data

  let siteQuery = db.selectFrom('sites').select(['id', 'customer_id', 'webhook_url', 'webhook_secret_encrypted']).where('id', '=', input.siteId)
  if (actor.customerId) siteQuery = siteQuery.where('customer_id', '=', actor.customerId)
  const site = await siteQuery.executeTakeFirst()
  if (!site) throw notFound('website')

  const at = input.scheduleAt ?? null
  if (at && (Number.isNaN(at.getTime()) || at.getTime() < now.getTime() + 60_000)) throw new UserError('invalid_input', 'Giờ hẹn phải sau thời điểm hiện tại ít nhất 1 phút.')
  if (at && at.getTime() > now.getTime() + 366 * 86_400_000) throw new UserError('invalid_input', 'Chỉ hẹn giờ trong vòng một năm.')
  if (input.autoDeliver && !(site.webhook_url && site.webhook_secret_encrypted)) {
    throw new UserError('not_available', 'Website chưa sẵn sàng nhận bài: cần URL webhook và khóa webhook. Tắt "Tự gửi về website" hoặc hoàn tất bước 3 ở trang website.')
  }
  const when = at ?? now
  const resolved = await resolveKeys(db, actor, site.customer_id, input, values.length, when)

  const clientRequestId = values.clientRequestId ?? randomUUID()
  const requestHash = digest(JSON.stringify([values.keyword, values.tone, values.style, values.length, values.instructions, values.locale,
    at?.toISOString() ?? null, input.autoDeliver, input.key, Boolean(input.generateImages), input.imageModel ?? null]))
  const jobId = randomUUID()
  const groupId = link?.groupId ?? randomUUID()
  const availableAt = at ? new Date(Math.max(now.getTime(), at.getTime() - (actor.role === 'customer' ? customerLeadMs : 0))) : now
  const status = at ? 'scheduled' as const : 'queued' as const

  try {
    return await withTransaction(db, async tx => {
      const existing = await tx.selectFrom('jobs').select(['id', 'request_hash', 'status'])
        .where('site_id', '=', site.id).where('client_request_id', '=', clientRequestId).executeTakeFirst()
      if (existing) {
        if (existing.request_hash !== requestHash) throw new UserError('conflict', 'Idempotency-Key này đã dùng cho một yêu cầu khác.')
        return { jobId: existing.id, status: existing.status === 'scheduled' ? 'scheduled' : 'queued', replayed: true }
      }
      // Khóa khách hàng: đếm bài đang chờ và giữ hạn mức không bị chen ngang.
      await tx.selectFrom('customers').select('id').where('id', '=', site.customer_id).forUpdate().executeTakeFirstOrThrow()
      const pending = await tx.selectFrom('jobs').select(eb => eb.fn.countAll<number>().as('n'))
        .where('customer_id', '=', site.customer_id).where('status', 'in', ['scheduled', 'queued', 'writing']).executeTakeFirstOrThrow()
      if (Number(pending.n) >= maxPendingJobs) throw new UserError('too_many_attempts', `Đã có ${maxPendingJobs} bài đang chờ. Đợi bớt bài rồi tạo thêm.`)

      if (!link) await tx.insertInto('article_groups').values({ id: groupId, customer_id: site.customer_id, site_id: site.id, original_locale: values.locale }).execute()
      await tx.insertInto('jobs').values({
        id: jobId, customer_id: site.customer_id, site_id: site.id, group_id: groupId, client_request_id: clientRequestId, request_hash: requestHash,
        mode: at ? 'scheduled' : link?.sourceJobId ? 'rewrite' : 'preview', source_job_id: link?.sourceJobId ?? null,
        retry_of_job_id: link?.retryOfJobId ?? null, locale: values.locale, keyword: values.keyword, tone: values.tone, style: values.style,
        target_words: values.length, use_research: 0, provider_code: resolved.providerCode, model_code: resolved.modelCode,
        key_mode: resolved.keyMode, quota_mode: resolved.quotaMode, connection_encrypted: resolved.connection,
        generate_images: resolved.image ? 1 : 0, image_provider_code: resolved.image?.providerCode ?? null,
        image_model_code: resolved.image?.modelCode ?? null, image_connection_encrypted: resolved.image?.connection ?? null,
        status, auto_deliver: input.autoDeliver ? 1 : 0, available_at: availableAt, scheduled_at: at,
        publish_at: at && input.autoDeliver ? at : null, created_at: now,
      }).execute()
      await tx.insertInto('job_inputs').values({ job_id: jobId, instructions: values.instructions, exclude_content_ids: '[]' }).execute()
      if (!link) await tx.updateTable('article_groups').set({ original_job_id: jobId }).where('id', '=', groupId).execute()
      await reserveQuota(tx, { customerId: site.customer_id, jobId, when, keyMode: resolved.keyMode, ...(resolved.credit ? { credit: resolved.credit } : {}) })
      await emit(tx, site.customer_id, jobId)
      return { jobId, status, replayed: false }
    })
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new UserError('conflict', 'Yêu cầu này vừa được gửi. Tải lại danh sách bài.')
    throw error
  }
}

/** Hủy bài đang chờ hoặc đã lên lịch. Bài đang viết không hủy được. Hoàn hạn mức đã giữ. */
export async function cancelJob(db: Database, actor: Actor, jobId: string, now = new Date()): Promise<void> {
  await withTransaction(db, async tx => {
    let query = tx.selectFrom('jobs').select(['id', 'customer_id', 'status', 'quota_mode', 'attempt_count']).where('id', '=', jobId)
    if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
    const job = await query.forUpdate().executeTakeFirst()
    if (!job) throw notFound('bài viết')
    if (job.status === 'writing') throw new UserError('conflict', 'Bài đang được viết, không hủy được. Đợi viết xong rồi xóa nếu không cần.')
    if (job.status !== 'scheduled' && job.status !== 'queued') throw new UserError('conflict', 'Chỉ hủy được bài đang chờ hoặc đã lên lịch.')
    await tx.updateTable('jobs').set({
      status: 'canceled', completed_at: now, connection_encrypted: null, image_connection_encrypted: null,
    }).where('id', '=', jobId).execute()
    // Bài đang chờ thử lại có thể đã tốn tiền AI ở lần trước: gói Credit trừ phần đã tiêu.
    if (job.quota_mode === 'credits' && job.attempt_count > 0) await settleCredits(tx, jobId, await jobCostVnd(tx, jobId))
    else await releaseQuota(tx, jobId)
    await emit(tx, job.customer_id, jobId)
  })
}
