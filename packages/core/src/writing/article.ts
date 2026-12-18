import { Parser } from 'htmlparser2'
import { plainText, sanitizeArticleContent } from './article-html.ts'
import { articleSchema, type Article } from './prompts.ts'
import { slugify } from './seo.ts'
import { normalizeInternalUrl } from '../sites/urls.ts'

/** Tên trường AI hay viết sai ở bản cũ. */
function normalizeFields(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value
  const record = { ...(value as Record<string, unknown>) }
  if (record.Description === undefined && typeof record.Desction === 'string') record.Description = record.Desction
  if (record.Keywords === undefined && Array.isArray(record['Từ khóa'])) record.Keywords = record['Từ khóa']
  if (typeof record.Keywords === 'string') record.Keywords = record.Keywords.split(/\s*[,;\n]\s*/).filter(Boolean)
  if (record.SeoTitle === undefined && typeof record.Title === 'string') record.SeoTitle = record.Title
  delete record.Desction
  delete record['Từ khóa']
  return record
}

export class InvalidArticle extends Error {
  override name = 'InvalidArticle'
  readonly fields: string[]
  constructor(message: string, fields: string[] = []) {
    super(message)
    this.fields = fields
  }
}

/**
 * Kiểm tra và làm sạch bài AI trả về: lọc HTML theo danh sách cho phép, bỏ ảnh AI tự chèn,
 * chỉ giữ liên kết tới trang đích đã cấp (nếu có danh mục), chuẩn hóa slug.
 * `singleLinks`: mỗi URL một liên kết, không có liên kết trong tiêu đề (bản nháp mới viết).
 */
export function cleanArticle(value: unknown, options: { allowedLinks?: ReadonlySet<string>, resolveLink?: (href: string) => string | null, singleLinks?: boolean } = {}): Article {
  const parsed = articleSchema.safeParse(normalizeFields(value))
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map(issue => String(issue.path[0] ?? '')).filter(Boolean))]
    throw new InvalidArticle(fields.length ? `AI trả trường thiếu hoặc không hợp lệ: ${fields.join(', ')}.` : 'AI trả bài không đúng cấu trúc.', fields)
  }
  const article = parsed.data
  const sanitized = sanitizeArticleContent(article.Content, {
    ...(options.allowedLinks && { allowedLinks: options.allowedLinks }),
    ...(options.resolveLink && { resolveLink: options.resolveLink }),
  })
  const content = options.singleLinks ? singleLinks(sanitized) : sanitized
  if (!plainText(content)) throw new InvalidArticle('AI trả nội dung bài rỗng.', ['Content'])
  const slug = slugify(article.Slug).slice(0, 220).replace(/-$/, '') || slugify(article.Title).slice(0, 220).replace(/-$/, '')
  if (!slug) throw new InvalidArticle('AI trả slug không hợp lệ.', ['Slug'])
  return { ...article, Content: content, Slug: slug, Keywords: [...new Set(article.Keywords)] }
}

/**
 * Mỗi URL chỉ giữ liên kết đầu tiên trong thân bài; bỏ liên kết nằm trong tiêu đề h1–h6.
 * Liên kết bị bỏ thành span, giữ lại chữ. Nhận HTML đã qua sanitizeArticleContent.
 */
export function singleLinks(html: string): string {
  const edits: { start: number, end: number, text: string }[] = []
  const seen = new Set<string>()
  const dropped: boolean[] = []
  let headings = 0
  const parser = new Parser({
    onopentag(name, attributes) {
      if (/^h[1-6]$/.test(name)) headings += 1
      if (name !== 'a') return
      const href = attributes.href ?? ''
      const drop = headings > 0 || seen.has(href)
      if (!drop) seen.add(href)
      dropped.push(drop)
      if (drop) edits.push({ start: parser.startIndex, end: parser.endIndex + 1, text: '<span>' })
    },
    onclosetag(name, isImplied) {
      if (/^h[1-6]$/.test(name)) headings = Math.max(0, headings - 1)
      if (name !== 'a') return
      if (dropped.pop() && !isImplied) edits.push({ start: parser.startIndex, end: parser.endIndex + 1, text: '</span>' })
    },
  })
  parser.write(html)
  parser.end()
  let result = html
  for (const edit of edits.sort((a, b) => b.start - a.start)) result = result.slice(0, edit.start) + edit.text + result.slice(edit.end)
  return result
}

/** Các href trong bài, kể cả trùng. */
export function linksOf(html: string): string[] {
  const links: string[] = []
  const parser = new Parser({ onopentag(name, attributes) { if (name === 'a' && attributes.href) links.push(attributes.href) } })
  parser.write(html)
  parser.end()
  return links.sort()
}

/** URL http(s) người dùng gõ trong hướng dẫn thêm, bỏ dấu câu dính ở cuối. Tối đa 20 URL. */
export function urlsInText(text: string | null | undefined): string[] {
  const found = new Set<string>()
  for (const match of (text ?? '').matchAll(/https?:\/\/[^\s<>"'`]+/gi)) {
    let url = match[0].replace(/[.,;:!?…]+$/, '')
    // Bỏ dấu đóng ngoặc không có dấu mở tương ứng trong URL, như "(xem https://a.vn/b)".
    for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']] as const) {
      while (url.endsWith(close) && url.split(close).length > url.split(open).length) url = url.slice(0, -1)
    }
    try {
      const parsed = new URL(url)
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) continue
      found.add(parsed.toString())
    } catch { /* Không phải URL hợp lệ. */ }
  }
  return [...found].slice(0, 20)
}

/**
 * Khớp href AI viết với các URL đã cấp. Với trang cùng website, bỏ qua khác biệt http/https, www,
 * dấu / cuối và đường dẫn tương đối; luôn trả lại đúng URL đã cấp. URL ngoài website phải khớp nguyên văn.
 */
export function linkResolver(urls: Iterable<string>, domain: string): (href: string) => string | null {
  const key = (href: string): string | null => {
    const value = href.trim()
    const absolute = /^\/(?![/\\])/.test(value) ? `https://${domain}${value}` : value
    const url = normalizeInternalUrl(absolute, domain)
    if (!url) return null
    const parsed = new URL(url)
    return parsed.pathname.replace(/\/+$/, '') + parsed.search
  }
  const exact = new Map<string, string>()
  const internal = new Map<string, string>()
  for (const url of urls) {
    exact.set(url, url)
    const k = key(url)
    if (k !== null && !internal.has(k)) internal.set(k, url)
  }
  return href => {
    const hit = exact.get(href) ?? exact.get(href.trim())
    if (hit) return hit
    const k = key(href)
    return k === null ? null : internal.get(k) ?? null
  }
}

/** Bản sửa SEO không được làm mất hoặc thêm liên kết. */
export const sameLinks = (before: string, after: string) => JSON.stringify(linksOf(before)) === JSON.stringify(linksOf(after))
