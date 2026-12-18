import { Parser } from 'htmlparser2'
import { articleFocusKeyword } from './article-keyword.ts'

// Ngưỡng kiểm tra SEO của CRM. Độ dài tiêu đề và mô tả theo phần Google thường hiển thị trên kết quả tìm kiếm
// (khoảng 600px cho tiêu đề, 920px cho mô tả trên máy tính); quá giới hạn thì bị cắt bằng dấu "…".
export const SEO_LIMITS = {
  title: { min: 30, max: 60 },
  metaDescription: { min: 120, max: 160 },
  contentWords: { min: 600, max: 2_500 },
  slugMax: 75,
  openingFraction: 0.1,
  titleKeywordFraction: 1 / 3,
  paragraphMaxWords: 90,
  density: { min: 0.75, max: 2.5 },
} as const

export const SEO_CRITERIA = {
  keywordNotUsed: 'Có từ khóa chính',
  keywordInTitle: 'Từ khóa chính trong tiêu đề SEO',
  titleStartWithKeyword: 'Từ khóa chính gần đầu tiêu đề SEO',
  lengthTitle: 'Độ dài tiêu đề SEO',
  keywordInMetaDescription: 'Từ khóa chính trong mô tả SEO',
  lengthMetaDescription: 'Độ dài mô tả SEO',
  keywordInPermalink: 'Từ khóa chính trong slug',
  lengthPermalink: 'Độ dài và định dạng slug',
  keywordIn10Percent: 'Từ khóa chính trong 10% đầu bài',
  keywordInContent: 'Từ khóa chính trong nội dung',
  lengthContent: 'Độ dài nội dung',
  linksHasInternal: 'Liên kết nội bộ',
  keywordInSubheadings: 'Từ khóa chính trong tiêu đề phụ',
  keywordInImageAlt: 'Từ khóa chính trong văn bản thay thế của ảnh',
  keywordDensity: 'Mật độ từ khóa chính',
  contentHasShortParagraphs: 'Các đoạn văn ngắn',
  contentHasAssets: 'Ảnh minh họa',
  titlePresent: 'Có tiêu đề bài viết',
  descriptionPresent: 'Có mô tả bài viết',
  headingStructure: 'Cấu trúc đề mục',
  distinctParagraphs: 'Đoạn văn không lặp nguyên nội dung',
} as const

export type SeoCriterion = keyof typeof SEO_CRITERIA
export interface SeoFinding {
  key: SeoCriterion
  label: string
  applicable: boolean
  passed: boolean
  message: string
  repairable: boolean
  /** Measured for reference, excluded from score and automatic repair. */
  advisory?: boolean
}

export interface SeoReport {
  version?: number
  score: number
  passed: number
  applicable: number
  keywordPresent: boolean
  findings: SeoFinding[]
  warnings: SeoFinding[]
  metrics: {
    words: number
    titleCharacters: number
    metaDescriptionCharacters: number
    slugCharacters: number
    keywordOccurrences: number
    keywordDensity: number
    longestParagraphWords: number
    /** Cách gọi tương đương tìm thấy trong nội dung: từ khóa liên quan của bài và câu có đủ các từ của từ khóa theo thứ tự khác. */
    keywordVariants?: { term: string, count: number, kind: 'related' | 'core' | 'part' | 'reordered' }[]
    /** Số lần nhắc chủ đề: nguyên cụm cộng các cách gọi tương đương. */
    topicMentions?: number
    topicDensity?: number
  }
}

type SeoArticle = { Title: string; SeoTitle?: string; FocusKeyword?: string; Description: string; Slug: string; Content: string; Keywords?: string[] }
export interface SeoInput {
  keyword: string
  title: string
  articleTitle?: string
  description: string
  slug: string
  contentHtml: string
  siteUrl?: string | null
  locale?: string
  /** Requested article budget; omitted by existing CMS integrations. */
  targetWords?: number
  /** Từ khóa liên quan của bài (trường Keywords), dùng để nhận cách gọi tương đương. */
  relatedKeywords?: string[]
}

