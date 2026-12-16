import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import {
  addModels, addPrice, cancelKeywordAnalysis, confirmPassword, connectProvider, createAdmin, createJob, createKeywordAnalysis,
  createSite, deleteSite, getKeywordAnalysis, keywordDefaults, keywordFees, keywordUsage, login, readKeywordSettings,
  readSession, recoverKeywordAnalyses, runKeywordOnce, saveKeywordSettings, type KeywordInput, type PasswordConfirmed,
} from '../src/index.ts'
import { parseKeywords } from '../src/keywords/source.ts'
import { parseTopics } from '../src/keywords/topics.ts'
import { startFakeOpenAi, type FakeOpenAi } from './fake-openai.ts'

const admin = { mode: 'company', role: 'admin', customerId: null } as const
const encryptionKey = Buffer.alloc(32, 42)
const policy = { allowPrivate: true }
const words = [{ string: 'Bàn gỗ', volume: 100, trend: -8, cmp: 0.5 }, { string: 'bàn gỗ sồi' }]
const reply = { topics: [{ main: 1, related: [2], title: 'Cách chọn bàn gỗ', intent: 'Tìm hiểu', angle: 'Độ bền', reason: 'Phù hợp sản phẩm' }] }

it('phân biệt giá trị 0 và thiếu dữ liệu, quy đổi xu hướng Pro và giới hạn số liệu Guest', () => {
  const pro = parseKeywords({ results: { 'bàn gỗ': { volume: 0, trend: 0.15, top_of_page_bid_low: 0.2 } } }, true)
  expect(pro.rows[0]).toMatchObject({ keyword: 'bàn gỗ', volume: 0, trend: 15, low: 0.2, high: null })
  const guest = parseKeywords({ data: Array(6).fill(words[0]) }, false)
  expect(guest.rows[0]?.trend).toBe(-8)
  expect(guest.rows[5]?.volume).toBeNull()
  expect(() => parseKeywords({ error: 'upstream' }, true)).toThrow()
})

it('chỉ nhận từ khóa nằm trong danh sách nguồn', () => {
  expect(() => parseTopics(JSON.stringify(reply), ['x'])).toThrow()
  expect(() => parseTopics(JSON.stringify({ topics: [...reply.topics, ...reply.topics] }), ['x', 'y'])).toThrow()
})

