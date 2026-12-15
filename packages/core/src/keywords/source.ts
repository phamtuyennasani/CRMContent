import { digest } from '../crypto.ts'
import { withTransaction, type Database } from '@crm/db'
import { UserError } from '../errors.ts'
import {
  keywordKinds, keywordLanguages, keywordMarkets, type Candidate, type KeywordInput, type KeywordKind, type KeywordResult,
} from './contracts.ts'

type Row = Record<string, unknown>
const object = (v: unknown): Row => v && typeof v === 'object' && !Array.isArray(v) ? v as Row : {}
const invalid = () => new UserError('not_available', 'Keyword Tool trả dữ liệu không hợp lệ.')
const exhausted = () => new UserError('quota_exhausted', 'Nguồn từ khóa đã đạt giới hạn yêu cầu. Hãy thử lại sau.')

// Giới hạn dùng chung giữa các worker. Mỗi dạng gợi ý cần một lần gọi nguồn.
async function reserveSource(db: Database, key?: string) {
  const scope = key ? 'keyword:pro:' + digest(key) : 'keyword:guest'
  await withTransaction(db, async tx => {
    await tx.insertInto('rate_windows').values({ scope, state: '[]' }).onDuplicateKeyUpdate({ scope }).execute()
    const row = await tx.selectFrom('rate_windows').select('state').where('scope', '=', scope).forUpdate().executeTakeFirstOrThrow()
    const now = Date.now()
    const times = (row.state as number[]).filter(t => t > now - (key ? 60_000 : 86_400_000))
    if (key ? times.length >= 15 : times.length >= 120 || times.filter(t => t > now - 3_600_000).length >= 60) throw exhausted()
    await tx.updateTable('rate_windows').set({ state: JSON.stringify([...times, now]) }).where('scope', '=', scope).execute()
  })
}

/** Guest có thể trả JSON hoặc luồng SSE. Đóng ngay khi đã có phản hồi RPC. */
async function readResponse(response: Response): Promise<Row> {
  if (!response.ok || response.status === 202 || response.status === 204) {
    await response.body?.cancel().catch(() => undefined)
    if (response.ok) return {}
    if (response.status === 429) throw exhausted()
    if ([401, 403].includes(response.status)) throw new UserError('not_available', 'Keyword Tool từ chối quyền truy cập. Kiểm tra nguồn và API key.')
    throw new UserError('not_available', 'Nguồn từ khóa chưa sẵn sàng (HTTP ' + response.status + ').')
  }
  const reader = response.body?.getReader()
  if (!reader) throw invalid()
  const sse = response.headers.get('content-type')?.includes('text/event-stream')
  const decoder = new TextDecoder()
  let size = 0, text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      size += value?.byteLength ?? 0
      if (size > 2 * 1024 * 1024) throw invalid()
      text += decoder.decode(value, { stream: !done })
      if (sse) {
        const frames = text.split(/\r?\n\r?\n/)
        text = done ? '' : frames.pop()!
        for (const frame of frames) {
          const data = frame.split(/\r?\n/).filter(s => s.startsWith('data:')).map(s => s.slice(5).trimStart()).join('\n')
          if (!data || data === '[DONE]') continue
          const rpc = object(JSON.parse(data))
          if ('result' in rpc || 'error' in rpc) return rpc
        }
      }
      if (done) return object(JSON.parse(text))
    }
  } catch { throw invalid() }
  finally { await reader.cancel().catch(() => undefined); reader.releaseLock() }
}

function unwrap(rpc: Row) {
  if (rpc.error) throw invalid()
  const result = object(rpc.result ?? rpc)
  let data = object(result.structuredContent)
  if (!Object.keys(data).length && Array.isArray(result.content)) {
    const text = result.content.map(object).find(c => c.type === 'text')?.text
    if (typeof text === 'string') {
      try { data = object(JSON.parse(text)) } catch { throw invalid() }
    }
  }
  if (!Object.keys(data).length) data = result
  if (data.rate_limit_reached) throw exhausted()
  if (result.isError || data.success === false || data.error) throw invalid()
  return data
}

