import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it, test } from 'vitest'
import { parseDuckDuckGo, researchTopic, researchWith } from '../src/writing/research.ts'
import { researchOrder } from '../src/settings/runtime.ts'
import { resultsPage } from './research-fixture.ts'

test('đọc trang kết quả: lấy địa chỉ thật, bỏ quảng cáo, trùng, link lạ và kết quả thiếu trích đoạn', () => {
  expect(parseDuckDuckGo(resultsPage, 5)).toEqual([
    { title: 'Đàn guitar – Wikipedia', url: 'https://vi.wikipedia.org/wiki/%C4%90%C3%A0n_guitar', snippet: 'Đàn guitar là nhạc cụ có đây, thường có 6 dây.' },
    { title: 'Cách chọn đàn cho người mới', url: 'https://nhaccu.example.vn/chon-dan', snippet: 'Chọn kích thước đàn theo chiều cao người chơi.' },
  ])
  expect(parseDuckDuckGo(resultsPage, 1)).toHaveLength(1)
  expect(parseDuckDuckGo('<html>không có kết quả</html>', 5)).toEqual([])
})

let server: Server
let endpoint: string
let status = 200
let tavilyStatus = 200
let braveStatus = 200
const queries: URLSearchParams[] = []
const calls: { path: string, auth?: string | string[] | undefined, body?: Record<string, unknown>, query?: URLSearchParams }[] = []
beforeAll(async () => {
  server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://x')
    let body = ''
    request.on('data', chunk => { body += chunk })
    request.on('end', () => {
      if (url.pathname === '/tavily') {
        calls.push({ path: 'tavily', auth: request.headers.authorization, body: JSON.parse(body || '{}') })
        if (tavilyStatus !== 200) { response.writeHead(tavilyStatus); response.end('{}'); return }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ results: [
          { title: 'Lệ phí thi bằng B', url: 'https://luat.example.vn/le-phi', content: 'Lệ phí sát hạch lý thuyết và thực hành.' },
          { title: 'Trùng', url: 'https://luat.example.vn/le-phi', content: 'Bị bỏ vì trùng địa chỉ.' },
          { title: 'Link lạ', url: 'javascript:alert(1)', content: 'Bị bỏ.' },
          { title: '', url: 'https://khong-tieu-de.example', content: 'Bị bỏ vì thiếu tiêu đề.' },
        ] }))
        return
      }
      if (url.pathname === '/brave') {
        calls.push({ path: 'brave', auth: request.headers['x-subscription-token'], query: url.searchParams })
        if (braveStatus !== 200) { response.writeHead(braveStatus); response.end('{}'); return }
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end(JSON.stringify({ web: { results: [
          { title: 'Học lái xe &amp; thi sa hình', url: 'https://hoclaixe.example/sa-hinh', description: 'Mẹo <strong>thi sa hình</strong> đỗ ngay.' },
        ] } }))
        return
      }
      queries.push(url.searchParams)
      response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
      response.end(status === 200 ? resultsPage : 'blocked')
    })
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}/html/`
})
afterAll(async () => { await new Promise(done => server.close(done)) })

it('tìm theo từ khóa và vùng của ngôn ngữ bài; lỗi thì báo không tìm được, không ném lỗi', async () => {
  const options = { locale: 'vi', timeoutMs: 3000, maxResults: 5, endpoint, policy: { allowPrivate: true } }
  const now = new Date('2026-12-15T00:00:00Z')
  const found = await researchTopic('  đàn   guitar ', options, now)
  expect(found).toMatchObject({ status: 'found', query: 'đàn guitar', checkedAt: '2026-12-15T00:00:00.000Z' })
  expect(found.sources).toHaveLength(2)
  expect(queries[0]?.get('q')).toBe('đàn guitar')
  expect(queries[0]?.get('kl')).toBe('vn-vi')

  status = 403
  expect(await researchTopic('đàn guitar', options)).toMatchObject({ status: 'unavailable', reason: 'http_error' })
  // Trang xác minh người thật (HTTP 202): ghi lý do bị chặn, không thử vượt qua.
  status = 202
  expect(await researchTopic('đàn guitar', options)).toMatchObject({ status: 'unavailable', reason: 'blocked', sources: [] })
  status = 200
  // Mặc định chỉ gọi địa chỉ https công khai.
  const { policy: _policy, ...publicOnly } = options
  expect(await researchTopic('đàn guitar', publicOnly)).toMatchObject({ status: 'unavailable', reason: 'network' })
  expect((await researchTopic('   ', options)).status).toBe('empty')
})

it('Tavily và Brave Search: gửi đúng key, đọc kết quả JSON, bỏ mục trùng hoặc không hợp lệ', async () => {
  const base = endpoint.replace('/html/', '')
  const options = { locale: 'vi', timeoutMs: 3000, maxResults: 5, policy: { allowPrivate: true } }
  const tavily = await researchTopic('lệ phí thi bằng B', { ...options, provider: 'tavily', apiKey: 'tvly-test-key', endpoint: base + '/tavily' })
  expect(tavily).toMatchObject({ status: 'found', provider: 'tavily', sources: [
    { title: 'Lệ phí thi bằng B', url: 'https://luat.example.vn/le-phi', snippet: 'Lệ phí sát hạch lý thuyết và thực hành.' },
  ] })
  expect(calls.at(-1)).toMatchObject({ path: 'tavily', auth: 'Bearer tvly-test-key', body: { query: 'lệ phí thi bằng B', max_results: 5 } })

  const brave = await researchTopic('thi sa hình', { ...options, provider: 'brave', apiKey: 'brave-test-key', endpoint: base + '/brave' })
  expect(brave).toMatchObject({ status: 'found', provider: 'brave', sources: [
    { title: 'Học lái xe & thi sa hình', url: 'https://hoclaixe.example/sa-hinh', snippet: 'Mẹo thi sa hình đỗ ngay.' },
  ] })
  expect(calls.at(-1)?.auth).toBe('brave-test-key')
  expect(calls.at(-1)?.query?.get('q')).toBe('thi sa hình')

  // Thiếu key thì không gọi; key sai hoặc hết lượt thì ghi lý do.
  const before = calls.length
  expect(await researchTopic('x', { ...options, provider: 'tavily', endpoint: base + '/tavily' })).toMatchObject({ status: 'unavailable', reason: 'auth' })
  expect(calls).toHaveLength(before)
  tavilyStatus = 401
  expect(await researchTopic('x', { ...options, provider: 'tavily', apiKey: 'tvly-sai', endpoint: base + '/tavily' })).toMatchObject({ reason: 'auth' })
  tavilyStatus = 432
  expect(await researchTopic('x', { ...options, provider: 'tavily', apiKey: 'tvly-het', endpoint: base + '/tavily' })).toMatchObject({ reason: 'quota' })

  // Công cụ chính hết lượt: tự chuyển sang công cụ dự phòng.
  const fallback = await researchWith('thi sa hình', [
    { provider: 'tavily', apiKey: 'tvly-het', endpoint: base + '/tavily' },
    { provider: 'brave', apiKey: 'brave-test-key', endpoint: base + '/brave' },
  ], options)
  expect(fallback).toMatchObject({ status: 'found', provider: 'brave' })
  braveStatus = 500
  expect(await researchWith('thi sa hình', [
    { provider: 'tavily', apiKey: 'tvly-het', endpoint: base + '/tavily' },
    { provider: 'brave', apiKey: 'brave-test-key', endpoint: base + '/brave' },
  ], options)).toMatchObject({ status: 'unavailable', provider: 'tavily', reason: 'quota' })
  tavilyStatus = 200
  braveStatus = 200
})

test('thứ tự công cụ: công cụ chính có key trước, công cụ có key còn lại dự phòng, không có key thì DuckDuckGo', () => {
  expect(researchOrder('tavily', { tavily: 't', brave: 'b' })).toEqual([{ provider: 'tavily', apiKey: 't' }, { provider: 'brave', apiKey: 'b' }])
  expect(researchOrder('brave', { tavily: 't', brave: 'b' })).toEqual([{ provider: 'brave', apiKey: 'b' }, { provider: 'tavily', apiKey: 't' }])
  expect(researchOrder('tavily', { brave: 'b' })).toEqual([{ provider: 'brave', apiKey: 'b' }])
  expect(researchOrder('tavily', {})).toEqual([{ provider: 'duckduckgo' }])
  expect(researchOrder('duckduckgo', { tavily: 't' })).toEqual([{ provider: 'duckduckgo' }])
})