export function seoWordRange(targetWords?: number): { min: number; max: number } {
  const limits = SEO_LIMITS.contentWords
  if (!targetWords || !Number.isFinite(targetWords)) return { ...limits }
  const target = Math.max(limits.min, Math.min(limits.max, Math.round(targetWords)))
  return { min: Math.max(limits.min, Math.ceil(target * 85 / 100)), max: Math.min(limits.max, Math.floor(target * 115 / 100)) }
}

export function seoPromptGuidance(length: number): string[] {
  const { title, metaDescription, paragraphMaxWords, slugMax } = SEO_LIMITS
  const budget = seoWordRange(length)
  return [
    'Ưu tiên trả lời đúng nhu cầu và ý định tìm kiếm của người đọc bằng nội dung chính xác, liên quan và có giá trị bổ sung; không viết chỉ để đạt điểm SEO hoặc thu hút lượt tìm kiếm.',
    'Title mô tả trung thực nội dung, rõ ràng, riêng biệt và không giật tít. SeoTitle là tiêu đề SEO cho thẻ HTML title, được biên tập riêng với Title là tên bài viết/H1; không thêm lời hứa ngoài nội dung. Desc tóm tắt hữu ích cho người đọc. Description tóm tắt chính xác câu trả lời hoặc lợi ích thực tế có trong bài, viết trọn câu và khác Title.',
    'SeoTitle dài ' + title.min + '–' + title.max + ' ký tự để hiển thị trọn trên kết quả tìm kiếm, đặt ý chính và từ khóa chính (hoặc đủ các từ của nó) ở nửa đầu. Description dài ' + metaDescription.min + '–' + metaDescription.max + ' ký tự, chứa từ khóa chính một cách tự nhiên. Viết câu trọn ý trong giới hạn, không thêm chữ đệm hay cắt giữa câu.',
    'Ngân sách TOÀN BỘ Content là ' + length + ' từ; phạm vi chấp nhận ' + budget.min + '–' + budget.max + ' từ, bao gồm mở bài, đề mục, bảng, danh sách và kết luận. Đếm từng đơn vị chữ/số cách nhau bằng khoảng trắng hoặc dấu câu; tiếng Việt “tên miền” được tính là 2 từ. Bám ngân sách từng phần của dàn ý, không nhân ngân sách cho từng H3. Giữ giải thích và ví dụ cụ thể, rút phần lặp nếu quá dài; bổ sung hướng dẫn hữu ích nếu quá ngắn. Không thêm câu cho đủ số từ hoặc cắt mất ý chính. Chia thành ít nhất hai đoạn p, mỗi đoạn không quá ' + paragraphMaxWords + ' từ.',
    'Dùng từ khóa chính như chủ đề và nhu cầu cần giải đáp. Dùng cách gọi và biến thể tự nhiên đúng ngôn ngữ của người đọc; không bắt buộc lặp nguyên cụm trong Title, Description, slug, 10% đầu bài hoặc tiêu đề phụ. Mở bài trả lời câu hỏi chính ngay bằng 1–3 câu có ích, thay cho lời dẫn chung chung. Không nhồi từ khóa hoặc viết để đạt mật độ cố định.',
    'Slug ngắn gọn, tối đa ' + slugMax + ' ký tự, chứa các từ của từ khóa chính, mô tả đúng chủ đề, viết thường và ngăn cách từ bằng dấu gạch ngang. Không nhét cả truy vấn dài vào slug. Chỉ chèn liên kết nội bộ có thật và liên quan, giúp người đọc tìm hiểu thêm; văn bản liên kết là cụm từ tự nhiên trong câu, không cần trùng tiêu đề trang đích. Không có URL phù hợp được cung cấp thì không tự tạo liên kết để lấy điểm.',
    'Tự kiểm tra metadata khớp nội dung, tổng số từ theo yêu cầu, đề mục rõ nghĩa và không lặp đoạn trước khi trả JSON. Ngân sách từ là lựa chọn của người đặt bài, không phải số từ Google ưu tiên. Điểm chỉ phản ánh kiểm tra hình thức, không đo mức hữu ích hoặc kiểm chứng sự thật. Nội dung và metadata cần được người biên tập kiểm tra tính chính xác trước khi xuất bản.',
  ]
}

