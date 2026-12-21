import 'server-only'
import { notFound } from 'next/navigation'
import { countArticleWords, type SeoReport, ownProviderCode, type DeliveryStatus, type JobStatus } from '@crm/core'
import type { Context } from './articles'

export type ProgressStep = 'research' | 'outline' | 'draft' | 'seo_check' | 'seo_repair' | 'images'

export type ProgressQuota = {
  unit: 'credits' | 'articles' | 'images'
  held: number
  used: number | null
  status: 'reserved' | 'used' | 'released'
  pending: boolean
}

/** Tiến độ một bài cho modal "Đang tạo bài viết". Chỉ đọc dữ liệu nhẹ để hỏi lại mỗi vài giây. */
export interface Progress {
  id: string
  keyword: string
  domain: string
  model: string
  words: number
  tone: string
  status: JobStatus
  /** Đã bấm "Dừng viết", worker đang dừng bước đang chạy. */
  stopping: boolean
  stage: ProgressStep | null
  steps: ProgressStep[]
  /** Giây đã chạy mỗi bước đã xong, suy ra từ các lần gọi AI. */
  durations: Partial<Record<ProgressStep, number>>
  /** Bước dừng khi lỗi. */
  failedStep: ProgressStep | null
  queuePosition: number | null
  images: { done: number, total: number, cover: boolean, inline: number }
  startedAt: number
  finishedAt: number | null
  serverNow: number
  attempts: number
  error: string | null
  seoScore: number | null
  wordCount: number | null
  reviewRequired?: boolean
  quota: ProgressQuota | null
  imageQuota: ProgressQuota | null
  ownKey: boolean
  ownImages: boolean
  autoDeliver: boolean
  publicationCanceled: boolean
  deliveryHistoryRemoved: boolean
  delivery: DeliveryStatus | null
}

const secondsBetween = (from?: Date | null, to?: Date | null) =>
  from && to ? Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000)) : undefined

