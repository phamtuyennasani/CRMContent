import { defaultImageSize } from '../media/image-size.ts'
import { checkUrl, NetworkError, publicFetch, readFailure, readJson, readText, type FetchPolicy, type Resolver } from './public-fetch.ts'

/** API tương thích OpenAI: loại nhà cung cấp duy nhất mà CRM hỗ trợ. */
export interface Connection {
  baseUrl: string
  apiKey: string
}

export type ProviderErrorCode = NetworkError['code'] | 'invalid_key' | 'unauthorized' | 'models_unsupported' | 'rate_limited'
  | 'provider_error' | 'not_openai_compatible' | 'no_models' | 'model_not_found' | 'rejected' | 'empty_reply'

export class ProviderError extends Error {
  override name = 'ProviderError'
  readonly code: ProviderErrorCode
  constructor(code: ProviderErrorCode, message: string) {
    super(message)
    this.code = code
  }
}

export interface ClientOptions {
  policy: FetchPolicy
  resolve?: Resolver
  signal?: AbortSignal
  /** Yêu cầu thứ hai cũng phải lấy lượt của nhà cung cấp trước khi gửi. */
  beforeCompatibilityRetry?: () => Promise<void>
}

/** Bỏ dấu / ở cuối. Không nhận query, vì đường dẫn API được nối thẳng vào sau. */
export function normalizeBaseUrl(input: string, policy: FetchPolicy): string {
  const value = input.trim()
  if (!value) throw new ProviderError('invalid_url', 'Nhập Base URL.')
  if (value.length > 500) throw new ProviderError('invalid_url', 'Base URL tối đa 500 ký tự.')
  let url: URL
  try { url = checkUrl(value, policy) } catch (error) {
    if (error instanceof NetworkError) throw new ProviderError(error.code, error.message)
    throw error
  }
  if (url.search) throw new ProviderError('invalid_url', 'Base URL không được chứa phần ?...')
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`
}

export function checkApiKey(value: string): string {
  const key = value.trim()
  if (!key) throw new ProviderError('invalid_key', 'Nhập API key.')
  if (key.length > 1000 || !/^[\x21-\x7e]+$/.test(key)) throw new ProviderError('invalid_key', 'API key chứa ký tự không hợp lệ.')
  return key
}

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

/** Lời báo lỗi của nhà cung cấp, đã bỏ key nếu bị nhắc lại trong đó. */
function upstreamMessage(body: unknown, apiKey: string): string {
  const error = object(object(body).error)
  const raw = typeof error.message === 'string' ? error.message : typeof object(body).message === 'string' ? object(body).message as string : ''
  const clean = raw.split(apiKey).join('***').replace(/\s+/g, ' ').trim().slice(0, 300)
  return clean ? ` Nhà cung cấp báo: "${clean}"` : ''
}

interface CallInit { method: 'GET' | 'POST', body?: unknown, timeoutMs: number, maxBytes?: number }

/** Gửi một yêu cầu; read đọc phản hồi trong cùng thời gian chờ, kể cả khi đang nhận luồng. */
async function request<T>(connection: Connection, path: string, init: CallInit, options: ClientOptions, read: (response: Response) => Promise<T>): Promise<T> {
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(init.timeoutMs)]) : AbortSignal.timeout(init.timeoutMs)
  try {
    const response = await publicFetch(`${connection.baseUrl}${path}`, {
      method: init.method, signal, ...(init.maxBytes ? { maxBytes: init.maxBytes } : {}),
      headers: { authorization: `Bearer ${connection.apiKey}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }, options.policy, options.resolve)
    return await read(response)
  } catch (error) {
    if (error instanceof NetworkError) {
      throw new ProviderError(error.code, error.code === 'timeout' ? `Máy chủ không trả lời xong trong ${Math.round(init.timeoutMs / 1000)} giây.` : error.message)
    }
    throw error
  }
}

