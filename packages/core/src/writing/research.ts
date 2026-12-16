import { publicFetch, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'

/**
 * Bước "Đang nghiên cứu": tìm trên web trước khi lập dàn ý, lấy tiêu đề và trích đoạn của vài kết quả
 * làm tư liệu. Không bắt buộc: tìm lỗi thì bài vẫn viết tiếp, chỉ là không có nghiên cứu.
 */

/** Công cụ tìm kiếm cho bước nghiên cứu. Tavily và Brave Search cần API key; DuckDuckGo miễn phí nhưng hay chặn truy cập tự động. */
export const researchProviders = ['tavily', 'brave', 'duckduckgo'] as const
export type ResearchProvider = typeof researchProviders[number]
export const researchProviderNames: Record<ResearchProvider, string> = { tavily: 'Tavily', brave: 'Brave Search', duckduckgo: 'DuckDuckGo' }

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
  /** Lý do không tìm được: blocked là trang tìm kiếm bắt xác minh người thật; auth là API key sai; quota là hết lượt tìm. */
  reason?: 'blocked' | 'http_error' | 'network' | 'auth' | 'quota'
  /** Công cụ đã cho kết quả này (lần tìm cuối nếu đã thử nhiều công cụ). */
  provider?: ResearchProvider
}

export interface ResearchOptions {
  /** Mặc định DuckDuckGo. */
  provider?: ResearchProvider
  /** Bắt buộc với Tavily và Brave Search. */
  apiKey?: string
  locale: string
  timeoutMs: number
  maxResults: number
  /** Địa chỉ gọi của công cụ (mặc định là địa chỉ thật). Test thay bằng máy chủ giả. */
  endpoint?: string
  policy?: FetchPolicy
  resolve?: Resolver
}

export const duckDuckGoEndpoint = 'https://html.duckduckgo.com/html/'
export const tavilyEndpoint = 'https://api.tavily.com/search'
export const braveEndpoint = 'https://api.search.brave.com/res/v1/web/search'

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
  const provider = options.provider ?? 'duckduckgo'
  const review = (status: ResearchReview['status'], sources: ResearchSource[] = [], reason?: ResearchReview['reason']): ResearchReview =>
    ({ status, query, checkedAt: now.toISOString(), sources, ...(reason ? { reason } : {}), provider })
  if (!query) return review('empty')
  const max = Math.max(1, Math.min(10, options.maxResults))
  const fetchOptions = (init: { method: 'GET' | 'POST', headers: Record<string, string>, body?: string }) => ({
    ...init, signal: AbortSignal.timeout(options.timeoutMs), maxBytes: 2 * 1024 * 1024,
  })
  const call = (url: string, init: Parameters<typeof fetchOptions>[0]) =>
    publicFetch(url, fetchOptions(init), options.policy ?? { allowPrivate: false }, options.resolve)
  const failed = async (response: Response) => {
    await response.body?.cancel().catch(() => undefined)
    return review('unavailable', [], provider !== 'duckduckgo' && (response.status === 401 || response.status === 403) ? 'auth'
      : response.status === 429 || response.status === 432 || response.status === 433 ? 'quota' : 'http_error')
  }
  try {
    if (provider === 'tavily' || provider === 'brave') {
      if (!options.apiKey) return review('unavailable', [], 'auth')
      if (provider === 'tavily') {
        const response = await call(options.endpoint ?? tavilyEndpoint, {
          method: 'POST',
          headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
          body: JSON.stringify({ query, max_results: max, search_depth: 'basic', topic: 'general', include_answer: false }),
        })
        if (response.status !== 200) return await failed(response)
        const sources = cleanSources(((await response.json()) as { results?: unknown[] }).results, max, item => [item.title, item.url, item.content])
        return review(sources.length ? 'found' : 'empty', sources)
      }
      const url = new URL(options.endpoint ?? braveEndpoint)
      url.searchParams.set('q', query)
      url.searchParams.set('count', String(max))
      const response = await call(url.href, { method: 'GET', headers: { accept: 'application/json', 'x-subscription-token': options.apiKey } })
      if (response.status !== 200) return await failed(response)
      const body = (await response.json()) as { web?: { results?: unknown[] } }
      const sources = cleanSources(body.web?.results, max, item => [item.title, item.url, item.description])
      return review(sources.length ? 'found' : 'empty', sources)
    }

    const url = new URL(options.endpoint ?? duckDuckGoEndpoint)
    url.searchParams.set('q', query)
    const region = regions[options.locale.toLowerCase().split('-')[0] ?? '']
    if (region) url.searchParams.set('kl', region)
    const response = await call(url.href, { method: 'GET', headers: { accept: 'text/html', 'user-agent': 'Mozilla/5.0 (compatible; BanBienTap/1.0)' } })
    // DuckDuckGo trả 202 kèm trang xác minh khi coi lượt tìm là tự động. Không vượt qua bước này, chỉ ghi lại lý do.
    if (response.status === 202) {
      await response.body?.cancel().catch(() => undefined)
      return review('unavailable', [], 'blocked')
    }
    if (response.status !== 200) return await failed(response)
    const html = await response.text()
    const sources = parseDuckDuckGo(html, max)
    if (!sources.length && /anomaly|challenge|bots use DuckDuckGo/i.test(html)) return review('unavailable', [], 'blocked')
    return review(sources.length ? 'found' : 'empty', sources)
  } catch {
    return review('unavailable', [], 'network')
  }
}

/** Kết quả JSON của Tavily/Brave: bỏ mục thiếu tiêu đề, trích đoạn hoặc link không phải http(s), bỏ trùng. */
function cleanSources(results: unknown[] | undefined, max: number, pick: (item: Record<string, unknown>) => unknown[]): ResearchSource[] {
  const sources: ResearchSource[] = []
  for (const raw of Array.isArray(results) ? results : []) {
    if (sources.length >= max) break
    if (!raw || typeof raw !== 'object') continue
    const [title, link, snippet] = pick(raw as Record<string, unknown>).map(value => typeof value === 'string' ? decodeHtml(value) : '')
    const url = link ? sourceUrl(link) : null
    if (!url || !title || !snippet || sources.some(item => item.url === url)) continue
    sources.push({ title: title.slice(0, 300), url, snippet: snippet.slice(0, 800) })
  }
  return sources
}

export interface ResearchChoice { provider: ResearchProvider, apiKey?: string, endpoint?: string }

/**
 * Thử lần lượt các công cụ: công cụ chính trước, công cụ có key còn lại làm dự phòng.
 * Dừng ở công cụ đầu tiên tìm được (kể cả không có kết quả); tất cả lỗi thì trả lỗi của công cụ chính.
 */
export async function researchWith(keyword: string, choices: ResearchChoice[], options: Omit<ResearchOptions, 'provider' | 'apiKey' | 'endpoint'>, now = new Date()) {
  let first: ResearchReview | undefined
  for (const choice of choices) {
    const result = await researchTopic(keyword, { ...options, ...choice }, now)
    if (result.status !== 'unavailable') return result
    first ??= result
  }
  return first ?? { status: 'disabled' as const, query: keyword, checkedAt: now.toISOString(), sources: [] }
}
