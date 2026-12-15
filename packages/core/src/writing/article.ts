import { Parser } from 'htmlparser2'
import { plainText, sanitizeArticleContent } from './article-html.ts'
import { articleSchema, type Article } from './prompts.ts'
import { slugify } from './seo.ts'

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
 */
export function cleanArticle(value: unknown, options: { allowedLinks?: ReadonlySet<string> } = {}): Article {
  const parsed = articleSchema.safeParse(normalizeFields(value))
  if (!parsed.success) {
    const fields = [...new Set(parsed.error.issues.map(issue => String(issue.path[0] ?? '')).filter(Boolean))]
    throw new InvalidArticle(fields.length ? `AI trả trường thiếu hoặc không hợp lệ: ${fields.join(', ')}.` : 'AI trả bài không đúng cấu trúc.', fields)
  }
  const article = parsed.data
  const content = sanitizeArticleContent(article.Content, options.allowedLinks ? { allowedLinks: options.allowedLinks } : {})
  if (!plainText(content)) throw new InvalidArticle('AI trả nội dung bài rỗng.', ['Content'])
  const slug = slugify(article.Slug).slice(0, 220).replace(/-$/, '') || slugify(article.Title).slice(0, 220).replace(/-$/, '')
  if (!slug) throw new InvalidArticle('AI trả slug không hợp lệ.', ['Slug'])
  return { ...article, Content: content, Slug: slug, Keywords: [...new Set(article.Keywords)] }
}

/** Các href trong bài, kể cả trùng. */
export function linksOf(html: string): string[] {
  const links: string[] = []
  const parser = new Parser({ onopentag(name, attributes) { if (name === 'a' && attributes.href) links.push(attributes.href) } })
  parser.write(html)
  parser.end()
  return links.sort()
}

/** Bản sửa SEO không được làm mất hoặc thêm liên kết. */
export const sameLinks = (before: string, after: string) => JSON.stringify(linksOf(before)) === JSON.stringify(linksOf(after))