export async function readProgress({ db, actor }: Context, id: string): Promise<Progress> {
  let query = db.selectFrom('jobs as j').innerJoin('sites as s', 's.id', 'j.site_id')
    .leftJoin('deliveries as d', join => join.onRef('d.job_id', '=', 'j.id').on('d.event', '=', 'article.ready'))
    .select(['j.id', 'j.keyword', 'j.locale', 'j.model_code', 'j.target_words', 'j.tone', 'j.status', 'j.writing_stage', 'j.use_research',
      'j.generate_images', 'j.image_cover', 'j.inline_images', 'j.key_mode', 'j.available_at', 'j.started_at', 'j.completed_at', 'j.created_at', 'j.attempt_count',
      'j.error_message', 'j.cancel_requested_at', 's.domain', 'j.image_provider_code', 'j.auto_deliver',
      'j.publication_canceled_at', 'j.delivery_history_removed_at', 'd.status as delivery'])
    .where('j.id', '=', id)
  if (actor.customerId) query = query.where('j.customer_id', '=', actor.customerId)
  const job = await query.executeTakeFirst()
  if (!job) notFound()

  const [calls, images, quota, article, ahead] = await Promise.all([
    db.selectFrom('ai_calls').select(['stage', 'status', 'requested_at', 'finished_at'])
      .where('job_id', '=', id).orderBy('requested_at').execute(),
    job.generate_images ? db.selectFrom('article_images').select(['status']).where('job_id', '=', id).where('status', '!=', 'removed').execute() : [],
    db.selectFrom('quota_reservations').select(['charge_key', 'quota_mode', 'status', 'amount', 'held_amount', 'pending_reason'])
      .where('job_id', '=', id).where('charge_key', 'in', ['article', 'images']).execute(),
    job.status === 'ready' ? db.selectFrom('articles').select(['seo_score', 'seo_report', 'content']).where('job_id', '=', id).executeTakeFirst() : undefined,
    job.status === 'queued' ? db.selectFrom('jobs').select(eb => eb.fn.countAll().as('n')).where('status', '=', 'queued')
      .where(eb => eb.or([eb('available_at', '<', job.available_at), eb.and([eb('available_at', '=', job.available_at), eb('id', '<', job.id)])]))
      .executeTakeFirstOrThrow() : undefined,
  ])

  const steps: ProgressStep[] = [...(job.use_research ? ['research' as const] : []), 'outline', 'draft', 'seo_check', 'seo_repair',
    ...(job.generate_images ? ['images' as const] : [])]
  const first = (stage: string) => calls.find(call => call.stage === stage)?.requested_at
  const last = (stage: string) => calls.filter(call => call.stage === stage).map(call => call.finished_at).filter(Boolean).at(-1)
  const outlineAt = first('outline')
  const draftEnd = last('draft')
  const repairAt = first('seo_repair')
  // Bước ảnh bắt đầu từ lần soạn mô tả ảnh; bài cũ soạn mô tả ngay trong dàn ý nên chỉ có lần tạo ảnh.
  const imagesAt = first('image_plan') ?? first('image')
  const durations: Progress['durations'] = {
    research: job.use_research ? secondsBetween(job.started_at, outlineAt) : undefined,
    outline: secondsBetween(outlineAt, last('outline')),
    draft: secondsBetween(first('draft'), draftEnd),
    seo_check: secondsBetween(draftEnd, repairAt ?? imagesAt ?? job.completed_at),
    seo_repair: secondsBetween(repairAt, last('seo_repair')),
    images: secondsBetween(imagesAt, job.completed_at),
  }

  // Bài lỗi không còn writing_stage: lấy bước của lần gọi AI cuối, hoặc bước đầu tiên nếu chưa gọi.
  const callStep: Record<string, ProgressStep> = { outline: 'outline', draft: 'draft', seo_repair: 'seo_repair', image_plan: 'images', image: 'images' }
  const lastCall = calls.at(-1)
  const stopped: ProgressStep | undefined = (job.writing_stage as ProgressStep | null) ?? (lastCall && callStep[lastCall.stage])
  const failedStep = job.status === 'failed' ? stopped ?? steps[0]! : null

  function charge(key: 'article' | 'images'): ProgressQuota | null {
    const row = quota.find(q => q.charge_key === key)
    return row ? {
      unit: row.quota_mode, held: Number(row.held_amount ?? row.amount), status: row.status, pending: Boolean(row.pending_reason),
      used: row.status === 'reserved' ? null : row.status === 'used' ? Number(row.amount) : 0,
    } : null
  }
  const report = article?.seo_report as unknown as SeoReport | null
  const words = article?.content ? countArticleWords(article.content, job.locale) : null

  return {
    id: job.id, keyword: job.keyword, domain: job.domain, model: job.model_code, words: job.target_words, tone: job.tone,
    status: job.status, stopping: job.status === 'writing' && job.cancel_requested_at !== null, stage: job.status === 'writing' ? job.writing_stage as ProgressStep | null : null, steps,
    durations: Object.fromEntries(Object.entries(durations).filter(([, value]) => value !== undefined)), failedStep,
    queuePosition: ahead ? Number(ahead.n) + 1 : null,
    images: { done: images.filter(image => image.status === 'ready').length, total: images.length || (job.generate_images ? (job.image_cover ? 1 : 0) + job.inline_images : 0),
      cover: Boolean(job.image_cover), inline: job.inline_images },
    startedAt: job.created_at.getTime(), finishedAt: job.completed_at?.getTime() ?? null, serverNow: Date.now(),
    attempts: job.attempt_count, error: job.error_message, seoScore: article?.seo_score ?? null, wordCount: words, reviewRequired: Boolean(report?.reviewRequired),
    quota: charge('article'), imageQuota: charge('images'),
    ownKey: job.key_mode === 'own', ownImages: job.image_provider_code === ownProviderCode,
    autoDeliver: Boolean(job.auto_deliver), delivery: job.delivery,
    publicationCanceled: Boolean(job.publication_canceled_at), deliveryHistoryRemoved: Boolean(job.delivery_history_removed_at),
  }
}