const metric = (n: unknown, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max ? n : null

export function parseKeywords(raw: Row, paid: boolean): { rows: Candidate[], partial: boolean } {
  const data = unwrap(raw)
  if (!Array.isArray(data.data) && (!data.results || typeof data.results !== 'object')) throw invalid()
  const source = Array.isArray(data.data) ? data.data.map(object)
    : Object.entries(data.results as Row).map(([key, value]): Row => ({ string: key, ...object(value) }))
  const rows: Candidate[] = []
  for (const [i, item] of source.slice(0, 100).entries()) {
    const keyword = typeof item.string === 'string' ? item.string.normalize().replace(/\s+/gu, ' ').trim().slice(0, 240) : ''
    if (!keyword) continue
    const values = paid || (i < 5 && item.metrics_status !== 'requires Pro') ? item : {}
    const trend = metric(values.trend, paid ? -1 : -100)
    rows.push({
      keyword, volume: Number.isSafeInteger(values.volume) ? metric(values.volume) : null,
      trend: trend === null ? null : paid ? trend * 100 : trend,
      competition: metric(values.cmp, 0, 1), low: metric(values.top_of_page_bid_low), high: metric(values.top_of_page_bid_high),
    })
  }
  if (source.length && !rows.length) throw invalid()
  return { rows, partial: data.data_quality === 'partial' || data.results_may_be_incomplete === true || object(data.notice).code === 10 }
}

interface SourceOptions {
  apiKey?: string
  signal: AbortSignal
  fetcher?: typeof fetch
}

export async function fetchKeywords(db: Database, input: KeywordInput, options: SourceOptions): Promise<KeywordResult> {
  const { apiKey, signal } = options
  const market = keywordMarkets[input.country]
  const guest = 'https://mcp.keywordtool.io/guest'
  const headers: Record<string, string> = { 'content-type': 'application/json', accept: 'application/json' }
  const send = (url: string, data: unknown) => (options.fetcher ?? fetch)(url, {
    method: 'POST', headers: { ...headers }, redirect: 'error', body: JSON.stringify(data),
    signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
  })
  let rpcId = 0
  const rpc = (method: string, params: unknown) => send(guest, { jsonrpc: '2.0', id: ++rpcId, method, params })
  if (!apiKey) {
    headers.accept = 'application/json, text/event-stream'
    headers['MCP-Protocol-Version'] = '2025-03-26'
    const init = await rpc('initialize', { protocolVersion: headers['MCP-Protocol-Version'], capabilities: {}, clientInfo: { name: 'CRMContent', version: '1.0' } })
    const version = object((await readResponse(init)).result).protocolVersion
    if (typeof version !== 'string') throw invalid()
    headers['MCP-Protocol-Version'] = version
    const session = init.headers.get('mcp-session-id')
    if (session) headers['Mcp-Session-Id'] = session
    await readResponse(await send(guest, { jsonrpc: '2.0', method: 'notifications/initialized' }))
  }
  async function query(type: KeywordKind) {
    await reserveSource(db, apiKey)
    const response = apiKey ? await send('https://api.keywordtool.io/v2/search/suggestions/google', {
      apikey: apiKey, keyword: input.seed, country: input.country, language: input.locale, type, category: 'web',
      metrics: true, metrics_location: [market.location], metrics_language: [input.locale],
      metrics_network: 'googlesearchnetwork', metrics_currency: 'USD', output: 'json',
    }) : await rpc('tools/call', {
      name: 'keywordtool-suggestions-guest', arguments: { keyword: input.seed, platform: 'google', country: market.country,
        language: keywordLanguages[input.locale].source, type, limit: 100, next_page: 0 },
    })
    return parseKeywords(await readResponse(response), Boolean(apiKey))
  }

  const warnings: string[] = []
  const groups: Candidate[][] = []
  for (const kind of input.kinds) {
    signal.throwIfAborted()
    try {
      const { rows, partial } = await query(kind)
      groups.push(rows)
      if (partial) warnings.push(keywordKinds[kind] + ' có thể chưa đầy đủ.')
    } catch (error) {
      signal.throwIfAborted()
      warnings.push(keywordKinds[kind] + ' — ' + (error instanceof UserError ? error.message : 'Mất kết nối với Keyword Tool.'))
      if (error instanceof UserError && error.code === 'quota_exhausted') break
    }
  }
  // Xen kẽ từng nhóm để những từ được gửi cho AI có đủ các dạng gợi ý.
  const unique = new Map<string, Candidate>()
  for (let i = 0; i < Math.max(0, ...groups.map(g => g.length)); i++) {
    for (const group of groups) {
      const row = group[i]
      if (!row) continue
      const id = row.keyword.toLocaleLowerCase(input.locale)
      const prior = unique.get(id)
      if (!prior) unique.set(id, row)
      else for (const field of ['volume', 'trend', 'low', 'high', 'competition'] as const) prior[field] ??= row[field]
    }
  }
  if (!unique.size && warnings.length) throw new UserError('not_available', warnings.join(' '))
  return { candidates: [...unique.values()], warnings }
}