export function normalize(value: string, locale = 'vi'): string {
  const text = value.normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim()
  try {
    return text.toLocaleLowerCase(locale)
  } catch {
    return text.toLowerCase()
  }
}

export function slugify(value: string): string {
  return value.normalize('NFD').toLowerCase().replace(/(\p{Script=Latin})\p{Mark}+/gu, '$1').replace(/đ/g, 'd')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/(^|-)\p{Mark}+/gu, '$1').replace(/^-+|-+$/g, '').normalize('NFC')
}

const blockTags = new Set([
  'address', 'article', 'aside', 'blockquote', 'br', 'caption', 'dd', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr',
  'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul',
])
const invisibleTags = new Set(['head', 'iframe', 'noscript', 'script', 'style', 'template'])
const isHeading = (tag: string) => /^h[2-6]$/.test(tag)

function inspectHtml(html: string) {
  const text: string[] = []
  const paragraphs: string[] = []
  const headings: string[] = []
  const headingLevels: number[] = []
  const links: string[] = []
  const sections: { tag: string; text: string[] }[] = []
  let hiddenDepth = 0

  function append(value: string) {
    text.push(value)
    for (const section of sections) section.text.push(value)
  }

  new Parser({
    onopentag(tag, attrs) {
      if (hiddenDepth || invisibleTags.has(tag) || Object.hasOwn(attrs, 'hidden')) {
        hiddenDepth += 1
        if (hiddenDepth === 1 && blockTags.has(tag)) append(' ')
        return
      }
      if (blockTags.has(tag)) append(' ')
      if (/^h[1-6]$/.test(tag)) headingLevels.push(Number(tag[1]))
      if (tag === 'a' && attrs.href) links.push(attrs.href)
      if (tag === 'p' || isHeading(tag)) sections.push({ tag, text: [] })
    },
    ontext(value) {
      if (!hiddenDepth) append(value)
    },
    onclosetag(tag) {
      if (hiddenDepth) {
        hiddenDepth -= 1
        return
      }
      if (tag === 'p' || isHeading(tag)) {
        const section = sections.pop()
        if (section) (tag === 'p' ? paragraphs : headings).push(section.text.join(''))
      }
      if (blockTags.has(tag)) append(' ')
    },
  }).end(html)

  return { text: text.join('').replace(/\s+/g, ' ').trim(), paragraphs, headings, headingLevels, links }
}

export function visibleText(html: string): string {
  return inspectHtml(html).text
}

function* words(text: string, locale = 'vi'): Generator<{ index: number }> {
  if (/^(ja|zh|th|lo|km|my)(-|$)/i.test(locale)) {
    for (const item of new Intl.Segmenter(locale, { granularity: 'word' }).segment(text)) {
      if (item.isWordLike) yield { index: item.index }
    }
  } else {
    for (const match of text.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)) yield { index: match.index }
  }
}
/** Số thập phân kiểu Việt Nam trong lời nhắn: 0,75. */
const decimal = (value: number) => String(value).replace('.', ',')
const size = (text: string) => Array.from(text.trim().normalize('NFC')).length
const inRange = (value: number, bounds: { min: number; max: number }) => value >= bounds.min && value <= bounds.max

function keywordPattern(keyword: string): RegExp | null {
  if (!keyword) return null
  const escaped = keyword.replace(/[.*+?^{}()|[\]\\$]/g, '\\$&')
  return new RegExp('(?<![\\p{L}\\p{M}\\p{N}])' + escaped + '(?![\\p{L}\\p{M}\\p{N}])', 'gu')
}

/**
 * Mức khớp từ khóa: nguyên cụm, đủ các từ theo thứ tự bất kỳ (biến thể tự nhiên như "làm web công nghệ 2027"), hoặc không khớp.
 * Không bỏ dấu tiếng Việt, vì "làm" và "lâm" là hai từ khác nhau.
 */
