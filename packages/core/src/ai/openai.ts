import { defaultImageSize } from '../media/image-size.ts'
import { checkUrl, NetworkError, publicFetch, readJson, type FetchPolicy, type Resolver } from './public-fetch.ts'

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

async function call(connection: Connection, path: string, init: { method: 'GET' | 'POST', body?: unknown, timeoutMs: number, maxBytes?: number },
  options: ClientOptions): Promise<{ status: number, body: unknown }> {
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(init.timeoutMs)]) : AbortSignal.timeout(init.timeoutMs)
  try {
    const response = await publicFetch(`${connection.baseUrl}${path}`, {
      method: init.method, signal, ...(init.maxBytes ? { maxBytes: init.maxBytes } : {}),
      headers: { authorization: `Bearer ${connection.apiKey}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }, options.policy, options.resolve)
    return { status: response.status, body: await readJson(response) }
  } catch (error) {
    if (error instanceof NetworkError) {
      throw new ProviderError(error.code, error.code === 'timeout' ? `Máy chủ không phản hồi sau ${Math.round(init.timeoutMs / 1000)} giây.` : error.message)
    }
    throw error
  }
}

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

/** Gọi thử một model viết bài bằng một câu rất ngắn. */
export async function testChatModel(connection: Connection, model: string, options: ClientOptions) {
  const started = Date.now()
  const { status, body } = await call(connection, '/chat/completions', {
    method: 'POST', timeoutMs: 60_000,
    body: { model, messages: [{ role: 'user', content: 'Trả lời đúng một từ: OK' }], max_tokens: 200, stream: false },
  }, options)
  if (status < 200 || status >= 300) throw failure(status, body, connection.apiKey, modelMissing(model))
  const choices = object(body).choices
  if (!Array.isArray(choices)) throw new ProviderError('not_openai_compatible', 'Phản hồi không có "choices" theo chuẩn OpenAI.')
  const content = object(object(choices[0]).message).content
  const reply = typeof content === 'string' ? content.trim().slice(0, 200) : ''
  return { reply, latencyMs: Date.now() - started, usage: readUsage(object(body).usage) }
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

const rejectsJsonMode = (body: unknown) => /response_format|json_object|json mode/i.test(JSON.stringify(object(body).error ?? body ?? ''))

/**
 * POST /chat/completions, yêu cầu trả JSON. Nhà cung cấp không hỗ trợ response_format thì gửi lại một lần không có trường này
 * (prompt đã yêu cầu JSON). Không dùng stream: đơn giản hơn và đọc usage chắc chắn hơn.
 */
export async function chatJson(connection: Connection, model: string, request: ChatRequest, options: ClientOptions): Promise<ChatResult> {
  const started = Date.now()
  const base = {
    model, max_tokens: request.maxTokens, stream: false,
    messages: [{ role: 'system', content: request.system }, { role: 'user', content: request.prompt }],
  }
  const init = { method: 'POST' as const, timeoutMs: request.timeoutMs ?? 600_000, maxBytes: 4 * 1024 * 1024 }
  let { status, body } = await call(connection, '/chat/completions', { ...init, body: { ...base, response_format: { type: 'json_object' } } }, options)
  if (status === 400 && rejectsJsonMode(body)) {
    await options.beforeCompatibilityRetry?.()
    ;({ status, body } = await call(connection, '/chat/completions', { ...init, body: base }, options))
  }
  if (status < 200 || status >= 300) throw failure(status, body, connection.apiKey, modelMissing(model))
  const choices = object(body).choices
  if (!Array.isArray(choices) || !choices.length) throw new ProviderError('not_openai_compatible', 'Phản hồi không có "choices" theo chuẩn OpenAI.')
  const choice = object(choices[0])
  const content = object(choice.message).content
  const text = typeof content === 'string' ? content
    : Array.isArray(content) ? content.map(part => typeof object(part).text === 'string' ? object(part).text as string : '').join('') : ''
  const id = object(body).id
  return {
    text, finishReason: typeof choice.finish_reason === 'string' ? choice.finish_reason : null,
    usage: readUsage(object(body).usage), responseId: typeof id === 'string' ? id.slice(0, 255) : null, latencyMs: Date.now() - started,
  }
}