const call = (connection: Connection, path: string, init: CallInit, options: ClientOptions) =>
  request(connection, path, init, options, async response => ({ status: response.status, body: await readJson(response) }))

function failure(status: number, body: unknown, apiKey: string, notFound: () => ProviderError): ProviderError {
  if (status === 401 || status === 403) return new ProviderError('unauthorized', 'API key không đúng, đã hết hạn hoặc không có quyền.')
  if (status === 404 || status === 405) return notFound()
  if (status === 429) return new ProviderError('rate_limited', `Nhà cung cấp đang giới hạn số yêu cầu hoặc tài khoản đã hết tiền.${upstreamMessage(body, apiKey)}`)
  if (status >= 500) return new ProviderError('provider_error', `Máy chủ của nhà cung cấp đang lỗi (mã ${status}). Thử lại sau.`)
  return new ProviderError('rejected', `Nhà cung cấp từ chối yêu cầu (mã ${status}).${upstreamMessage(body, apiKey)}`)
}

/** GET {base_url}/models. Trả về danh sách mã model, đã bỏ trùng và sắp xếp. */
export async function listModels(connection: Connection, options: ClientOptions): Promise<string[]> {
  const { status, body } = await call(connection, '/models', { method: 'GET', timeoutMs: 20_000 }, options)
  if (status < 200 || status >= 300) {
    throw failure(status, body, connection.apiKey, () => new ProviderError('models_unsupported',
      `Không tìm thấy ${connection.baseUrl}/models. Kiểm tra Base URL (thường kết thúc bằng /v1). Nhà cung cấp không hỗ trợ /models thì không dùng được.`))
  }
  const list = Array.isArray(body) ? body : object(body).data
  if (!Array.isArray(list)) throw new ProviderError('not_openai_compatible', 'Địa chỉ này không trả về danh sách model theo chuẩn OpenAI. Kiểm tra Base URL.')
  const ids = new Set<string>()
  for (const item of list) {
    const id = typeof item === 'string' ? item : object(item).id
    if (typeof id === 'string' && id.trim() && id.length <= 160) ids.add(id.trim())
  }
  if (!ids.size) throw new ProviderError('no_models', 'Nhà cung cấp không trả về model nào cho key này.')
  return [...ids].sort((a, b) => a.localeCompare(b))
}

export interface TokenUsage {
  input: number
  output: number
}

/** Đọc số token theo chuẩn OpenAI. Không có thì trả null: chưa tính được chi phí. */
export function readUsage(value: unknown): TokenUsage | null {
  const usage = object(value)
  const input = usage.prompt_tokens ?? usage.input_tokens
  const output = usage.completion_tokens ?? usage.output_tokens
  return Number.isSafeInteger(input) && Number.isSafeInteger(output) && (input as number) >= 0 && (output as number) >= 0
    ? { input: input as number, output: output as number } : null
}

const modelMissing = (model: string) => () => new ProviderError('model_not_found', `Nhà cung cấp không nhận model "${model}" hoặc không hỗ trợ /chat/completions.`)

interface Completion {
  text: string
  finishReason: string | null
  usage: TokenUsage | null
  responseId: string | null
}

/** Câu trả lời dài nhất được nhận, tính bằng ký tự. */
const maxReplyCharacters = 4 * 1024 * 1024
/** Luồng SSE bọc mỗi mảnh trong một JSON riêng nên dài hơn nhiều so với câu trả lời. */
const maxStreamBytes = 32 * 1024 * 1024
const tooLong = () => new ProviderError('too_large', 'Câu trả lời của nhà cung cấp quá dài.')

/** Nội dung có thể là chuỗi hoặc mảng các phần có text. */
function contentText(content: unknown): string {
  return typeof content === 'string' ? content
    : Array.isArray(content) ? content.map(part => typeof object(part).text === 'string' ? object(part).text as string : '').join('') : ''
}