function keywordCoverage(text: string, keyword: string, pattern: RegExp | null, locale?: string): 'exact' | 'words' | null {
  if (!keyword || !text) return null
  if (pattern && new RegExp(pattern.source, 'u').test(text)) return 'exact'
  const tokens = (value: string) => Array.from(value.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu), match => match[0])
  if (/^(ja|zh|th|lo|km|my)(-|$)/i.test(locale ?? '')) return null
  const present = new Set(tokens(text))
  const wanted = tokens(keyword)
  return wanted.length > 1 && wanted.every(token => present.has(token)) ? 'words' : null
}

/** Câu (tách theo dấu chấm câu và khối HTML) có đủ các từ của từ khóa nhưng không chứa nguyên cụm. */
function reorderedSentences(sentences: readonly string[], keyword: string, pattern: RegExp | null): string[] {
  const tokens = (value: string) => Array.from(value.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu), match => match[0])
  const wanted = tokens(keyword)
  if (wanted.length < 2) return []
  return sentences.filter(sentence => {
    if (pattern && new RegExp(pattern.source, 'u').test(sentence)) return false
    const present = new Set(tokens(sentence))
    return wanted.every(token => present.has(token))
  })
}

function linkUrl(href: string, base?: URL) {
  try {
    const url = new URL(href, base)
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url : null
  } catch {
    return null
  }
}

function siteAddress(value?: string | null) {
  if (!value?.trim()) return null
  const site = value.trim()
  if (site.startsWith('//')) return linkUrl('https:' + site)
  return linkUrl(site.includes('://') ? site : 'https://' + site)
}

