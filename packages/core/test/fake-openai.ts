import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import sharp from 'sharp'

export interface ChatBody {
  model: string
  messages: { role: string, content: string }[]
  max_tokens?: number
  response_format?: unknown
}

type Reply<T> = T | undefined | Promise<T | undefined>
/** Phản hồi giả cho /chat/completions. Trả undefined để dùng phản hồi mặc định "OK". Trả Promise để giữ yêu cầu chờ. */
export type ChatHandler = (body: ChatBody) => Reply<{ status?: number, content?: string, finishReason?: string, usage?: { prompt_tokens: number, completion_tokens: number } | null, error?: string }>
export type ImageHandler = (body: { model: string, prompt: string, size?: string }) => Reply<{ status?: number, error?: string }>

/** Máy chủ giả lập API tương thích OpenAI, chạy trên 127.0.0.1 cho test. Không gọi AI thật. */
export interface FakeOpenAi {
  baseUrl: string
  apiKey: string
  models: string[]
  /** Có trả usage trong /chat/completions không. */
  reportUsage: boolean
  /** Ghi đè phản hồi của /models, ví dụ trả 404 hoặc HTML. */
  modelsOverride: { status: number, body: string, headers?: Record<string, string> } | null
  requests: { method: string, path: string, authorization: string | undefined, body: unknown }[]
  chat: ChatHandler | null
  image: ImageHandler | null
  close(): Promise<void>
}

async function readBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  for await (const chunk of request) chunks.push(chunk as Buffer)
  const text = Buffer.concat(chunks).toString('utf8')
  try { return text ? JSON.parse(text) : undefined } catch { return text }
}

export async function startFakeOpenAi(options: { apiKey?: string, models?: string[], prefix?: string } = {}): Promise<FakeOpenAi> {
  const prefix = options.prefix ?? '/v1'
  const state = {
    apiKey: options.apiKey ?? 'sk-test-key-123',
    models: options.models ?? ['gpt-4o-mini', 'gpt-image-1', 'openai/gpt-4o'],
    reportUsage: true,
    modelsOverride: null as FakeOpenAi['modelsOverride'],
    requests: [] as FakeOpenAi['requests'],
    chat: null as ChatHandler | null,
    image: null as ImageHandler | null,
  }
  const png = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#4a7' } }).png().toBuffer()
  const server: Server = createServer(async (request, response) => {
    const body = await readBody(request)
    const path = (request.url ?? '').replace(prefix, '')
    state.requests.push({ method: request.method ?? '', path, authorization: request.headers.authorization, body })
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(JSON.stringify(value))
    }
    if (!(request.url ?? '').startsWith(prefix)) return json(404, { error: { message: 'Not found' } })
    if (request.headers.authorization !== `Bearer ${state.apiKey}`) {
      return json(401, { error: { message: `Incorrect API key provided: ${request.headers.authorization?.slice(7)}` } })
    }
    const model = (body as { model?: string } | undefined)?.model
    if (request.method === 'GET' && path === '/models') {
      if (state.modelsOverride) {
        response.writeHead(state.modelsOverride.status, state.modelsOverride.headers ?? { 'content-type': 'text/html' })
        return response.end(state.modelsOverride.body)
      }
      return json(200, { object: 'list', data: state.models.map(id => ({ id, object: 'model', owned_by: 'test' })) })
    }
    if (request.method === 'POST' && path === '/chat/completions') {
      if (!model || !state.models.includes(model)) return json(404, { error: { message: `The model ${model} does not exist` } })
      const custom = await state.chat?.(body as ChatBody)
      if (custom?.status && custom.status >= 400) return json(custom.status, { error: { message: custom.error ?? 'Lỗi giả lập' } })
      const usage = custom?.usage === undefined ? { prompt_tokens: 12, completion_tokens: 1 } : custom.usage
      return json(200, {
        id: 'chatcmpl-1', model, choices: [{ index: 0, message: { role: 'assistant', content: custom?.content ?? 'OK' }, finish_reason: custom?.finishReason ?? 'stop' }],
        ...(state.reportUsage && usage ? { usage: { ...usage, total_tokens: usage.prompt_tokens + usage.completion_tokens } } : {}),
      })
    }
    if (request.method === 'POST' && path === '/images/generations') {
      if (!model || !state.models.includes(model)) return json(404, { error: { message: `The model ${model} does not exist` } })
      const custom = await state.image?.(body as { model: string, prompt: string })
      if (custom?.status && custom.status >= 400) return json(custom.status, { error: { message: custom.error ?? 'Lỗi giả lập' } })
      return json(200, { created: 1, data: [{ b64_json: png.toString('base64') }] })
    }
    return json(404, { error: { message: 'Unknown endpoint' } })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  const fake = {
    baseUrl: `http://127.0.0.1:${port}${prefix}`,
    get apiKey() { return state.apiKey }, set apiKey(value) { state.apiKey = value },
    get models() { return state.models }, set models(value) { state.models = value },
    get reportUsage() { return state.reportUsage }, set reportUsage(value) { state.reportUsage = value },
    get modelsOverride() { return state.modelsOverride }, set modelsOverride(value) { state.modelsOverride = value },
    get requests() { return state.requests },
    get chat() { return state.chat }, set chat(value) { state.chat = value },
    get image() { return state.image }, set image(value) { state.image = value },
    close: () => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()) }),
  }
  return fake
}
