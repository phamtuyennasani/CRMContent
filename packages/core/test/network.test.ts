import { createServer, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { checkUrl, isPublicAddress, publicFetch } from '../src/ai/public-fetch.ts'
import { chatJson, checkApiKey, generateImage, listModels, normalizeBaseUrl, testChatModel } from '../src/ai/openai.ts'
import { startFakeOpenAi, type ChatBody, type FakeOpenAi } from './fake-openai.ts'

const strict = { allowPrivate: false }
const open = { allowPrivate: true }

describe('chặn mạng nội bộ', () => {
  it.each([
    'http://api.example.org/v1', 'https://localhost/v1', 'https://127.0.0.1/v1', 'https://10.0.0.5/v1', 'https://192.168.1.10/v1',
    'https://169.254.169.254/latest', 'https://[::1]/v1', 'https://[fd00::1]/v1', 'https://metadata.google.internal/v1',
    'https://printer.local/v1', 'https://intranet/v1', 'https://user:pass@api.openai.com/v1', 'ftp://api.openai.com/v1',
  ])('từ chối %s', url => {
    expect(() => checkUrl(url, strict)).toThrow()
  })

  it('nhận địa chỉ https công khai', () => {
    expect(checkUrl('https://api.openai.com/v1', strict).hostname).toBe('api.openai.com')
    expect(checkUrl('https://8.8.8.8/v1', strict).hostname).toBe('8.8.8.8')
  })

  it('kiểm tra IP thật sau khi phân giải tên miền', async () => {
    const pointsInside = async () => [{ address: '10.1.2.3', family: 4 }]
    await expect(publicFetch('https://evil.example.org/v1/models', {}, strict, pointsInside)).rejects.toMatchObject({ code: 'private_address' })
    const mixed = async () => [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]
    await expect(publicFetch('https://evil.example.org/v1/models', {}, strict, mixed)).rejects.toMatchObject({ code: 'private_address' })
    expect(isPublicAddress('::ffff:127.0.0.1')).toBe(false)
  })

  it('không theo chuyển hướng', async () => {
    const server = createServer((_, response) => { response.writeHead(302, { location: 'http://169.254.169.254/' }); response.end() })
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as AddressInfo
    await expect(publicFetch(`http://127.0.0.1:${port}/`, {}, open)).rejects.toMatchObject({ code: 'redirect' })
    server.close()
  })

  it('chuẩn hóa Base URL và key', () => {
    expect(normalizeBaseUrl(' https://api.openai.com/v1/// ', strict)).toBe('https://api.openai.com/v1')
    expect(() => normalizeBaseUrl('https://api.openai.com/v1?x=1', strict)).toThrow(/\?/)
    expect(() => normalizeBaseUrl('', strict)).toThrow(/Nhập Base URL/)
    expect(() => checkApiKey('sk abc')).toThrow()
    expect(() => checkApiKey('sk-\nabc')).toThrow()
    expect(checkApiKey(' sk-abc ')).toBe('sk-abc')
  })
})

describe('client OpenAI Compatible', () => {
  let fake: FakeOpenAi
  beforeAll(async () => { fake = await startFakeOpenAi() })
  afterAll(async () => { await fake.close() })
  const connection = () => ({ baseUrl: fake.baseUrl, apiKey: fake.apiKey })

  it('lấy danh sách model', async () => {
    expect(await listModels(connection(), { policy: open })).toEqual(['gpt-4o-mini', 'gpt-image-1', 'openai/gpt-4o'])
    expect(fake.requests.at(-1)?.authorization).toBe(`Bearer ${fake.apiKey}`)
  })

  it('báo rõ từng loại lỗi, không nhắc lại key', async () => {
    const wrong = { baseUrl: fake.baseUrl, apiKey: 'sk-wrong-secret-value' }
    const error = await listModels(wrong, { policy: open }).catch(e => e)
    expect(error).toMatchObject({ code: 'unauthorized' })
    expect(error.message).not.toContain('sk-wrong-secret-value')

    await expect(listModels({ ...connection(), baseUrl: fake.baseUrl.replace('/v1', '/v2') }, { policy: open })).rejects.toMatchObject({ code: 'models_unsupported' })
    fake.modelsOverride = { status: 200, body: '<html>dashboard</html>' }
    await expect(listModels(connection(), { policy: open })).rejects.toMatchObject({ code: 'not_openai_compatible' })
    fake.modelsOverride = { status: 200, body: '{"data":[]}', headers: { 'content-type': 'application/json' } }
    await expect(listModels(connection(), { policy: open })).rejects.toMatchObject({ code: 'no_models' })
    fake.modelsOverride = { status: 503, body: 'down' }
    await expect(listModels(connection(), { policy: open })).rejects.toMatchObject({ code: 'provider_error' })
    fake.modelsOverride = null
    await expect(listModels({ ...connection(), baseUrl: 'http://127.0.0.1:1/v1' }, { policy: open })).rejects.toMatchObject({ code: 'unreachable' })
  })

  it('gọi thử model viết bài qua stream và đọc số token', async () => {
    const result = await testChatModel(connection(), 'gpt-4o-mini', { policy: open })
    expect(result).toMatchObject({ reply: 'OK', usage: { input: 12, output: 1 } })
    expect(fake.requests.at(-1)?.body).toMatchObject({ stream: true, stream_options: { include_usage: true } })
    await expect(testChatModel(connection(), 'khong-co', { policy: open })).rejects.toMatchObject({ code: 'model_not_found' })
  })

  describe('chatJson', () => {
    const task = { system: 'Hệ thống', prompt: 'Viết bài', maxTokens: 500 }
    const bodies = (start: number) => fake.requests.slice(start).map(item => item.body as ChatBody)
    afterEach(() => { fake.chat = null; fake.streaming = true })

    it('ghép các mảnh của luồng SSE và đọc số token ở mảnh cuối', async () => {
      const start = fake.requests.length
      const content = JSON.stringify({ tiêu_đề: 'Đàn guitar cổ điển', nội_dung: 'Dây nylon cho âm thanh ấm áp, hợp người mới tập. '.repeat(40) })
      fake.chat = () => ({ content, finishReason: 'length', usage: { prompt_tokens: 300, completion_tokens: 900 } })
      const result = await chatJson(connection(), 'gpt-4o-mini', task, { policy: open })
      expect(result).toMatchObject({ text: content, finishReason: 'length', usage: { input: 300, output: 900 }, responseId: 'chatcmpl-1' })
      expect(bodies(start)).toMatchObject([{ stream: true, stream_options: { include_usage: true }, response_format: { type: 'json_object' }, max_tokens: 500 }])
    })

    it('gửi lại một lần không có stream_options khi nhà cung cấp từ chối', async () => {
      const start = fake.requests.length
      let retries = 0
      fake.chat = body => body.stream_options ? { status: 400, error: 'Unrecognized request argument supplied: stream_options' } : { content: '{"ok":true}' }
      const result = await chatJson(connection(), 'gpt-4o-mini', task, { policy: open, beforeCompatibilityRetry: async () => { retries += 1 } })
      // Không xin include_usage thì nhà cung cấp này không trả số token.
      expect(result).toMatchObject({ text: '{"ok":true}', usage: null })
      expect(retries).toBe(1)
      const [first, second, ...rest] = bodies(start)
      expect(first).toMatchObject({ stream: true, stream_options: { include_usage: true }, response_format: { type: 'json_object' } })
      expect(second).toMatchObject({ stream: true, response_format: { type: 'json_object' } })
      expect(second).not.toHaveProperty('stream_options')
      expect(rest).toEqual([])
    })

    it('bỏ cùng lúc mọi tham số bị nêu tên, vì chỉ được gửi lại một lần', async () => {
      const start = fake.requests.length
      fake.chat = body => body.stream_options || body.response_format
        ? { status: 422, error: 'Extra inputs are not permitted: body.response_format, body.stream_options' } : undefined
      expect((await chatJson(connection(), 'gpt-4o-mini', task, { policy: open })).text).toBe('OK')
      const [first, second, ...rest] = bodies(start)
      expect(first).toMatchObject({ stream: true, response_format: { type: 'json_object' } })
      expect(second).toMatchObject({ stream: true })
      expect(second).not.toHaveProperty('stream_options')
      expect(second).not.toHaveProperty('response_format')
      expect(rest).toEqual([])
    })

    it('gửi lại không stream khi nhà cung cấp không hỗ trợ stream', async () => {
      const start = fake.requests.length
      fake.chat = body => body.stream ? { status: 400, error: 'Streaming is not supported for this model' } : { content: '{"ok":true}' }
      const result = await chatJson(connection(), 'gpt-4o-mini', task, { policy: open })
      expect(result).toMatchObject({ text: '{"ok":true}', usage: { input: 12, output: 1 } })
      const [, second] = bodies(start)
      expect(second).toMatchObject({ stream: false, response_format: { type: 'json_object' } })
      expect(second).not.toHaveProperty('stream_options')
    })

    it('nhận JSON thường khi nhà cung cấp bỏ qua stream', async () => {
      const start = fake.requests.length
      fake.streaming = false
      fake.chat = () => ({ content: '{"ok":true}' })
      const result = await chatJson(connection(), 'gpt-4o-mini', task, { policy: open })
      expect(result).toMatchObject({ text: '{"ok":true}', finishReason: 'stop', usage: { input: 12, output: 1 } })
      expect(bodies(start)).toHaveLength(1)
    })

    it('không gửi lại khi lỗi không do tham số', async () => {
      const start = fake.requests.length
      fake.chat = () => ({ status: 400, error: "This model's maximum context length is 8192 tokens" })
      await expect(chatJson(connection(), 'gpt-4o-mini', task, { policy: open })).rejects.toMatchObject({ code: 'rejected' })
      expect(bodies(start)).toHaveLength(1)
    })
  })

  it('yêu cầu 1024x576, bỏ size một lần khi model từ chối kích thước mặc định', async () => {
    const start = fake.requests.length
    const base = { model: 'gpt-image-1', prompt: 'A concert', n: 1 }
    fake.image = body => body.size ? { status: 400, error: 'Unsupported image size' } : undefined
    try {
      const result = await generateImage(connection(), base.model, base.prompt, null, { policy: open })
      expect(result.image.kind).toBe('base64')
      expect(fake.requests.slice(start).map(r => r.body)).toEqual([{ ...base, size: '1024x576' }, base])
    } finally { fake.image = null }
  })

  it.each([
    ['1024x1024', 400, 'Invalid size'],
    [null, 400, 'content policy'],
    [null, 503, 'image size unavailable'],
  ] as const)('không tự đổi cấu hình hay gửi thêm khi lỗi %s %i %s', async (size, status, error) => {
    const start = fake.requests.length
    fake.image = () => ({ status, error })
    try {
      await expect(generateImage(connection(), 'gpt-image-1', 'A concert', size, { policy: open })).rejects.toMatchObject({
        code: status === 503 ? 'provider_error' : 'rejected',
      })
      expect(fake.requests.slice(start)).toMatchObject([{ body: { size: size ?? '1024x576' } }])
    } finally { fake.image = null }
  })
})

describe('luồng SSE từ máy chủ không chuẩn', () => {
  const task = { system: 'Hệ thống', prompt: 'Viết bài', maxTokens: 500 }
  const sse = { 'content-type': 'text/event-stream' }
  const delta = (content: string, finish: string | null = null) =>
    `data: ${JSON.stringify({ id: 'r1', choices: [{ index: 0, delta: { content }, finish_reason: finish }] })}\n\n`
  const servers: { close(): Promise<void> }[] = []
  afterEach(async () => { await Promise.all(servers.splice(0).map(server => server.close())) })

  async function serve(handler: (response: ServerResponse) => void | Promise<void>) {
    const server = createServer((request, response) => { request.resume(); void handler(response) })
    await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
    const { port } = server.address() as AddressInfo
    servers.push({ close: () => new Promise<void>(done => { server.closeAllConnections(); server.close(() => done()) }) })
    return { baseUrl: `http://127.0.0.1:${port}/v1`, apiKey: 'sk-raw-secret-key' }
  }

  it('ghép đúng chữ có dấu bị cắt giữa hai gói tin, bỏ qua dòng giữ kết nối', async () => {
    const connection = await serve(async response => {
      response.writeHead(200, sse)
      const bytes = Buffer.from([
        ': keep-alive', '',
        `data: ${JSON.stringify({ id: 'r1', choices: [{ index: 0, delta: { content: '{"a":"Đàn ' } }] })}`, '',
        `data: ${JSON.stringify({ id: 'r1', choices: [{ index: 0, delta: { content: 'nguyệt"}' }, finish_reason: 'stop' }] })}`, '', '',
      ].join('\r\n'))
      const cut = bytes.indexOf(Buffer.from('ệ')) + 1
      response.write(bytes.subarray(0, cut))
      await sleep(30)
      response.end(bytes.subarray(cut))
    })
    // Không có [DONE] nhưng đã có finish_reason: vẫn là câu trả lời hoàn chỉnh.
    expect(await chatJson(connection, 'm', task, { policy: open })).toMatchObject({ text: '{"a":"Đàn nguyệt"}', finishReason: 'stop', usage: null, responseId: 'r1' })
  })

  it('đọc luồng SSE không có content-type', async () => {
    const connection = await serve(response => {
      response.writeHead(200, { 'content-type': 'text/plain' })
      response.end(delta('{"ok":true}', 'stop') + 'data: [DONE]\n\n')
    })
    expect((await chatJson(connection, 'm', task, { policy: open })).text).toBe('{"ok":true}')
  })

  it('báo mất kết nối khi luồng đóng hoặc đứt trước khi trả lời xong', async () => {
    const closed = await serve(response => { response.writeHead(200, sse); response.end(delta('{"a":')) })
    await expect(chatJson(closed, 'm', task, { policy: open })).rejects.toMatchObject({ code: 'unreachable' })
    const broken = await serve(async response => {
      response.writeHead(200, sse)
      response.write(delta('{"a":'))
      await sleep(30)
      response.socket?.destroy()
    })
    await expect(chatJson(broken, 'm', task, { policy: open })).rejects.toMatchObject({ code: 'unreachable' })
  })

  it('báo lỗi nhà cung cấp gửi giữa luồng, không nhắc lại key', async () => {
    const connection = await serve(response => {
      response.writeHead(200, sse)
      response.write(delta('{'))
      response.end(`data: ${JSON.stringify({ error: { message: 'Overloaded for key sk-raw-secret-key' } })}\n\n`)
    })
    const error = await chatJson(connection, 'm', task, { policy: open }).catch(e => e)
    expect(error).toMatchObject({ code: 'provider_error' })
    expect(error.message).toContain('Overloaded')
    expect(error.message).not.toContain('sk-raw-secret-key')
  })

  it('báo hết giờ, không phải mất kết nối, khi luồng chạy quá thời gian chờ', async () => {
    const connection = await serve(response => {
      response.writeHead(200, sse)
      const timer = setInterval(() => response.write(delta('a')), 20)
      response.on('close', () => clearInterval(timer))
    })
    await expect(chatJson(connection, 'm', { ...task, timeoutMs: 300 }, { policy: open })).rejects.toMatchObject({ code: 'timeout' })
  })
})