function isInternalLink(value: string, site: URL | null): boolean {
  const href = value.replace(/[\t\n\r]/g, '').trim()
  if (!href || /^[#?]/.test(href)) return false
  if (!site) {
    // An absolute URL cannot be compared without the site's hostname.
    const placeholder = new URL('https://example.invalid')
    return !/^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(href) && linkUrl(href, placeholder)?.origin === placeholder.origin
  }
  const url = linkUrl(href, site)
  const hostname = (address: URL) => address.hostname.replace(/^www\./, '').replace(/\.$/, '')
  return Boolean(url && hostname(url) === hostname(site) && url.port === site.port)
}

function finding(key: SeoCriterion, passed: boolean, message: string, repairable = true, applicable = true): SeoFinding {
  return { key, label: SEO_CRITERIA[key], applicable, passed: applicable && passed, message, repairable: applicable && repairable }
}

function reference(key: SeoCriterion, observed: boolean, message: string): SeoFinding {
  return { key, label: SEO_CRITERIA[key], passed: observed, applicable: false, repairable: false, advisory: true, message }
}

/** Tăng khi đổi tiêu chí: báo cáo lưu với phiên bản cũ được chấm lại khi mở bài. */
export const seoReportVersion = 4

export function evaluateSeoFields(input: SeoInput): SeoReport {
  const { locale, title, description, slug: rawSlug } = input
  const { title: titleLimit, metaDescription, slugMax, openingFraction, titleKeywordFraction, paragraphMaxWords, density } = SEO_LIMITS
  const contentWords = seoWordRange(input.targetWords)
  const keyword = normalize(input.keyword, locale)
  const keywordPresent = Boolean(keyword)
  const pattern = keywordPattern(keyword)
  const matches = (value: string) => pattern ? Array.from(value.matchAll(pattern)) : []
  const html = inspectHtml(input.contentHtml)
  const content = normalize(html.text, locale)
  const contentTokens = Array.from(words(content, locale))
  const openingEnd = contentTokens[Math.ceil(contentTokens.length * openingFraction)]?.index ?? content.length
  const contentMatches = matches(content)
  const normalizedTitle = normalize(title, locale)
  const titleMatch = matches(normalizedTitle)[0]
  const titleKeywordIndex = titleMatch ? Array.from(normalizedTitle.slice(0, titleMatch.index)).length : -1
  const titleKeywordCutoff = Math.ceil(size(normalizedTitle) * titleKeywordFraction)
  const slug = rawSlug.trim()
  const normalizedSlug = slugify(slug)
  const hasValidSlugFormat = Boolean(slug) && normalizedSlug === slug
  const keywordSlug = slugify(keyword)
  const site = siteAddress(input.siteUrl)
  const hasInternalLink = html.links.some(href => isInternalLink(href, site))
  const paragraphWords = html.paragraphs.map(text => Array.from(words(text, locale)).length).filter(Boolean)
  const substantiveParagraphs = html.paragraphs.filter(text => Array.from(words(text, locale)).length >= 8).map(text => normalize(text, locale))
  const repeatedParagraphs = substantiveParagraphs.length - new Set(substantiveParagraphs).size
  const headingsValid = html.headingLevels.every((level, index, levels) => level >= 2 && (index === 0 ? level === 2 : level <= levels[index - 1]! + 1))
    && html.headings.every(text => normalize(text, locale).length > 0)
    && new Set(html.headings.map(text => normalize(text, locale))).size === html.headings.length
  const metrics = {
    words: contentTokens.length,
    titleCharacters: size(title),
    metaDescriptionCharacters: size(description),
    slugCharacters: size(slug),
    keywordOccurrences: contentMatches.length,
    keywordDensity: contentTokens.length ? Number(((contentMatches.length / contentTokens.length) * 100).toFixed(2)) : 0,
    longestParagraphWords: paragraphWords.reduce((max, count) => Math.max(max, count), 0),
  }

  // Cách gọi tương đương của từ khóa trong nội dung. Mỗi chỗ trong bài chỉ được tính một lần, theo thứ tự ưu tiên:
  // nguyên cụm → câu có đủ các từ theo thứ tự khác → từ khóa bỏ phần số → từ khóa liên quan của bài → một phần dài của từ khóa.
  const segmented = /^(ja|zh|th|lo|km|my)(-|$)/i.test(locale ?? '')
  const claimed: [number, number][] = contentMatches.map(match => [match.index, match.index + match[0].length])
  const free = (from: number, to: number) => !claimed.some(([a, b]) => from < b && to > a)
  const sentences = segmented ? [] : [...html.paragraphs, ...html.headings].flatMap(text => normalize(text, locale).split(/[.!?;:…]+\s/))
  let reordered = 0
  for (const sentence of reorderedSentences(sentences, keyword, pattern)) {
    const at = content.indexOf(sentence)
    if (at >= 0 && !free(at, at + sentence.length)) continue
    reordered += 1
    if (at >= 0) claimed.push([at, at + sentence.length])
  }
  const keywordWords = keyword.split(' ')
  const core = keywordWords.filter(token => !/^\p{N}+$/u.test(token)).join(' ')
  // Một phần liền mạch, dài ít nhất 60% từ khóa và không bắt đầu hay kết thúc bằng số: "lái xe ô tô" trong "thi lái xe ô tô 2027".
  const minPart = Math.max(2, Math.ceil(keywordWords.length * 0.6))
  const parts: string[] = []
  for (let size = keywordWords.length - 1; size >= minPart && !segmented; size -= 1) {
    for (let i = 0; i + size <= keywordWords.length; i += 1) {
      const part = keywordWords.slice(i, i + size)
      if (!/^\p{N}+$/u.test(part[0]!) && !/^\p{N}+$/u.test(part.at(-1)!)) parts.push(part.join(' '))
    }
  }
  const candidates = [
    ...(core !== keyword && core.split(' ').length >= 2 ? [{ term: core, kind: 'core' as const }] : []),
    ...[...new Set((input.relatedKeywords ?? []).map(term => normalize(term, locale)))]
      .filter(term => term && !term.includes(keyword)).map(term => ({ term, kind: 'related' as const })),
    ...parts.filter(term => term !== core).map(term => ({ term, kind: 'part' as const })),
  ]
  const seen = new Set<string>()
  const related = candidates.filter(({ term }) => !seen.has(term) && seen.add(term)).map(({ term, kind }) => {
    let count = 0
    for (const match of content.matchAll(keywordPattern(term)!)) {
      const to = match.index + match[0].length
      if (!free(match.index, to)) continue
      claimed.push([match.index, to])
      count += 1
    }
    return { term, kind, count }
  }).filter(item => item.count > 0).sort((a, b) => b.count - a.count).slice(0, 6)
  const variants = [...related, ...(reordered ? [{ term: keyword, count: reordered, kind: 'reordered' as const }] : [])]
  const topicMentions = metrics.keywordOccurrences + variants.reduce((sum, item) => sum + item.count, 0)
  const topicDensity = contentTokens.length ? Number(((topicMentions / contentTokens.length) * 100).toFixed(2)) : 0
  Object.assign(metrics, { keywordVariants: variants, topicMentions, topicDensity })
  const variantText = variants.map(item => item.kind === 'reordered'
    ? item.count + ' câu dùng đủ các từ "' + item.term + '" theo thứ tự khác'
    : '"' + item.term + '" (' + item.count + ' lần' + (item.kind === 'core' ? ', không kèm số' : item.kind === 'part' ? ', một phần từ khóa' : '') + ')').join(', ')

  const titleCoverage = keywordCoverage(normalizedTitle, keyword, pattern, locale)
  const descriptionCoverage = keywordCoverage(normalize(description, locale), keyword, pattern, locale)
  const contentCoverage = keywordCoverage(content, keyword, pattern, locale)
  const slugWords = new Set(normalizedSlug.split('-'))
  const slugCovered = Boolean(keywordSlug) && (('-' + normalizedSlug + '-').includes('-' + keywordSlug + '-')
    || (keywordSlug.split('-').length > 1 && keywordSlug.split('-').every(part => slugWords.has(part))))
  const openingCovered = keywordCoverage(content.slice(0, openingEnd), keyword, pattern, locale)
  const headingCovered = html.headings.some(heading => keywordCoverage(normalize(heading, locale), keyword, pattern, locale))
  const covered = (value: 'exact' | 'words' | null, where: string) => value === 'exact' ? 'Có nguyên cụm từ khóa chính trong ' + where + '.'
    : value === 'words' ? 'Có đủ các từ của từ khóa chính trong ' + where + ', theo cách diễn đạt tự nhiên.' : ''
  const length = (count: number, bounds: { min: number, max: number }, what: string, short: string, long: string) =>
    count < bounds.min ? what + ' có ' + count + ' ký tự, ' + short + ' Nên dài ' + bounds.min + '–' + bounds.max + ' ký tự.'
      : count > bounds.max ? what + ' có ' + count + ' ký tự, ' + long + ' Rút gọn còn tối đa ' + bounds.max + ' ký tự, giữ ý chính ở đầu.'
      : what + ' có ' + count + ' ký tự, nằm trong khoảng ' + bounds.min + '–' + bounds.max + ' nên hiển thị trọn trên kết quả tìm kiếm.'

  const findings = [
    finding('titlePresent', Boolean((input.articleTitle ?? title).trim()), 'Viết tiêu đề ngắn gọn, mô tả đúng câu trả lời và nội dung bài viết.'),
    finding('descriptionPresent', Boolean(description.trim()), 'Viết mô tả riêng cho bài, tóm tắt trung thực nội dung người đọc sẽ nhận được.'),
    finding('headingStructure', headingsValid, headingsValid ? 'Đề mục đi đúng cấp H2 → H3, không trùng nhau.' : 'Dùng đề mục H2 rồi H3 theo cấp, tránh nhảy cấp hoặc lặp đề mục. Tên bài hiển thị riêng nên nội dung không cần H1.', true, html.headingLevels.length > 0),
    finding('distinctParagraphs', repeatedParagraphs === 0, repeatedParagraphs ? 'Có ' + repeatedParagraphs + ' đoạn lặp nguyên nội dung. Gộp ý trùng, giữ ví dụ hoặc hướng dẫn hữu ích.' : 'Không có đoạn văn nào lặp nguyên nội dung.'),
    reference('keywordNotUsed', keywordPresent, keywordPresent ? 'Đã có từ khóa chính.' : 'Nhập từ khóa chính để kiểm tra và tối ưu bài viết.'),
    finding('keywordInTitle', Boolean(titleCoverage), covered(titleCoverage, 'tiêu đề SEO') || 'Tiêu đề SEO chưa có từ khóa chính. Người tìm kiếm thường bấm vào kết quả có tiêu đề khớp với điều họ gõ; đưa từ khóa (hoặc đủ các từ của nó) vào tiêu đề một cách tự nhiên.'),
    reference('titleStartWithKeyword', titleKeywordIndex >= 0 && titleKeywordIndex < titleKeywordCutoff, titleKeywordIndex >= 0 && titleKeywordIndex < titleKeywordCutoff ? 'Từ khóa nằm ở phần đầu tiêu đề, vẫn đọc được khi tiêu đề bị cắt.' : 'Đưa từ khóa lên phần đầu tiêu đề nếu câu vẫn tự nhiên, để không bị mất khi tiêu đề hiển thị bị cắt.'),
    finding('lengthTitle', inRange(metrics.titleCharacters, titleLimit), length(metrics.titleCharacters, titleLimit, 'Tiêu đề SEO', 'hơi ngắn nên chưa nói đủ nội dung bài.', 'dài hơn phần Google thường hiển thị nên dễ bị cắt.')),
    finding('keywordInMetaDescription', Boolean(descriptionCoverage), covered(descriptionCoverage, 'mô tả SEO') || 'Mô tả SEO chưa có từ khóa chính. Google in đậm phần khớp với từ khóa trong mô tả, giúp kết quả nổi bật hơn.'),
    finding('lengthMetaDescription', inRange(metrics.metaDescriptionCharacters, metaDescription), length(metrics.metaDescriptionCharacters, metaDescription, 'Mô tả SEO', 'ngắn nên Google dễ tự lấy đoạn khác trong bài để hiển thị thay.', 'dài hơn phần Google thường hiển thị nên phần cuối bị cắt.')),
    finding('keywordInPermalink', slugCovered, slugCovered ? 'Slug chứa các từ của từ khóa chính.' : 'Slug chưa chứa từ khóa chính. Dùng các từ của từ khóa để người đọc nhìn đường dẫn là biết bài nói về gì.'),
    finding('lengthPermalink', hasValidSlugFormat && metrics.slugCharacters <= slugMax, !hasValidSlugFormat ? 'Slug cần viết thường, không dấu, ngăn các từ bằng dấu gạch ngang.' : metrics.slugCharacters > slugMax ? 'Slug có ' + metrics.slugCharacters + ' ký tự, dài quá ' + slugMax + ' ký tự. Bỏ các từ phụ để đường dẫn gọn, dễ chia sẻ.' : 'Slug có ' + metrics.slugCharacters + ' ký tự, đúng định dạng.'),
    reference('keywordIn10Percent', Boolean(openingCovered), openingCovered ? 'Mở bài đã nhắc đến từ khóa chính, người đọc biết ngay bài trả lời điều gì.' : 'Mở bài (' + (openingFraction * 100) + '% đầu) chưa nhắc đến từ khóa chính. Nên trả lời câu hỏi chính ngay trong vài câu đầu.'),
    finding('keywordInContent', Boolean(contentCoverage), contentCoverage ? 'Nội dung có nhắc đến từ khóa chính.' : 'Nội dung chưa nhắc đến từ khóa chính. Kiểm tra lại bài có đúng chủ đề người đọc tìm hay không.'),
    finding('lengthContent', inRange(metrics.words, contentWords), 'Nội dung có ' + metrics.words + ' từ' + (input.targetWords ? ', yêu cầu ' + input.targetWords + ' từ (chấp nhận ' : ' (khuyến nghị ') + contentWords.min + '–' + contentWords.max + ' từ).' + (inRange(metrics.words, contentWords) ? '' : metrics.words < contentWords.min ? ' Bổ sung giải thích hoặc ví dụ còn thiếu, không thêm câu đệm.' : ' Rút bớt phần lặp ý, giữ hướng dẫn và ví dụ hữu ích.')),
    reference('linksHasInternal', hasInternalLink, hasInternalLink ? 'Có liên kết đến trang khác trên cùng website. Kiểm tra trang đích còn hoạt động trước khi đăng.' : site ? 'Chưa có liên kết nội bộ. Liên kết đến bài liên quan trên website giúp người đọc tìm hiểu thêm và Google hiểu cấu trúc trang.' : 'Chưa biết tên miền website nên chưa kiểm tra được liên kết nội bộ.'),
    reference('keywordInSubheadings', headingCovered, headingCovered ? 'Có đề mục nhắc đến từ khóa chính.' : 'Chưa có đề mục nào nhắc đến từ khóa chính. Đặt từ khóa vào một đề mục phù hợp nếu tự nhiên.'),
    finding('keywordInImageAlt', false, 'Chưa chấm văn bản thay thế của ảnh.', false, false),
    reference('keywordDensity', inRange(metrics.keywordDensity, density) || (metrics.keywordDensity < density.min && inRange(topicDensity, density)),
      'Từ khóa xuất hiện nguyên cụm ' + metrics.keywordOccurrences + ' lần, mật độ ' + decimal(metrics.keywordDensity) + '%.'
      + (variants.length ? ' Cách gọi tương đương đã dùng: ' + variantText + '. Tính cả các cách gọi này, chủ đề được nhắc ' + topicMentions + ' lần (' + decimal(topicDensity) + '%).' : ' Chưa thấy cách gọi tương đương nào (một phần từ khóa hoặc từ khóa liên quan của bài).')
      + (metrics.keywordDensity > density.max ? ' Nguyên cụm lặp hơi dày, thay bớt bằng cách gọi khác để câu tự nhiên.'
        : inRange(metrics.keywordDensity, density) || inRange(topicDensity, density) ? ' Mức nhắc chủ đề tự nhiên (' + decimal(density.min) + '–' + decimal(density.max) + '%).'
        : topicDensity > density.max ? ' Chủ đề được nhắc hơi dày, cân nhắc bớt vài chỗ lặp.'
        : ' Chủ đề được nhắc khá thưa. Nhắc lại từ khóa hoặc cách gọi tương đương ở những đoạn nói thẳng về chủ đề, không chèn gượng ép.')),
    finding('contentHasShortParagraphs', paragraphWords.length >= 2 && metrics.longestParagraphWords <= paragraphMaxWords, 'Đoạn dài nhất có ' + metrics.longestParagraphWords + ' từ.' + (paragraphWords.length >= 2 && metrics.longestParagraphWords <= paragraphMaxWords ? ' Các đoạn đều ngắn, dễ đọc trên điện thoại.' : ' Tách đoạn dài hơn ' + paragraphMaxWords + ' từ thành các đoạn ngắn giữ trọn ý để dễ đọc trên điện thoại.')),
    finding('contentHasAssets', false, 'Chưa chấm ảnh minh họa.', false, false),
  ]
  const applicable = findings.filter(item => item.applicable).length
  const passed = findings.filter(item => item.applicable && item.passed).length
  const warnings = findings.filter(item => item.applicable && !item.passed)
  const score = keywordPresent && applicable ? Math.ceil(passed / applicable * 100) : 0
  return { version: seoReportVersion, score, passed, applicable, keywordPresent, findings, warnings, metrics }
}

export function evaluateSeo(article: SeoArticle, options: Pick<SeoInput, 'keyword' | 'siteUrl' | 'locale' | 'targetWords'>): SeoReport {
  return evaluateSeoFields({
    ...options,
    keyword: articleFocusKeyword(article, options.keyword),
    title: article.SeoTitle ?? article.Title,
    articleTitle: article.Title,
    description: article.Description,
    slug: article.Slug,
    contentHtml: article.Content,
    ...(article.Keywords?.length ? { relatedKeywords: article.Keywords } : {}),
  })
}
