import 'server-only'
import { answerGaps, composeArticle, evaluateSeo, countArticleWords, researchProviderNames, type Outline, type ResearchReview } from '@crm/core'
import { sql } from '@crm/db'
import type { Context } from './articles'
import { deliveryDescription } from '@/components/articles/format'
import { readProgress, type Progress, type ProgressStep } from './progress'

/** Một mục trong "Nhật ký" của trang bài đang viết. */
export interface LiveLog { at: number, label: string, detail: string, state: 'done' | 'running' | 'stopped' }
export interface LiveFinding { key: string, label: string, message: string, state: 'pass' | 'fix' | 'advice' }
export interface LiveImage { slot: number, alt: string, caption: string | null, status: string, url: string | null }

/**
 * Trang chi tiết khi bài chưa xong: tiến độ (giống modal) cộng kết quả của từng bước đã có trong DB
 * (nguồn đã đọc, dàn ý, điểm SEO, ảnh) và nhật ký. Chỉ đọc, hỏi lại mỗi vài giây.
 */
export interface WritingLive extends Progress {
  /** Bước đang chạy khi bấm Dừng (bài đã dừng). Null nếu dừng khi chưa bắt đầu viết. */
  stoppedStep: ProgressStep | null
  title: string | null
  plan: { title: string, intent: string, audience: string, questions: string[], words: number,
    sections: { heading: string, subheadings: string[], words: number }[] } | null
  research: { status: ResearchReview['status'], sources: { title: string, domain: string }[] } | null
  related: string[]
  queue: { id: string, keyword: string, domain: string | null, current: boolean }[]
  seo: { score: number, passed: number, applicable: number, findings: LiveFinding[], editorial: string } | null
  imageList: LiveImage[]
  log: LiveLog[]
  request: { model: string, voice: string, words: number, images: string, after: string }
  /** Thời gian viết thường gặp (giây) của model này, để ước "còn khoảng". */
  typical: number | null
  canceledAt: number | null
  /** Lúc worker bắt đầu viết (sau khi chờ hàng). */
  writingSince: number | null
}

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }
const vn = (n: number) => n.toLocaleString('vi-VN')

