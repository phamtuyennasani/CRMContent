import { randomUUID } from 'node:crypto'
import { withTransaction, type Database, type Tx } from '@crm/db'
import { notFound, UserError } from '../errors.ts'
import { cleanArticle, InvalidArticle } from '../writing/article.ts'
import { plainText } from '../writing/article-html.ts'
import type { Outline } from '../writing/prompts.ts'
import type { ResearchReview } from '../writing/research.ts'
import { countArticleWords, evaluateSeo, type SeoReport } from '../writing/seo.ts'
import type { Actor } from './create.ts'
import { composeArticle } from './manage.ts'

/**
 * Sửa tay bài đã viết xong: tiêu đề, mô tả, đường dẫn, từ khóa và nội dung. Không gọi AI, không trừ hạn mức.
 * Mỗi lần lưu giữ lại bản trước đó để khôi phục; bản cũ nhất là bài AI viết. Điểm SEO được chấm lại theo bài đã sửa.
 */

export interface ArticleEdit {
  title: string
  seoTitle: string
  /** Tóm tắt hiện dưới tiêu đề (trường Desc gửi về website). */
  summary: string
  /** Mô tả SEO. */
  description: string
  slug: string
  keywords: string[]
  /** HTML của bài, không gồm ảnh: ảnh được ghép theo đề mục khi xem và khi gửi. */
  content: string
}

export interface EditableArticle extends ArticleEdit {
  /** Dấu phiên bản. Gửi lại khi lưu, để không ghi đè lần sửa của người khác. */
  version: string
  editedAt: Date | null
}

export interface ArticleRevision {
  id: string
  title: string
  words: number
  /** Lúc bản này bị thay bằng bản mới. */
  replacedAt: Date
  replacedBy: string | null
  /** Bản cũ nhất còn giữ: bài AI viết, trước mọi lần sửa. */
  original: boolean
}

/** Giữ bản AI viết và các bản gần nhất. */
export const maxRevisions = 20

const limits = { title: 350, seoTitle: 350, summary: 1000, description: 1000, slug: 220, keyword: 300, keywords: 50, content: 180_000 }

async function lockArticle(tx: Tx, actor: Actor, jobId: string) {
  let query = tx.selectFrom('jobs').select(['id', 'customer_id', 'site_id', 'status', 'keyword', 'locale', 'target_words']).where('id', '=', jobId)
  if (actor.customerId) query = query.where('customer_id', '=', actor.customerId)
  const job = await query.forUpdate().executeTakeFirst()
  if (!job) throw notFound('bài viết')
  if (job.status !== 'ready') throw new UserError('conflict', 'Chỉ sửa được bài đã viết xong.')
  // Bài chờ tới giờ đăng vẫn sửa được: nội dung gửi đi được đọc lúc gửi. Chỉ chặn khi đang gửi dở.
  const sending = await tx.selectFrom('deliveries').select('id').where('job_id', '=', jobId).where('status', '=', 'sending').executeTakeFirst()
  if (sending) throw new UserError('conflict', 'Bài đang được gửi về website. Đợi gửi xong rồi sửa.')
  const article = await tx.selectFrom('articles').selectAll().where('job_id', '=', jobId).forUpdate().executeTakeFirst()
  if (!article) throw notFound('nội dung bài viết')
  return { job, article }
}

const versionOf = (article: { updated_at: Date }) => article.updated_at.toISOString()

/** Nội dung đang lưu để đưa vào khung sửa. */
export async function editableArticle(db: Database, actor: Actor, jobId: string): Promise<EditableArticle> {
  let query = db.selectFrom('jobs as j').leftJoin('articles as a', 'a.job_id', 'j.id')
    .select(['j.status', 'a.title', 'a.seo_title', 'a.summary', 'a.description', 'a.slug', 'a.keywords', 'a.content', 'a.updated_at', 'a.edited_at']).where('j.id', '=', jobId)
  if (actor.customerId) query = query.where('j.customer_id', '=', actor.customerId)
  const row = await query.executeTakeFirst()
  if (!row) throw notFound('bài viết')
  if (row.status !== 'ready' || row.title === null || row.updated_at === null) throw new UserError('conflict', 'Chỉ sửa được bài đã viết xong.')
  return {
    title: row.title, seoTitle: row.seo_title ?? row.title, summary: row.summary!, description: row.description!, slug: row.slug!,
    keywords: row.keywords as string[], content: row.content!, version: row.updated_at.toISOString(), editedAt: row.edited_at,
  }
}

