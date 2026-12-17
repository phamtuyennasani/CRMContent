import sanitizeHtml from 'sanitize-html'
import { articleStyleRules, sanitizeArticleStyle } from './article-styles.ts'

export interface SanitizeOptions {
  /**
   * Chỉ giữ ảnh có địa chỉ bắt đầu bằng tiền tố này (`{PUBLIC_URL}/media/`). Ảnh do AI tự viết vào bài bị loại.
   * Bỏ trống: không giữ ảnh nào.
   */
  mediaPrefix?: string
  /** Chỉ giữ liên kết tới các URL này; liên kết khác bị gỡ, giữ lại chữ. Bỏ trống: giữ mọi liên kết http(s). */
  allowedLinks?: ReadonlySet<string>
  /**
   * Đổi href AI viết sang đúng URL đã cấp (khác nhau dấu / cuối, www, http/https, đường dẫn tương đối...).
   * Trả null thì gỡ liên kết, giữ lại chữ. Có thì dùng thay cho allowedLinks.
   */
  resolveLink?: (href: string) => string | null
}

/** Bài đã lưu và bản xuất dùng chung một danh sách thẻ, thuộc tính và CSS inline an toàn. */
export function sanitizeArticleContent(content: string, options: SanitizeOptions = {}): string {
  const media = options.mediaPrefix
  return sanitizeHtml(content, {
    // Bỏ cả lời chú thích AI tự chèn vào bản nháp để tránh lặp khi CRM ghép ảnh.
    nonTextTags: media ? undefined : ['script', 'style', 'textarea', 'option', 'xmp', 'figcaption'],
    allowedTags: ['p', 'h2', 'h3', 'h4', 'ul', 'ol', 'li', 'strong', 'em', 'b', 'i', 'a', 'span', 'blockquote', 'table', 'thead', 'tbody',
      'tr', 'th', 'td', 'br', 'hr', 'code', 'pre', ...(media ? ['figure', 'img', 'figcaption'] : [])],
    allowedAttributes: {
      '*': ['style'], a: ['href'], th: ['scope', 'colspan', 'rowspan'], td: ['colspan', 'rowspan'],
      ...(media ? { img: ['src', 'alt', 'width', 'height', 'loading'] } : {}),
    },
    allowedStyles: { '*': articleStyleRules },
    exclusiveFilter: frame => frame.tag === 'img' && !(media && typeof frame.attribs.src === 'string' && frame.attribs.src.startsWith(media)
      && /^[\w./:-]+\.webp$/.test(frame.attribs.src)),
    transformTags: {
      '*': (tagName, attribs) => {
        if (attribs.style) {
          const style = sanitizeArticleStyle(attribs.style)
          if (style) attribs.style = style
          else delete attribs.style
        }
        if (tagName === 'a' && options.resolveLink) {
          const href = options.resolveLink(attribs.href ?? '')
          if (!href) return { tagName: 'span', attribs: {} }
          attribs.href = href
        } else if (tagName === 'a' && options.allowedLinks && !options.allowedLinks.has(attribs.href ?? '')) {
          return { tagName: 'span', attribs: {} }
        }
        return { tagName, attribs }
      },
    },
    allowedSchemes: ['https', 'http', 'mailto'],
    allowProtocolRelative: false,
  })
}

/** Chữ hiển thị, không thẻ. */
export function plainText(html: string): string {
  return sanitizeHtml(html, { allowedTags: [], allowedAttributes: {} }).replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim()
}
