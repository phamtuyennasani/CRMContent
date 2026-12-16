import 'server-only'
import { notFound } from 'next/navigation'
import type { JobStatus } from '@crm/core'
import type { Context } from './articles'

export type ProgressStep = 'research' | 'outline' | 'draft' | 'seo_check' | 'seo_repair' | 'images'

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
  quota: { unit: 'credits' | 'articles', held: number, used: number | null, status: 'reserved' | 'used' | 'released' } | null
  ownKey: boolean
}

const secondsBetween = (from?: Date | null, to?: Date | null) =>
  from && to ? Math.max(0, Math.round((to.getTime() - from.getTime()) / 1000)) : undefined

export async function readProgress({ db, actor }: Context, id: string): Promise<Progress> {
  let query = db.selectFrom('jobs as j').innerJoin('sites as s', 's.id', 'j.site_id')
    .select(['j.id', 'j.keyword', 'j.model_code', 'j.target_words', 'j.tone', 'j.status', 'j.writing_stage', 'j.use_research',
      'j.generate_images', 'j.image_cover', 'j.inline_images', 'j.key_mode', 'j.available_at', 'j.started_at', 'j.completed_at', 'j.created_at', 'j.attempt_count',
      'j.error_message', 'j.cancel_requested_at', 's.domain'])
    .where('j.id', '=', id)
  if (actor.customerId) query = query.where('j.customer_id', '=', actor.customerId)
  const job = await query.executeTakeFirst()
  if (!job) notFound()

  const [calls, images, quota, article, ahead] = await Promise.all([
    db.selectFrom('ai_calls').select(['stage', 'status', 'requested_at', 'finished_at'])
      .where('job_id', '=', id).orderBy('requested_at').execute(),
    job.generate_images ? db.selectFrom('article_images').select(['status']).where('job_id', '=', id).where('status', '!=', 'removed').execute() : [],
    db.selectFrom('quota_reservations').select(['quota_mode', 'status', 'amount', 'held_amount']).where('job_id', '=', id).where('charge_key', '=', 'article').execute(),
    job.status === 'ready' ? db.selectFrom('articles').select(['seo_score', 'content']).where('job_id', '=', id).executeTakeFirst() : undefined,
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
  const imagesAt = first('image')
  const durations: Progress['durations'] = {
    research: job.use_research ? secondsBetween(job.started_at, outlineAt) : undefined,
    outline: secondsBetween(outlineAt, last('outline')),
    draft: secondsBetween(first('draft'), draftEnd),
    seo_check: secondsBetween(draftEnd, repairAt ?? imagesAt ?? job.completed_at),
    seo_repair: secondsBetween(repairAt, last('seo_repair')),
    images: secondsBetween(imagesAt, job.completed_at),
  }

  // Bài lỗi không còn writing_stage: lấy bước của lần gọi AI cuối, hoặc bước đầu tiên nếu chưa gọi.
  const callStep: Record<string, ProgressStep> = { outline: 'outline', draft: 'draft', seo_repair: 'seo_repair', image: 'images' }
  const lastCall = calls.at(-1)
  const stopped: ProgressStep | undefined = (job.writing_stage as ProgressStep | null) ?? (lastCall && callStep[lastCall.stage])
  const failedStep = job.status === 'failed' ? stopped ?? steps[0]! : null

  const service = quota.filter(row => row.quota_mode === 'credits' || row.quota_mode === 'articles')
  const sum = (values: (string | number | null)[]) => values.reduce<number>((total, value) => total + Number(value ?? 0), 0)
  const status = service.some(row => row.status === 'reserved') ? 'reserved' : service.some(row => row.status === 'used') ? 'used' : 'released'
  const words = article?.content ? article.content.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length : null

  return {
    id: job.id, keyword: job.keyword, domain: job.domain, model: job.model_code, words: job.target_words, tone: job.tone,
    status: job.status, stopping: job.status === 'writing' && job.cancel_requested_at !== null, stage: job.status === 'writing' ? job.writing_stage as ProgressStep | null : null, steps,
    durations: Object.fromEntries(Object.entries(durations).filter(([, value]) => value !== undefined)), failedStep,
    queuePosition: ahead ? Number(ahead.n) + 1 : null,
    images: { done: images.filter(image => image.status === 'ready').length, total: images.length || (job.generate_images ? (job.image_cover ? 1 : 0) + job.inline_images : 0),
      cover: Boolean(job.image_cover), inline: job.inline_images },
    startedAt: job.created_at.getTime(), finishedAt: job.completed_at?.getTime() ?? null, serverNow: Date.now(),
    attempts: job.attempt_count, error: job.error_message, seoScore: article?.seo_score ?? null, wordCount: words,
    quota: service.length ? {
      unit: service[0]!.quota_mode as 'credits' | 'articles',
      held: sum(service.map(row => row.held_amount ?? row.amount)),
      used: status === 'reserved' ? null : sum(service.filter(row => row.status === 'used').map(row => row.amount)),
      status,
    } : null,
    ownKey: job.key_mode === 'own',
  }
}