/** Phản hồi JSON một lần, khi gửi stream: false hoặc nhà cung cấp bỏ qua stream: true. */
function completionOf(body: unknown): Completion {
  const choices = object(body).choices
  if (!Array.isArray(choices) || !choices.length) throw new ProviderError('not_openai_compatible', 'Phản hồi không có "choices" theo chuẩn OpenAI.')
  const choice = object(choices[0])
  const text = contentText(object(choice.message).content)
  if (text.length > maxReplyCharacters) throw tooLong()
  const id = object(body).id
  return {
    text, finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    usage: readUsage(object(body).usage), responseId: typeof id === 'string' ? id.slice(0, 255) : null,
  }
}

/** Ghép các mảnh SSE của /chat/completions (stream: true) thành một câu trả lời. */
class ChatStream {
  private pending = ''
  private text = ''
  private finishReason: string | null = null
  private usage: TokenUsage | null = null
  private responseId: string | null = null
  private readonly apiKey: string
  /** Đã nhận data: [DONE]. */
  ended = false

  constructor(apiKey: string) { this.apiKey = apiKey }

  feed(chunk: string) {
    if (this.ended) return
    const frames = (this.pending + chunk).split(/\r?\n\r?\n/)
    this.pending = frames.pop()!
    for (const frame of frames) if (!this.ended) this.frame(frame)
  }

  /** Luồng đã đóng. Không có [DONE] lẫn finish_reason nghĩa là kết nối bị cắt giữa chừng. */
  finish(): Completion {
    if (!this.ended && this.pending.trim()) this.frame(this.pending)
    this.pending = ''
    if (!this.ended && !this.finishReason) throw new ProviderError('unreachable', 'Kết nối bị ngắt khi nhà cung cấp đang trả lời.')
    return { text: this.text, finishReason: this.finishReason, usage: this.usage, responseId: this.responseId }
  }

  private frame(frame: string) {
    let event = ''
    const lines: string[] = []
    for (const line of frame.split(/\r?\n/)) {
      if (line.startsWith('data:')) lines.push(line.slice(line.startsWith('data: ') ? 6 : 5))
      else if (line.startsWith('event:')) event = line.slice(6).trim()
    }
    // Dòng bắt đầu bằng ":" là tín hiệu giữ kết nối, không có dữ liệu.
    if (!lines.length) return
    const data = lines.join('\n')
    if (data.trim() === '[DONE]') { this.ended = true; return }
    let body: unknown
    try { body = JSON.parse(data) } catch {
      throw new ProviderError('bad_response', 'Luồng trả lời của nhà cung cấp có dữ liệu không đọc được.')
    }
    const chunk = object(body)
    if (event === 'error' || chunk.error) {
      throw new ProviderError('provider_error', `Nhà cung cấp báo lỗi khi đang trả lời.${upstreamMessage(body, this.apiKey)}`)
    }
    if (typeof chunk.id === 'string' && chunk.id && !this.responseId) this.responseId = chunk.id.slice(0, 255)
    // Với include_usage, số token nằm ở mảnh cuối (choices rỗng); các mảnh trước có usage: null.
    this.usage = readUsage(chunk.usage) ?? this.usage
    if (!Array.isArray(chunk.choices)) return
    for (const item of chunk.choices) {
      const choice = object(item)
      if (typeof choice.index === 'number' && choice.index !== 0) continue
      this.text += contentText(object(choice.delta ?? choice.message).content)
      if (this.text.length > maxReplyCharacters) throw tooLong()
      if (typeof choice.finish_reason === 'string' && choice.finish_reason) this.finishReason = choice.finish_reason
    }
  }
}

type ChatReply = { completion: Completion } | { status: number, body: unknown }