function validate(input: ArticleEdit) {
  const text = (value: unknown) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : ''
  const title = text(input.title)
  const seoTitle = text(input.seoTitle) || title
  const summary = text(input.summary)
  const description = text(input.description)
  const slug = text(input.slug)
  const keywords = [...new Set((Array.isArray(input.keywords) ? input.keywords : []).map(text).filter(Boolean))]
  // Trình duyệt tạo <div> cho dòng mới ở một số trường hợp; bài chỉ dùng <p>.
  const content = typeof input.content === 'string' ? input.content.replace(/<(\/?)div(?=[\s>])/gi, '<$1p') : ''
  const check = (ok: boolean, message: string) => { if (!ok) throw new UserError('invalid_input', message) }
  check(!!title && title.length <= limits.title, `Tiêu đề từ 1 đến ${limits.title} ký tự.`)
  check(seoTitle.length <= limits.seoTitle, `Tiêu đề SEO tối đa ${limits.seoTitle} ký tự.`)
  check(!!summary && summary.length <= limits.summary, `Tóm tắt từ 1 đến ${limits.summary.toLocaleString('vi-VN')} ký tự.`)
  check(!!description && description.length <= limits.description, `Mô tả SEO từ 1 đến ${limits.description.toLocaleString('vi-VN')} ký tự.`)
  check(!!slug && slug.length <= limits.slug, `Đường dẫn từ 1 đến ${limits.slug} ký tự.`)
  check(keywords.length >= 1 && keywords.length <= limits.keywords, `Nhập từ 1 đến ${limits.keywords} từ khóa liên quan.`)
  check(keywords.every(keyword => keyword.length <= limits.keyword), `Mỗi từ khóa tối đa ${limits.keyword} ký tự.`)
  check(content.length <= limits.content, 'Nội dung bài quá dài.')
  check(!!plainText(content), 'Nội dung bài không được để trống.')
  try {
    // Cùng bộ lọc HTML với bài AI viết: bỏ thẻ và thuộc tính không an toàn, bỏ ảnh dán vào.
    return cleanArticle({ Title: title, SeoTitle: seoTitle, Content: content, Slug: slug, Desc: summary, Description: description, Keywords: keywords })
  } catch (error) {
    if (error instanceof InvalidArticle) {
      throw new UserError('invalid_input', error.fields.includes('Slug') ? 'Đường dẫn chỉ gồm chữ không dấu, số và dấu gạch ngang.' : 'Nội dung bài không hợp lệ. Kiểm tra lại các ô đã sửa.')
    }
    throw error
  }
}