export async function readWritingLive(ctx: Context, id: string): Promise<WritingLive> {
  const progress = await readProgress(ctx, id)
  const { db, env } = ctx
  const [job, saved, inputs, calls, ahead, typical] = await Promise.all([
    db.selectFrom('jobs').select(['tone', 'style', 'mode', 'auto_deliver', 'publish_at', 'scheduled_at', 'started_at', 'available_at',
      'cancel_requested_at', 'completed_at', 'locale', 'customer_id']).where('id', '=', id).executeTakeFirstOrThrow(),
    db.selectFrom('job_progress').select(['outline', 'research_review']).where('job_id', '=', id).executeTakeFirst(),
    db.selectFrom('job_inputs').select('keyword_brief').where('job_id', '=', id).executeTakeFirst(),
    db.selectFrom('ai_calls').select(['stage', 'status', 'requested_at', 'finished_at']).where('job_id', '=', id).orderBy('requested_at').execute(),
    progress.status === 'queued' ? queueAhead(ctx, id) : [],
    ['queued', 'writing', 'scheduled'].includes(progress.status) ? db.selectFrom('jobs')
      .select(sql<number | null>`avg(timestampdiff(second, started_at, completed_at))`.as('seconds'))
      .where('status', '=', 'ready').where('model_code', '=', progress.model).where('started_at', 'is not', null)
      .where('completed_at', '>', new Date(Date.now() - 30 * 86_400_000)).executeTakeFirst() : undefined,
  ])

  const stored = saved?.outline as { outline?: Outline } | null
  const outline = stored?.outline ?? null
  const review = saved?.research_review as ResearchReview | null
  const brief = inputs?.keyword_brief as { related?: string[] } | null
  const hasArticle = progress.status === 'ready' || (progress.status === 'writing' && ['seo_check', 'seo_repair', 'images'].includes(progress.stage ?? ''))
  const composed = hasArticle ? await composeArticle(db, id, env.publicUrl.toString()) : null
  const article = composed?.article

  let seo: WritingLive['seo'] = null
  if (article) {
    const report = evaluateSeo(article, {
      keyword: progress.keyword, siteUrl: 'https://' + progress.domain, locale: job.locale, targetWords: progress.words,
      outline, research: review, coverAlt: article.Image?.Alt,
    })
    const findings: LiveFinding[] = report.findings.filter(item => item.applicable).map(item => ({
      key: item.key, label: item.label, message: item.message,
      state: item.passed ? 'pass' as const : item.advisory ? 'advice' as const : 'fix' as const,
    }))
    if (answerGaps(report)) findings.push({
      key: 'aeo', state: 'fix', label: 'AEO · Câu trả lời',
      message: 'Rà lại mở bài và các câu hỏi trong dàn ý. Chỉ bổ sung khi có căn cứ.',
    })
    const { aeo, geo } = report
    const covered = aeo.answers.filter(a => a.excerpt).length
    const editorial = [
      aeo.direct ? 'AEO · Có câu trả lời ở mở bài' : 'AEO · Xem lại mở bài',
      aeo.answers.length && `${covered}/${aeo.answers.length} câu có đoạn liên quan`,
      `GEO · ${geo.sources} nguồn, ${geo.warningCount} điểm cần xem`,
    ].filter(Boolean).join(' · ')
    seo = { score: report.score, passed: report.passed, applicable: report.applicable, findings, editorial }
  }

  // Bước đang chạy khi dừng: lần gọi AI dở thì là bước đó; gọi xong thì là bước kế tiếp.
  const order = progress.steps
  const callStep: Record<string, ProgressStep> = { outline: 'outline', draft: 'draft', seo_repair: 'seo_repair', image_plan: 'images', image: 'images' }
  const last = calls.at(-1)
  let stoppedStep: ProgressStep | null = null
  if (progress.status === 'canceled' && job.started_at) {
    const step = last && callStep[last.stage]
    stoppedStep = !step ? order[0]! : last.status === 'succeeded' && step !== 'images'
      ? order[Math.min(order.indexOf(step) + 1, order.length - 1)]! : step
  }

  const log = buildLog(progress, job, calls, { outline, review, seo, article: progress.wordCount ?? (article ? countArticleWords(article.Content, job.locale) : null), stoppedStep })
  const plan = outline ? {
    title: outline.title, intent: outline.searchIntent, audience: outline.audience, questions: outline.questions,
    words: outline.sections.reduce((sum, section) => sum + section.estimatedWords, 0),
    sections: outline.sections.map(section => ({ heading: section.heading, subheadings: section.subheadings, words: section.estimatedWords })),
  } : null

  const imageText = !progress.images.total ? 'Không tạo ảnh'
    : [progress.images.cover && '1 ảnh đại diện', progress.images.inline && `${progress.images.inline} ảnh trong bài`].filter(Boolean).join(' + ')
  const after = progress.status === 'ready' || progress.publicationCanceled ? deliveryDescription(progress)
    : job.publish_at ? 'Gửi lúc ' + stampOf(job.publish_at) : job.auto_deliver ? 'Tự gửi về website' : 'Giữ trong CRM'

  return {
    ...progress, stoppedStep,
    title: article?.Title ?? outline?.title ?? null,
    plan,
    research: review ? { status: review.status, sources: review.sources.map(source => ({ title: source.title, domain: host(source.url) })) } : null,
    related: Array.isArray(brief?.related) ? brief.related.slice(0, 8) : [],
    queue: ahead,
    seo,
    imageList: (composed?.images ?? []).map(image => ({ slot: image.slot, alt: image.alt, caption: image.caption, status: image.status, url: image.url })),
    log,
    request: {
      model: progress.model + (progress.ownKey ? ' · key riêng' : ' · key hệ thống'),
      voice: [job.tone, job.style].filter(Boolean).join(' · '), words: progress.words, images: imageText, after,
    },
    typical: typical?.seconds ? Math.round(Number(typical.seconds)) : null,
    canceledAt: progress.status === 'canceled' ? job.completed_at?.getTime() ?? null : null,
    writingSince: job.started_at?.getTime() ?? null,
  }
}

/** Các bài xếp trước trong hàng chờ. Bài của khách khác chỉ hiện là "Bài khác" khi người xem là khách hàng. */
async function queueAhead({ db, actor }: Context, id: string) {
  const self = await db.selectFrom('jobs').select(['available_at', 'customer_id']).where('id', '=', id).executeTakeFirstOrThrow()
  const rows = await db.selectFrom('jobs as j').innerJoin('sites as s', 's.id', 'j.site_id')
    .select(['j.id', 'j.keyword', 'j.customer_id', 's.domain']).where('j.status', '=', 'queued')
    .where(eb => eb.or([eb('j.available_at', '<', self.available_at), eb.and([eb('j.available_at', '=', self.available_at), eb('j.id', '<', id)])]))
    .orderBy('j.available_at', 'desc').orderBy('j.id', 'desc').limit(3).execute()
  const visible = (customer: string) => !actor.customerId || customer === actor.customerId
  return rows.reverse().map(row => visible(row.customer_id)
    ? { id: row.id, keyword: row.keyword, domain: row.domain, current: false }
    : { id: row.id, keyword: 'Bài của khách khác', domain: null, current: false })
}

const stampOf = (at: Date) => {
  const local = new Date(at.getTime() + 25_200_000).toISOString()
  return local.slice(8, 10) + '/' + local.slice(5, 7) + ' ' + local.slice(11, 16)
}

type Call = { stage: string, status: string, requested_at: Date, finished_at: Date | null }
type Facts = { outline: Outline | null, review: ResearchReview | null, seo: WritingLive['seo'], article: number | null, stoppedStep: ProgressStep | null }

