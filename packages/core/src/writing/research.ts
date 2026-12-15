import { publicFetch, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'

/**
 * Bước "Đang nghiên cứu": tìm trên web trước khi lập dàn ý, lấy tiêu đề và trích đoạn của vài kết quả
 * làm tư liệu. Không bắt buộc: tìm lỗi thì bài vẫn viết tiếp, chỉ là không có nghiên cứu.
 */

export interface ResearchSource {
  title: string
  url: string
  snippet: string
}

export interface ResearchReview {
  /** found: có nguồn. empty: tìm được nhưng không có kết quả dùng được. unavailable: không tìm được. disabled: tắt. */
  status: 'found' | 'empty' | 'unavailable' | 'disabled'
  query: string
  checkedAt: string
  sources: ResearchSource[]
}

export interface ResearchOptions {
  locale: string
  timeoutMs: number
  maxResults: number
  /** Trang kết quả dạng HTML của DuckDuckGo. Test thay bằng máy chủ giả. */
  endpoint?: string
  policy?: FetchPolicy
  resolve?: Resolver
}

export const duckDuckGoEndpoint = 'https://html.duckduckgo.com/html/'

const regions: Record<string, string> = { vi: 'vn-vi', en: 'us-en', ja: 'jp-jp', ko: 'kr-kr', zh: 'cn-zh', ru: 'ru-ru', th: 'th-th', fr: 'fr-fr', de: 'de-de', lo: 'wt-wt', km: 'wt-wt' }

function decodeHtml(value: string): string {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, code: string) => { const point = Number(code); return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '' })
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => { const point = parseInt(code, 16); return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : '' })
    .replace(/\s+/g, ' ')
    .trim()
}

/** Link kết quả của DuckDuckGo đi qua /l/?uddg=<địa chỉ thật>. Chỉ nhận http(s), bỏ phần #. */
function sourceUrl(raw: string): string | null {
  try {
    let candidate = raw.startsWith('//') ? `https:${raw}` : raw
    const parsed = new URL(candidate, 'https://duckduckgo.com')
    if ((parsed.hostname === 'duckduckgo.com' || parsed.hostname.endsWith('.duckduckgo.com')) && parsed.pathname === '/l/') {
      candidate = parsed.searchParams.get('uddg') ?? ''
    } else candidate = parsed.href
    const url = new URL(candidate)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    if (url.hostname === 'duckduckgo.com' || url.hostname.endsWith('.duckduckgo.com')) return null
    url.hash = ''
    return url.href.length <= 2048 ? url.href : null
  } catch { return null }
}

/** Đọc trang kết quả HTML: tiêu đề nằm trong a.result__a, trích đoạn trong .result__snippet. */
export function parseDuckDuckGo(html: string, maxResults: number): ResearchSource[] {
  const results: ResearchSource[] = []
  const pattern = /<a[^>]*class=["'][^"']*\bresult__a\b[^"']*["'][^>]*>/gi
  const anchors = [...html.matchAll(pattern)]
  for (let index = 0; index < anchors.length && results.length < maxResults; index += 1) {
    const match = anchors[index]!
    const href = /href=["']([^"']+)["']/i.exec(match[0])?.[1]
    const start = match.index + match[0].length
    const end = anchors[index + 1]?.index ?? Math.min(html.length, start + 4000)
    const block = html.slice(start, end)
    const title = decodeHtml(block.slice(0, Math.max(0, block.indexOf('</a>'))))
    const snippet = decodeHtml(/class=["'][^"']*\bresult__snippet\b[^"']*["'][^>]*>([\s\S]*?)<\/(?:a|div|td)>/i.exec(block)?.[1] ?? '')
    const url = href ? sourceUrl(decodeHtml(href)) : null
    if (!url || !title || !snippet || results.some(item => item.url === url)) continue
    results.push({ title: title.slice(0, 300), url, snippet: snippet.slice(0, 800) })
  }
  return results
}

export async function researchTopic(keyword: string, options: ResearchOptions, now = new Date()): Promise<ResearchReview> {
  const query = keyword.replace(/\s+/g, ' ').trim().slice(0, 300)
  const review = (status: ResearchReview['status'], sources: ResearchSource[] = []): ResearchReview => ({ status, query, checkedAt: now.toISOString(), sources })
  if (!query) return review('empty')
  const url = new URL(options.endpoint ?? duckDuckGoEndpoint)
  url.searchParams.set('q', query)
  const region = regions[options.locale.toLowerCase().split('-')[0] ?? '']
  if (region) url.searchParams.set('kl', region)
  try {
    const response = await publicFetch(url.href, {
      method: 'GET', headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (compatible; BanBienTap/1.0)' },
      signal: AbortSignal.timeout(options.timeoutMs), maxBytes: 2 * 1024 * 1024,
    }, options.policy ?? { allowPrivate: false }, options.resolve)
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => undefined)
      return review('unavailable')
    }
    const sources = parseDuckDuckGo(await response.text(), Math.max(1, Math.min(10, options.maxResults)))
    return review(sources.length ? 'found' : 'empty', sources)
  } catch {
    return review('unavailable')
  }
}
