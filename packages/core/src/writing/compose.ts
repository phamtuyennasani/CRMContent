import { Parser } from 'htmlparser2'
import { foldSearchText } from '../sites/urls.ts'

/**
 * Chèn 2 ảnh trong bài do hệ thống làm, không nhờ AI (docs/06-tao-anh.md, mục 2):
 * 1. Tìm H2 khớp với phần dàn ý đã chọn, chèn sau đoạn văn đầu tiên của phần đó.
 * 2. H2 đã bị đổi khi viết: lấy H2 cùng thứ tự. Không có thì chèn vào khoảng 1/3 và 2/3 bài.
 * 3. Chỉ chèn sau đoạn văn ở cấp ngoài cùng, không vào trong bảng, danh sách, trích dẫn.
 *    Hai ảnh không nằm cùng một phần nếu bài có từ hai phần trở lên.
 */

export interface InlineImage {
  /** Phần trong dàn ý, tính từ 1. */
  sectionIndex: number
  url: string
  alt: string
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

const escapeAttribute = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const figureHtml = (image: Pick<InlineImage, 'url' | 'alt' | 'width' | 'height'>) =>
  `<figure><img src="${escapeAttribute(image.url)}" alt="${escapeAttribute(image.alt)}" width="${image.width}" height="${image.height}" loading="lazy"></figure>`

export function insertImages(html: string, images: readonly InlineImage[], headings: readonly string[]): string {
  if (!images.length) return html
  const blocks = topLevelBlocks(html)
  const h2 = blocks.map((block, index) => ({ block, index })).filter(item => item.block.tag === 'h2')
  const paragraphs = blocks.map((block, index) => ({ block, index })).filter(item => item.block.tag === 'p')
  if (!paragraphs.length) return html

  // Phần chứa một khối: số H2 đứng trước nó (0 là phần mở bài).
  const sectionOf = (blockIndex: number) => h2.filter(item => item.index < blockIndex).length
  const firstParagraphAfter = (h2Position: number) => {
    const from = h2[h2Position]!.index
    const until = h2[h2Position + 1]?.index ?? blocks.length
    return paragraphs.find(item => item.index > from && item.index < until)
  }
  const used = new Set<number>()
  const usedSections = new Set<number>()
  const sections = h2.length

  const chosen: { at: number, image: InlineImage }[] = []
  images.forEach((image, order) => {
    const wanted = foldSearchText(headings[image.sectionIndex - 1] ?? '')
    const candidates: (typeof paragraphs[number] | undefined)[] = []
    const byText = wanted ? h2.findIndex(item => foldSearchText(item.block.text) === wanted) : -1
    if (byText >= 0) candidates.push(firstParagraphAfter(byText))
    if (image.sectionIndex - 1 < h2.length) candidates.push(firstParagraphAfter(image.sectionIndex - 1))
    // Dự phòng: khoảng 1/3 và 2/3 bài.
    const fraction = (order + 1) / (images.length + 1)
    candidates.push(paragraphs[Math.min(paragraphs.length - 1, Math.floor(paragraphs.length * fraction))])
    // Còn trùng thì lấy đoạn đầu của một phần khác chưa có ảnh.
    for (let position = 0; position < h2.length; position += 1) candidates.push(firstParagraphAfter(position))
    candidates.push(...paragraphs)
    const pick = candidates.find(item => item && !used.has(item.index)
      && (sections < 2 || !usedSections.has(sectionOf(item.index))))
      ?? candidates.find(item => item && !used.has(item.index))
    if (!pick) return
    used.add(pick.index)
    usedSections.add(sectionOf(pick.index))
    chosen.push({ at: pick.block.end + 1, image })
  })

  let result = html
  for (const { at, image } of chosen.sort((a, b) => b.at - a.at)) result = result.slice(0, at) + figureHtml(image) + result.slice(at)
  return result
}
