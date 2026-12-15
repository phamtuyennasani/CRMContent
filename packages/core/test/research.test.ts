import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it, test } from 'vitest'
import { parseDuckDuckGo, researchTopic } from '../src/writing/research.ts'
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
const queries: URLSearchParams[] = []
beforeAll(async () => {
  server = createServer((request, response) => {
    queries.push(new URL(request.url ?? '/', 'http://x').searchParams)
    response.writeHead(status, { 'content-type': 'text/html; charset=utf-8' })
    response.end(status === 200 ? resultsPage : 'blocked')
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
  expect((await researchTopic('đàn guitar', options)).status).toBe('unavailable')
  status = 200
  // Mặc định chỉ gọi địa chỉ https công khai.
  const { policy: _policy, ...publicOnly } = options
  expect((await researchTopic('đàn guitar', publicOnly)).status).toBe('unavailable')
  expect((await researchTopic('   ', options)).status).toBe('empty')
})