/** Đọc phản hồi /chat/completions: luồng SSE, JSON thường, hoặc lỗi kèm mã HTTP. */
async function readCompletion(response: Response, apiKey: string): Promise<ChatReply> {
  if (response.status < 200 || response.status >= 300) return { status: response.status, body: await readJson(response) }
  const stream = new ChatStream(apiKey)
  if (!response.headers.get('content-type')?.includes('text/event-stream')) {
    const text = await readText(response)
    let body: unknown
    try { body = JSON.parse(text) } catch {
      // Vài máy chủ trả luồng SSE mà không đặt content-type.
      if (/^\s*(?:data|event):/.test(text)) { stream.feed(`${text}\n\n`); return { completion: stream.finish() } }
    }
    return { completion: completionOf(body) }
  }
  const reader = response.body?.getReader()
  const decoder = new TextDecoder()
  try {
    while (reader && !stream.ended) {
      const { value, done } = await reader.read().catch((error: unknown) => { throw readFailure(error) })
      if (done) break
      stream.feed(decoder.decode(value, { stream: true }))
    }
    stream.feed(decoder.decode())
  } finally {
    // Đã có [DONE] hoặc gặp lỗi: đóng kết nối, không chờ máy chủ tự đóng.
    await reader?.cancel().catch(() => undefined)
  }
  return { completion: stream.finish() }
}

type ChatBody = Record<string, unknown>

/** Yêu cầu trả từng phần qua SSE, kèm số token ở mảnh cuối. */
const streaming = { stream: true, stream_options: { include_usage: true } }

/**
 * Bỏ các tham số không bắt buộc mà nhà cung cấp vừa nêu tên khi từ chối (400/422). Null nếu lỗi không do chúng.
 * Chỉ được gửi lại một lần, nên bỏ cùng lúc mọi tham số bị nêu tên. Từ chối stream thì gửi lại không stream.
 */
function withoutRejected(body: ChatBody, status: number, reply: unknown): ChatBody | null {
  if (status !== 400 && status !== 422) return null
  const message = JSON.stringify(object(reply).error ?? reply ?? '')
  const next = { ...body }
  if ('response_format' in next && /response_format|json_object|json mode/i.test(message)) delete next.response_format
  if ('stream_options' in next && /stream_options|include_usage/i.test(message)) delete next.stream_options
  if (next.stream === true && /\bstream(?:ing)?\b/i.test(message)) { next.stream = false; delete next.stream_options }
  return JSON.stringify(next) === JSON.stringify(body) ? null : next
}

/** POST /chat/completions, nhận luồng hoặc JSON. Gửi lại tối đa một lần nếu nhà cung cấp từ chối tham số không bắt buộc. */
async function complete(connection: Connection, model: string, body: ChatBody, timeoutMs: number, options: ClientOptions): Promise<Completion> {
  const send = (payload: ChatBody) => request(connection, '/chat/completions', { method: 'POST', body: payload, timeoutMs, maxBytes: maxStreamBytes },
    options, response => readCompletion(response, connection.apiKey))
  let reply = await send(body)
  if (!('completion' in reply)) {
    const retry = withoutRejected(body, reply.status, reply.body)
    if (retry) {
      await options.beforeCompatibilityRetry?.()
      reply = await send(retry)
    }
  }
  if (!('completion' in reply)) throw failure(reply.status, reply.body, connection.apiKey, modelMissing(model))
  return reply.completion
}

/** Gọi thử một model viết bài bằng một câu rất ngắn, theo đúng cách gọi khi viết bài (stream). */
export async function testChatModel(connection: Connection, model: string, options: ClientOptions) {
  const started = Date.now()
  const result = await complete(connection, model, {
    model, messages: [{ role: 'user', content: 'Trả lời đúng một từ: OK' }], max_tokens: 200, ...streaming,
  }, 60_000, options)
  return { reply: result.text.trim().slice(0, 200), latencyMs: Date.now() - started, usage: result.usage }
}

export type GeneratedImage = { kind: 'base64', data: string } | { kind: 'url', url: string }

