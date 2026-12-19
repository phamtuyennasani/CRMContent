import { Parser } from 'htmlparser2'
import { foldSearchText, searchTerms } from '../sites/urls.ts'

export interface InlineImage {
  /** Thứ tự H2 của bài lúc soạn mô tả ảnh, tính từ 1. Bài cũ: phần trong dàn ý. */
  sectionIndex: number
  /** Tiêu đề phần lúc soạn mô tả ảnh. Không có (bài cũ) thì lấy theo sectionIndex trong headings. */
  heading?: string
  /** Câu trong bài mà ảnh minh họa: ảnh nằm ngay sau đoạn chứa câu này (ngay trên đoạn, nếu đó là đoạn khép lại bài). */
  anchor?: string
  purpose?: string
  url: string
  alt: string
  caption?: string | null
  width: number
  height: number
}

interface Block { tag: string, start: number, end: number, text: string }

/** Các thẻ ở cấp ngoài cùng của bài, kèm vị trí trong chuỗi HTML. */
function topLevelBlocks(html: string): Block[] {
  const blocks: Block[] = []
  let depth = 0
  let current: Block | null = null
  const parser = new Parser({
    onopentag(name) {
      if (depth === 0) current = { tag: name, start: parser.startIndex, end: parser.endIndex, text: '' }
      depth += 1
    },
    ontext(text) { if (current) current.text += text },
    onclosetag(name, implied) {
      depth = Math.max(0, depth - 1)
      if (depth === 0 && current) {
        // Thẻ tự đóng (br, hr) hoặc thẻ thiếu thẻ đóng: kết thúc tại vị trí hiện tại.
        current.end = implied ? parser.startIndex - 1 : parser.endIndex
        blocks.push(current)
        current = null
      }
      void name
    },
  }, { decodeEntities: true, lowerCaseTags: true })
  parser.write(html)
  parser.end()
  return blocks
}

const escapeHtml = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function figureHtml(image: Pick<InlineImage, 'url' | 'alt' | 'caption' | 'width' | 'height'>) {
  // Bài cũ chỉ có alt. Lấy mô tả đó khi xuất bài để giữ nguyên dữ liệu đã lưu.
  const caption = image.caption?.trim() || image.alt.trim()
  const img = `<img src="${escapeHtml(image.url)}" alt="${escapeHtml(image.alt)}" width="${image.width}" height="${image.height}" loading="lazy">`
  return `<figure>${img}${caption ? `<figcaption>${escapeHtml(caption)}</figcaption>` : ''}</figure>`
}

const extraSection = /^(?:\d+ )?(?:mo bai|loi mo dau|ket luan|loi ket|tong ket|hoi dap|(?:cac )?cau hoi thuong gap|faqs?|frequently asked questions|introduction|conclusion)(?: |$)/
const callToAction = /^(?:xem them|doc them|lien he ngay|dang ky ngay|read more|related articles)(?: |$)/

export interface ArticleSection {
  /** Thứ tự H2 trong bài, tính từ 1. */
  index: number
  heading: string
  /** Chữ của cả phần, gồm tiêu đề phụ, danh sách và bảng. */
  text: string
  /** Phần khép lại bài: sau H2 này bài không còn phần nào. */
  closing?: true
}

const tidy = (value: string) => value.replace(/\s+/g, ' ').trim()

/**
 * Mở bài và các phần H2 của bài đã viết, để soạn mô tả ảnh theo nội dung thật.
 * Bỏ hỏi đáp, kết luận và phần rỗng; chỉ mục vẫn là thứ tự H2 trong bài. Bài không chia H2 thì cả bài là một phần.
 */
export function articleSections(html: string): { intro: string, sections: ArticleSection[] } {
  const all: ArticleSection[] = []
  let intro = ''
  for (const block of topLevelBlocks(html)) {
    const text = tidy(block.text)
    const current = all.at(-1)
    if (block.tag === 'h2') all.push({ index: all.length + 1, heading: text, text: '' })
    else if (!text) continue
    else if (current) current.text += (current.text ? ' ' : '') + text
    else intro += (intro ? ' ' : '') + text
  }
  const sections = all.filter(section => section.text && !extraSection.test(foldSearchText(section.heading)))
  // Bài kết bằng hỏi đáp hoặc kết luận thì phần nội dung cuối vẫn còn chữ phía sau, không tính là phần khép lại bài.
  const closing = sections.at(-1)
  if (closing && closing === all.at(-1)) closing.closing = true
  if (sections.length) return { intro, sections }
  return { intro: '', sections: intro ? [{ index: 1, heading: '', text: intro }] : [] }
}

/**
 * Các phần được nhận ảnh. Bỏ phần khép lại bài khi các phần còn lại vẫn đủ cho mỗi ảnh một phần,
 * để ảnh không dồn xuống cuối bài.
 */
export function imageSections(sections: readonly ArticleSection[], inlineImages: number): readonly ArticleSection[] {
  const open = sections.filter(section => !section.closing)
  return open.length && open.length >= inlineImages ? open : sections
}