function buildLog(progress: Progress, job: { mode: string, started_at: Date | null, scheduled_at: Date | null, completed_at: Date | null },
  calls: Call[], facts: Facts): LiveLog[] {
  const log: LiveLog[] = []
  const created = progress.startedAt
  log.push({ at: created, label: 'Nhận yêu cầu', detail: job.mode === 'scheduled' ? 'Lên lịch' : job.mode === 'rewrite' ? 'Viết lại' : 'Viết ngay', state: 'done' })
  const started = job.started_at?.getTime()
  if (!started) {
    if (progress.status === 'queued' || progress.status === 'scheduled') log.push({ at: progress.serverNow, label: progress.status === 'scheduled' ? 'Chờ đến lịch' : 'Chờ tới lượt',
      detail: progress.queuePosition ? 'vị trí ' + vn(progress.queuePosition) : '', state: 'running' })
    if (progress.status === 'canceled') log.push({ at: progress.finishedAt ?? progress.serverNow, label: 'Đã dừng', detail: 'trước khi viết', state: 'stopped' })
    return log
  }
  log.push({ at: started, label: 'Chờ tới lượt', detail: duration(Math.max(0, Math.round((started - created) / 1000))), state: 'done' })

  const first = (stage: string) => calls.find(call => call.stage === stage)
  const lastDone = (stage: string) => calls.filter(call => call.stage === stage && call.finished_at).at(-1)?.finished_at?.getTime()
  const end = progress.finishedAt
  const stage = progress.status === 'writing' ? progress.stage : null
  const names: Record<ProgressStep, string> = {
    research: 'Nghiên cứu', outline: 'Lập dàn ý', draft: 'Viết nội dung', seo_check: 'Kiểm tra SEO', seo_repair: 'Chỉnh sửa SEO', images: 'Tạo ảnh',
  }
  const doneAt: Partial<Record<ProgressStep, number | undefined>> = {
    research: first('outline')?.requested_at.getTime(),
    outline: lastDone('outline'),
    draft: lastDone('draft'),
    seo_check: (first('seo_repair') ?? first('image_plan') ?? first('image'))?.requested_at.getTime() ?? (progress.status === 'ready' ? end ?? undefined : undefined),
    seo_repair: first('seo_repair') ? lastDone('seo_repair') : undefined,
    images: progress.status === 'ready' ? end ?? undefined : undefined,
  }
  const details: Record<ProgressStep, string> = {
    research: researchNote(facts.review),
    outline: facts.outline ? vn(facts.outline.sections.length) + ' mục' : '',
    draft: facts.article ? vn(facts.article) + ' từ' : '',
    seo_check: facts.seo ? `${facts.seo.score}/100` : '',
    seo_repair: facts.seo && progress.status === 'ready' && progress.seoScore != null ? 'lên ' + progress.seoScore : '',
    images: `${vn(progress.images.done)}/${vn(progress.images.total)} ảnh`,
  }
  for (const step of progress.steps) {
    const at = doneAt[step]
    if (step === stage) {
      log.push({ at: log.at(-1)!.at, label: 'Đang ' + names[step].charAt(0).toLowerCase() + names[step].slice(1), detail: runningDetail(step, progress), state: 'running' })
      break
    }
    if (progress.status === 'canceled' && step === facts.stoppedStep) break
    if (at) log.push({ at, label: names[step], detail: details[step], state: 'done' })
    else if (step === 'seo_repair' && doneAt.seo_check && (doneAt.images || progress.status === 'ready')) continue
  }
  if (progress.status === 'ready' && end) log.push({ at: end, label: 'Viết xong', detail: '', state: 'done' })
  if (progress.status === 'canceled') log.push({ at: end ?? progress.serverNow, label: 'Đã dừng', detail: facts.stoppedStep ? names[facts.stoppedStep] : '', state: 'stopped' })
  return log
}

/** Ghi chú ngắn cho bước nghiên cứu trong Nhật ký. */
export function researchNote(review: ResearchReview | null) {
  if (!review) return ''
  const by = review.provider ? ' · ' + researchProviderNames[review.provider] : ''
  if (review.status === 'found') return vn(review.sources.length) + ' nguồn' + by
  if (review.status === 'disabled') return 'đã tắt'
  if (review.status === 'empty') return 'không có kết quả' + by
  return ({ blocked: 'trang tìm kiếm chặn truy cập tự động', auth: 'API key sai hoặc chưa nhập', quota: 'hết lượt tìm' } as Record<string, string>)[review.reason ?? '']
    ?.concat(by) ?? 'không kết nối được trang tìm kiếm' + by
}

function runningDetail(step: ProgressStep, progress: Progress) {
  if (step === 'images') return `${vn(progress.images.done)}/${vn(progress.images.total)} ảnh`
  if (progress.stopping) return 'đang dừng'
  return ''
}

const duration = (seconds: number) => seconds >= 60 ? `${Math.floor(seconds / 60)} phút ${seconds % 60} giây` : `${seconds} giây`