describeDb('phân tích từ khóa', () => {
  let db: Database
  let fake: FakeOpenAi
  let siteId: string
  let model: string
  let adminProof: PasswordConfirmed
  const ctx = () => ({ db, encryptionKey, policy })
  const customerId = randomUUID()
  const input = (over: Partial<KeywordInput> = {}): KeywordInput => ({
    siteId, requestId: randomUUID(), seed: 'Bàn gỗ', country: 'VN', locale: 'vi', kinds: ['suggestions'], audience: '', business: '', ...over,
  })
  const enqueue = (over: Partial<KeywordInput> = {}) => createKeywordAnalysis(db, admin, input(over))
  const get = (id: string) => getKeywordAnalysis(db, admin, id)
  const run = (sourceFetcher: typeof fetch = guest) => runKeywordOnce({ ...ctx(), sourceFetcher })
  const guest: typeof fetch = async (_, init) => {
    const request = JSON.parse(String(init?.body))
    if (request.method === 'initialize') return Response.json({ result: { protocolVersion: '2025-03-26' } })
    if (request.method === 'notifications/initialized') return new Response(null, { status: 202 })
    if (request.params.arguments.type === 'questions') return new Response(null, { status: 503 })
    const rpc = { result: { content: [{ type: 'text', text: JSON.stringify({ data: [...words, { string: ' bàn   GỖ ' }] }) }] } }
    return new Response('event: message\r\ndata: ' + JSON.stringify(rpc) + '\r\n\r\n', { headers: { 'content-type': 'text/event-stream' } })
  }
  beforeAll(async () => { fake = await startFakeOpenAi() })
  afterAll(async () => { await db?.destroy(); await fake.close() })
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await db.insertInto('customers').values({ id: customerId, name: 'Nội thất', key_mode: 'service', quota_mode: 'unlimited' }).execute()
    siteId = await createSite({ ...ctx(), sitePolicy: policy }, admin, { customerId, name: 'Blog', domain: 'blog.example' })
    const { code } = await connectProvider(ctx(), { name: 'Test', apiKey: fake.apiKey, baseUrl: fake.baseUrl })
    model = (await addModels(ctx(), code, 'text', ['gpt-4o-mini']))[0]!
    fake.chat = () => ({ content: JSON.stringify(reply), usage: { prompt_tokens: 100, completion_tokens: 200 } })
  })

  async function configure() {
    const password = 'admin-password-testing'
    await createAdmin(db, { username: 'admin', email: 'admin@example.test', password })
    const result = await login({ db, mode: 'company', encryptionKey }, { username: 'admin', password, remember: false, ip: '127.0.0.1' })
    if (result.kind !== 'session') throw new Error()
    adminProof = await confirmPassword(db, (await readSession(db, 'company', result.session.token))!, password)
  }
  const price = (totalPrice: number) => addPrice(db, 'company', { modelCode: model, currency: 'VND', totalPrice, usdToVnd: 25000,
    mode: 'total', effectiveAt: new Date(Date.now() - 60_000) })

  it('chặn khách, chế độ single, dữ liệu sai và website không tồn tại', async () => {
    await expect(createKeywordAnalysis(db, { ...admin, role: 'customer' }, input())).rejects.toMatchObject({ code: 'not_allowed' })
    await expect(createKeywordAnalysis(db, { ...admin, mode: 'single' }, input())).rejects.toMatchObject({ code: 'not_allowed' })
    for (const data of [{ seed: ' ' }, { seed: 'a'.repeat(81) }, { kinds: [] }, { business: 'x'.repeat(1501) }]) {
      await expect(enqueue(data)).rejects.toMatchObject({ code: 'invalid_input' })
    }
    await expect(enqueue({ siteId: randomUUID() })).rejects.toMatchObject({ code: 'not_found' })
  })

  it('gửi trùng, nhận việc đồng thời, dùng lại kết quả không giữ thêm lượt', async () => {
    const request = input()
    const [a, b] = await Promise.all([enqueue(request), enqueue()])
    expect(a.id).toBe(b.id)
    expect(await enqueue(request)).toMatchObject({ id: a.id, reused: true })
    expect((await Promise.all([run(), run()])).sort()).toEqual([false, true])
    const result = await get(a.id)
    expect(result?.status).toBe('ready')
    expect(result?.result?.candidates).toHaveLength(2)
    const alias = input({ seed: 'bàn   gỗ' })
    expect(await enqueue(alias)).toMatchObject({ id: a.id, reused: true })
    await expect(enqueue({ ...alias, seed: 'Ghế' })).rejects.toMatchObject({ code: 'conflict' })
    // Sau hạn dùng lại, cùng mã vẫn trả kết quả đầu tiên.
    await db.updateTable('keyword_analyses').set({ completed_at: new Date(0) }).where('id', '=', a.id).execute()
    expect(await enqueue(alias)).toEqual({ id: a.id, reused: true })
    expect(await keywordUsage(db, new Date())).toEqual({ today: 1, month: 1 })
  })

  it('giới hạn theo khách, hủy khi đang chờ và không cho xóa website khi đang phân tích', async () => {
    await configure()
    await saveKeywordSettings(db, 'company', encryptionKey, adminProof, { revision: 0, values: { ...keywordDefaults, dailyLimit: 1 } })
    const { id } = await enqueue()
    await expect(enqueue({ seed: 'Ghế' })).rejects.toMatchObject({ code: 'quota_exhausted' })
    await expect(deleteSite(db, admin, siteId)).rejects.toMatchObject({ code: 'in_use' })
    await cancelKeywordAnalysis(db, admin, id)
    expect(await get(id)).toMatchObject({ status: 'canceled' })
    expect((await enqueue()).id).not.toBe(id)
  })

  it('nguồn Pro mã hóa key, giữ key khi sửa, kiểm tra phiên bản, tắt tính năng', async () => {
    await configure()
    const values = { ...keywordDefaults, source: 'subscription' as const }
    const save = (revision: number, apiKey?: string) => saveKeywordSettings(db, 'company', encryptionKey, adminProof, { revision, values, apiKey })
    await expect(save(0)).rejects.toThrow(/API key/)
    await save(0, 'secret-test-key')
    await expect(save(0)).rejects.toMatchObject({ code: 'conflict' })
    await save(1)
    expect(JSON.stringify(await readKeywordSettings(db))).not.toContain('secret-test-key')
    expect(JSON.stringify(await db.selectFrom('settings').selectAll().execute())).not.toContain('secret-test-key')
    const { id } = await enqueue()
    await run(async (_, init) => {
      const data = JSON.parse(String(init?.body))
      expect(data).toMatchObject({ apikey: 'secret-test-key', metrics_location: [2704], metrics_language: ['vi'] })
      return Response.json({ results: { bàn: { volume: 30 } } })
    })
    expect(await get(id)).toMatchObject({ source_cost: 'subscription', status: 'ready' })
    await saveKeywordSettings(db, 'company', encryptionKey, adminProof, { revision: 2, values: { ...values, enabled: false }, clearKey: true })
    await expect(enqueue()).rejects.toMatchObject({ code: 'not_available' })
  })

  it('nguồn lỗi một phần vẫn giữ gợi ý, lỗi hoàn toàn trả lại lượt', async () => {
    const { id } = await enqueue({ kinds: ['questions', 'suggestions'] })
    await run()
    expect(await get(id)).toMatchObject({ status: 'partial' })
    const other = await enqueue({ kinds: ['questions'] })
    await run()
    expect(await get(other.id)).toMatchObject({ status: 'failed' })
    expect(await keywordUsage(db, new Date())).toEqual({ today: 1, month: 1 })
  })

  it('nguồn hết hạn mức dừng các dạng gợi ý còn lại và trả lượt cho khách', async () => {
    const { id } = await enqueue({ kinds: ['suggestions', 'questions', 'prepositions'] })
    let requests = 0
    await run(async (url, init) => {
      if (JSON.parse(String(init?.body)).method !== 'tools/call') return guest(url, init)
      requests++
      return new Response(null, { status: 429 })
    })
    expect(requests).toBe(1)
    expect(await get(id)).toMatchObject({ status: 'failed', error_message: expect.stringMatching(/giới hạn/) })
    expect(await keywordUsage(db, new Date())).toEqual({ today: 0, month: 0 })
  })

  it('không gọi nguồn lần nữa sau khi chờ nhà cung cấp AI rảnh', async () => {
    await price(100000)
    const provider = await db.selectFrom('ai_providers').select('code').executeTakeFirstOrThrow()
    await db.updateTable('ai_providers').set({ max_concurrency: 1 }).where('code', '=', provider.code).execute()
    const job = await createJob(db, admin, {
      siteId, keyword: 'Viết trước', length: 1000, autoDeliver: false, key: { source: 'service', model },
    })
    await db.updateTable('jobs').set({ status: 'writing', lease_token: randomUUID(), lease_expires_at: new Date(Date.now() + 90000) })
      .where('id', '=', job.jobId).execute()
    const { id } = await enqueue({ model })
    await run()
    expect(await get(id)).toMatchObject({ status: 'queued', stage: 'ai', ai_called: 0 })
    await db.updateTable('jobs').set({ status: 'queued', lease_token: null, lease_expires_at: null }).where('id', '=', job.jobId).execute()
    await db.updateTable('keyword_analyses').set({ available_at: new Date(0) }).where('id', '=', id).execute()
    await run(async () => { throw new Error('Không được gọi lại nguồn') })
    expect(await get(id)).toMatchObject({ status: 'ready', ai_called: 1, fees: { total: 30, pending: 0 } })
    expect(await keywordUsage(db, new Date())).toEqual({ today: 1, month: 1 })
  })

  it('phân nhóm bằng AI, ghi phí và mang đúng dữ liệu qua bài mới', async () => {
    await price(100000)
    const { id } = await enqueue({ model })
    await run()
    expect(await get(id)).toMatchObject({
      status: 'ready', topics: [{ keyword: 'Bàn gỗ', related: ['bàn gỗ sồi'], angle: 'Độ bền' }], fees: { total: 30, pending: 0 },
    })
    expect(await keywordFees(db, { month: new Date() })).toEqual({ total: 30, pending: 0 })
    const article = (keyword: string) => createJob(db, admin, {
      siteId, keyword, length: 1000, autoDeliver: false, key: { source: 'service', model },
    }, new Date(), { keywordAnalysisId: id })
    await expect(article('Không có trong danh sách')).rejects.toMatchObject({ code: 'conflict' })
    const job = await article('Bàn gỗ')
    expect((await db.selectFrom('job_inputs').select('keyword_brief').where('job_id', '=', job.jobId).executeTakeFirst())?.keyword_brief)
      .toMatchObject({ analysisId: id, title: 'Cách chọn bàn gỗ', angle: 'Độ bền' })
  })

  it('không gọi AI thiếu giá hoặc vượt trần, vẫn giữ kết quả', async () => {
    const a = await enqueue({ model })
    await run()
    expect(await get(a.id)).toMatchObject({ status: 'partial', ai_called: 0 })
    await price(10000000)
    const b = await enqueue({ model, seed: 'Ghế' })
    await run()
    expect(await get(b.id)).toMatchObject({ status: 'partial', ai_called: 0, ai_note: expect.stringMatching(/vượt trần/) })
    expect(await db.selectFrom('ai_calls').selectAll().execute()).toEqual([])
  })

  it('lỗi định dạng AI không làm mất gợi ý hoặc bỏ qua phí thực tế', async () => {
    await price(100000)
    fake.chat = () => ({ content: '{}', usage: { prompt_tokens: 100, completion_tokens: 50 } })
    const { id } = await enqueue({ model })
    await run()
    const row = await get(id)
    expect(row).toMatchObject({ status: 'partial', topics: [], fees: { total: 15, pending: 0 } })
    expect(row?.result?.candidates).toHaveLength(2)
  })

  it('không tái sử dụng lượt đã hết hạn và không ghi đè mã yêu cầu', async () => {
    const request = input()
    const { id } = await enqueue(request)
    await run()
    await expect(enqueue({ ...request, seed: 'Ghế' })).rejects.toMatchObject({ code: 'conflict' })
    const tomorrow = new Date(Date.now() + 86_401_000)
    expect((await createKeywordAnalysis(db, admin, input(), tomorrow)).id).not.toBe(id)
  })

  it('hủy khi nguồn đang phản hồi và phục hồi lượt bị gián đoạn', async () => {
    const { id } = await enqueue()
    await run(async (url, init) => {
      if (JSON.parse(String(init?.body)).method === 'tools/call') await cancelKeywordAnalysis(db, admin, id)
      return guest(url, init)
    })
    expect(await get(id)).toMatchObject({ status: 'canceled', result: null })
    const b = await enqueue()
    await db.updateTable('keyword_analyses').set({ status: 'running', lease_expires_at: new Date(0) }).where('id', '=', b.id).execute()
    expect(await recoverKeywordAnalyses(db)).toBe(1)
    expect(await get(b.id)).toMatchObject({ status: 'failed' })
    expect(await keywordUsage(db, new Date())).toEqual({ today: 0, month: 0 })
  })
})