interface Paragraph {
  at: number
  section: number
  heading: string
  subheading: string
  text: string
}

/** Đọc lại HTML cuối cùng vì khi viết và sửa SEO, tiêu đề và thứ tự các phần có thể thay đổi. */
function imageParagraphs(html: string) {
  const blocks = topLevelBlocks(html)
  const hasHeadings = blocks.some(block => block.tag === 'h2')
  const last = blocks.findLastIndex(block => tidy(block.text))
  const paragraphs: Paragraph[] = []
  let section = 0
  let heading = ''
  let subheading = ''
  for (const [index, block] of blocks.entries()) {
    if (block.tag === 'h2') {
      section++
      heading = foldSearchText(block.text)
      subheading = ''
    } else if (block.tag === 'h3' || block.tag === 'h4') {
      subheading = foldSearchText(block.text)
    } else if (block.tag === 'p') {
      if ((hasHeadings && !section) || extraSection.test(heading) || extraSection.test(subheading)) continue
      const text = foldSearchText(block.text)
      if (!text || callToAction.test(text)) continue
      // Không tách lời dẫn khỏi bảng hoặc danh sách ngay sau nó.
      if (/[:：]\s*$/.test(block.text) && ['table', 'ol', 'ul'].includes(blocks[index + 1]?.tag ?? '')) continue
      // Ảnh nằm ngay sau đoạn. Riêng đoạn khép lại bài thì ảnh nằm ngay trên đoạn, để bài không kết thúc bằng ảnh.
      const at = index === last && index > 0 ? blocks[index - 1]!.end + 1 : block.end + 1
      paragraphs.push({ at, section, heading, subheading, text })
    }
  }
  return paragraphs
}

/** Ưu tiên cụm nguyên vẹn. Một từ chung giữa hai cụm dài thường chỉ là chủ đề chung của cả bài. */
function matchFor(value: string) {
  const phrase = foldSearchText(value)
  const terms = searchTerms(value)
  return (text: string) => {
    if (!text || !phrase) return 0
    const padded = ' ' + text + ' '
    if (padded.includes(' ' + phrase + ' ')) return 1
    const common = terms.filter(term => padded.includes(' ' + term + ' ')).length
    return common >= 2 ? common / terms.length : 0
  }
}

export function composeInlineImages(html: string, images: readonly InlineImage[], headings: readonly string[]) {
  const sections = images.map((): number | null => null)
  if (!images.length) return { html, sections }
  const paragraphs = imageParagraphs(html)
  if (!paragraphs.length) return { html, sections }

  const ranked = images.map((image, order) => {
    const wanted = foldSearchText(image.heading ?? headings[image.sectionIndex - 1] ?? '')
    const topic = matchFor(wanted)
    const scene = matchFor(image.alt)
    const purpose = matchFor(image.purpose ?? '')
    const quoted = matchFor(image.anchor ?? '')
    const fallback = Math.floor(paragraphs.length * (order + 1) / (images.length + 1))
    const candidates = paragraphs.map((p, index) => {
      // Đoạn chứa câu được minh họa là căn cứ mạnh nhất, rồi tới cảnh trong đoạn và H2 khớp. Số thứ tự chỉ dùng khi thiếu căn cứ.
      const title = wanted && wanted === p.heading ? 4 : 2 * topic(p.heading)
      const context = scene(p.heading) + scene(p.subheading) + topic(p.subheading)
      const content = 8 * quoted(p.text) + 4 * scene(p.text) + 2 * topic(p.text) + purpose(p.text)
      const score = title + context + content
      const tie = p.section === image.sectionIndex ? 2 : !score && index === fallback ? 1 : 0
      return { ...p, score, tie }
    }).sort((a, b) => b.score - a.score || b.tie - a.tie)

    // Khi hai ảnh cùng nhắm một phần, giữ phần đó cho ảnh khó tìm được vị trí thay thế hơn.
    const best = candidates[0]!
    const alternative = candidates.find(p => p.section !== best.section)
    return { image, order, candidates, priority: best.score - (alternative?.score ?? 0) }
  })

  const usedSections = new Set<number>()
  const chosen: { at: number, image: InlineImage }[] = []
  for (const { image, order, candidates } of ranked.sort((a, b) => b.priority - a.priority)) {
    const pick = candidates.find(p => !usedSections.has(p.section))
      ?? candidates.find(p => !chosen.some(item => item.at === p.at))
    if (!pick) continue
    usedSections.add(pick.section)
    sections[order] = pick.section || null
    chosen.push({ at: pick.at, image })
  }

  let result = html
  for (const { at, image } of chosen.sort((a, b) => b.at - a.at)) result = result.slice(0, at) + figureHtml(image) + result.slice(at)
  return { html: result, sections }
}

export function insertImages(html: string, images: readonly InlineImage[], headings: readonly string[]): string {
  return composeInlineImages(html, images, headings).html
}