async function save(tx: Tx, locked: Awaited<ReturnType<typeof lockArticle>>, input: ArticleEdit, userId: string | null, now: Date): Promise<boolean> {
  const { job, article: current } = locked
  const next = validate(input)
  const same = next.Title === current.title && next.SeoTitle === (current.seo_title ?? current.title) && next.Content === current.content && next.Slug === current.slug
    && next.Desc === current.summary && next.Description === current.description && JSON.stringify(next.Keywords) === JSON.stringify(current.keywords)
  if (same) return false
  await tx.insertInto('article_revisions').values({
    id: randomUUID(), job_id: job.id, title: current.title, seo_title: current.seo_title, content: current.content, slug: current.slug,
    summary: current.summary, description: current.description, keywords: JSON.stringify(current.keywords), created_by: userId, created_at: now,
  }).execute()
  const kept = await tx.selectFrom('article_revisions').select('id').where('job_id', '=', job.id).orderBy('created_at').orderBy('id').execute()
  const extra = kept.slice(1, Math.max(1, kept.length - (maxRevisions - 1))).map(row => row.id)
  if (extra.length) await tx.deleteFrom('article_revisions').where('id', 'in', extra).execute()

  await tx.updateTable('articles').set({
    title: next.Title, seo_title: next.SeoTitle, content: next.Content, slug: next.Slug, summary: next.Desc, description: next.Description,
    keywords: JSON.stringify(next.Keywords), edited_at: now,
  }).where('job_id', '=', job.id).execute()

  // Chấm lại SEO như lúc viết xong: dùng dàn ý và nguồn nghiên cứu đã lưu, tính cả ảnh đang có trong bài.
  const site = await tx.selectFrom('sites').select('domain').where('id', '=', job.site_id).executeTakeFirstOrThrow()
  const progress = await tx.selectFrom('job_progress').select(['outline', 'research_review']).where('job_id', '=', job.id).executeTakeFirst()
  const composed = await composeArticle(tx, job.id, '')
  const previous = current.seo_report as SeoReport | null
  const report = evaluateSeo(composed?.article ?? next, {
    keyword: current.focus_keyword ?? job.keyword, locale: job.locale, siteUrl: site.domain, targetWords: job.target_words,
    outline: (progress?.outline as { outline?: Outline } | null)?.outline ?? null, research: progress?.research_review as ResearchReview | null ?? null,
    ...(composed?.article.Image ? { coverAlt: composed.article.Image.Alt } : {}),
  })
  await tx.updateTable('articles').set({
    seo_score: report.score, seo_report: JSON.stringify({ ...report, ...(previous?.autoDeliveryHeld !== undefined ? { autoDeliveryHeld: previous.autoDeliveryHeld } : {}) }),
  }).where('job_id', '=', job.id).execute()
  await tx.insertInto('realtime_events').values({ customer_id: job.customer_id, topic: 'job', entity_id: job.id }).execute()
  return true
}

/** Lưu bài đã sửa. Không có gì thay đổi thì không tạo bản lưu. Trả về dấu phiên bản mới. */
export async function editArticle(db: Database, actor: Actor, jobId: string, input: ArticleEdit & { version: string }, userId: string | null, now = new Date()): Promise<{ version: string, changed: boolean }> {
  return withTransaction(db, async tx => {
    const locked = await lockArticle(tx, actor, jobId)
    if (versionOf(locked.article) !== input.version) throw new UserError('conflict', 'Bài vừa được sửa ở nơi khác. Tải lại trang để xem bản mới nhất rồi sửa tiếp.')
    const changed = await save(tx, locked, input, userId, now)
    const saved = await tx.selectFrom('articles').select('updated_at').where('job_id', '=', jobId).executeTakeFirstOrThrow()
    return { version: versionOf(saved), changed }
  })
}

/** Các bản trước của bài, mới nhất trước. */
export async function articleRevisions(db: Database, actor: Actor, jobId: string): Promise<ArticleRevision[]> {
  let owner = db.selectFrom('jobs').select('id').where('id', '=', jobId)
  if (actor.customerId) owner = owner.where('customer_id', '=', actor.customerId)
  if (!await owner.executeTakeFirst()) throw notFound('bài viết')
  const rows = await db.selectFrom('article_revisions as r').leftJoin('users as u', 'u.id', 'r.created_by')
    .select(['r.id', 'r.title', 'r.content', 'r.created_at', 'u.display_name']).where('r.job_id', '=', jobId).orderBy('r.created_at').orderBy('r.id').execute()
  return rows.map((row, index) => ({
    id: row.id, title: row.title, words: countArticleWords(row.content),
    replacedAt: row.created_at, replacedBy: row.display_name, original: index === 0,
  })).reverse()
}

/** Đưa bài về một bản trước. Bản hiện tại được giữ lại như một lần sửa. */
export async function restoreRevision(db: Database, actor: Actor, jobId: string, revisionId: string, userId: string | null, now = new Date()): Promise<void> {
  await withTransaction(db, async tx => {
    const locked = await lockArticle(tx, actor, jobId)
    const revision = await tx.selectFrom('article_revisions').selectAll().where('id', '=', revisionId).where('job_id', '=', jobId).executeTakeFirst()
    if (!revision) throw notFound('bản lưu')
    await save(tx, locked, {
      title: revision.title, seoTitle: revision.seo_title ?? revision.title, summary: revision.summary, description: revision.description,
      slug: revision.slug, keywords: revision.keywords as string[], content: revision.content,
    }, userId, now)
  })
}