function rejectsImageSize(body: unknown): boolean {
  const response = object(body)
  const error = object(response.error ?? body)
  if (error.param) return error.param === 'size'
  if (error.code === 'invalid_size' || error.code === 'unsupported_size') return true
  if (Array.isArray(response.detail)) return response.detail.some(issue => {
    const path = object(issue).loc
    return Array.isArray(path) && path.at(-1) === 'size'
  })
  const message = String(error.message ?? response.detail ?? '')
  return message.includes(defaultImageSize) || /\b(?:image[_ ]size|invalid size|unsupported size|size (?:is|must|should|not))\b|["']size["']|kích thước ảnh/i.test(message)
}

/** Tạo một ảnh thật. Có tính phí ở nhà cung cấp, nên chỉ gọi khi người dùng đã đồng ý. */
export async function generateImage(connection: Connection, model: string, prompt: string, size: string | null, options: ClientOptions) {
  const started = Date.now()
  const init = { method: 'POST' as const, timeoutMs: 180_000, maxBytes: 32 * 1024 * 1024 }
  const base = { model, prompt, n: 1 }
  let { status, body } = await call(connection, '/images/generations', {
    ...init, body: { ...base, size: size ?? defaultImageSize },
  }, options)
  // Một số model chỉ chấp nhận vài kích thước cố định. Giữ nguyên cấu hình người dùng đã nhập.
  if (size === null && (status === 400 || status === 422) && rejectsImageSize(body)) {
    await options.beforeCompatibilityRetry?.()
    ;({ status, body } = await call(connection, '/images/generations', { ...init, body: base }, options))
  }
  if (status < 200 || status >= 300) {
    throw failure(status, body, connection.apiKey, () => new ProviderError('model_not_found', `Nhà cung cấp không nhận model "${model}" hoặc không hỗ trợ /images/generations.`))
  }
  const first = object(Array.isArray(object(body).data) ? (object(body).data as unknown[])[0] : undefined)
  let image: GeneratedImage | null = null
  if (typeof first.b64_json === 'string' && first.b64_json) image = { kind: 'base64', data: first.b64_json }
  else if (typeof first.url === 'string' && /^https:\/\//.test(first.url)) image = { kind: 'url', url: first.url }
  if (!image) throw new ProviderError('empty_reply', 'Nhà cung cấp không trả về ảnh nào.')
  return { image, latencyMs: Date.now() - started, usage: readUsage(object(body).usage) }
}

export const imageSizePattern = /^\d{2,5}x\d{2,5}$/

export interface ChatRequest {
  system: string
  prompt: string
  maxTokens: number
  /** Mặc định 10 phút: bài dài với model suy luận có thể chạy lâu. */
  timeoutMs?: number
}

export interface ChatResult {
  text: string
  /** stop, length, content_filter... null khi nhà cung cấp không báo. */
  finishReason: string | null
  usage: TokenUsage | null
  responseId: string | null
  latencyMs: number
}

/**
 * POST /chat/completions, yêu cầu trả JSON, nhận kết quả qua stream.
 * Stream giữ cho kết nối luôn có dữ liệu: proxy hay CDN đứng trước nhiều nhà cung cấp cắt kết nối im lặng sau 60–100 giây,
 * trong khi bài dài có thể chạy nhiều phút. Nhà cung cấp từ chối response_format, stream_options hay stream
 * thì gửi lại một lần không có các tham số đó (prompt đã yêu cầu JSON).
 */
export async function chatJson(connection: Connection, model: string, request: ChatRequest, options: ClientOptions): Promise<ChatResult> {
  const started = Date.now()
  const result = await complete(connection, model, {
    model, max_tokens: request.maxTokens, ...streaming,
    messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.prompt }],
    response_format: { type: 'json_object' },
  }, request.timeoutMs ?? 600_000, options)
  return { ...result, latencyMs: Date.now() - started }
}
