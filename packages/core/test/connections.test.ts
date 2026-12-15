import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import {
  customerHasImageConnection, deleteConnection, listConnections, openConnection, previewConnection, replaceConnection,
  saveConnection, setDefaultConnection, testConnection,
} from '../src/ai/connections.ts'
import type { AiContext } from '../src/ai/providers.ts'
import { startFakeOpenAi, type FakeOpenAi } from './fake-openai.ts'

describeDb('API key riêng của khách hàng', () => {
  let db: Database
  let fake: FakeOpenAi
  let ctx: AiContext
  beforeAll(async () => { fake = await startFakeOpenAi() })
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    // Test gọi máy chủ giả lập trên 127.0.0.1; thực tế khách luôn bị chặn mạng nội bộ.
    ctx = { db, encryptionKey: Buffer.alloc(32, 5), policy: { allowPrivate: true }, customerPolicy: { allowPrivate: true } }
    await db.insertInto('customers').values([{ id: 'c1', name: 'Khách 1' }, { id: 'c2', name: 'Khách 2' }]).execute()
  })
  afterAll(async () => { await db?.destroy(); await fake.close() })

  const input = (over: Partial<Parameters<typeof saveConnection>[4]> = {}) => ({
    name: 'Key của tôi', baseUrl: fake.baseUrl, apiKey: fake.apiKey, purpose: 'text' as const, model: 'gpt-4o-mini', ...over,
  })

  it('chỉ có ở chế độ company, luôn chặn mạng nội bộ dù quản trị cho phép', async () => {
    await expect(previewConnection(ctx, 'single', 'u1', { baseUrl: fake.baseUrl, apiKey: fake.apiKey })).rejects.toMatchObject({ code: 'not_available' })
    const real = { db, encryptionKey: ctx.encryptionKey, policy: { allowPrivate: true } }
    await expect(previewConnection(real, 'company', 'u1', { baseUrl: fake.baseUrl, apiKey: fake.apiKey })).rejects.toMatchObject({ code: 'invalid_url' })
    await expect(previewConnection(real, 'company', 'u1', { baseUrl: 'https://localhost/v1', apiKey: fake.apiKey })).rejects.toMatchObject({ code: 'private_address' })
  })

  it('lưu key: chỉ nhận model trong danh sách, key đầu tiên là mặc định, key được mã hóa', async () => {
    expect(await previewConnection(ctx, 'company', 'u1', { baseUrl: fake.baseUrl, apiKey: fake.apiKey })).toContain('gpt-4o-mini')
    await expect(saveConnection(ctx, 'company', 'c1', 'u1', input({ model: 'tu-go' }))).rejects.toMatchObject({ code: 'invalid_input' })
    const first = await saveConnection(ctx, 'company', 'c1', 'u1', input())
    const second = await saveConnection(ctx, 'company', 'c1', 'u1', input({ name: 'Key 2', model: 'openai/gpt-4o' }))
    const list = await listConnections(db, 'c1')
    expect(list.map(item => [item.id, item.isDefault])).toEqual([[first, true], [second, false]])
    expect(JSON.stringify(list)).not.toContain(fake.apiKey)
    const raw = await db.selectFrom('customer_ai_connections').select('connection_encrypted').execute()
    expect(raw.every(row => !row.connection_encrypted.includes(fake.apiKey))).toBe(true)
    expect(await openConnection(db, ctx.encryptionKey, 'c1', 'text')).toMatchObject({ id: first, apiKey: fake.apiKey, model: 'gpt-4o-mini', baseUrl: fake.baseUrl })
    await setDefaultConnection(db, 'c1', second)
    expect((await openConnection(db, ctx.encryptionKey, 'c1', 'text'))?.id).toBe(second)
  })

  it('khách khác không thấy, không sửa được key', async () => {
    const id = await saveConnection(ctx, 'company', 'c1', 'u1', input())
    expect(await listConnections(db, 'c2')).toEqual([])
    expect(await openConnection(db, ctx.encryptionKey, 'c2', 'text', id)).toBeNull()
    await expect(deleteConnection(db, 'c2', id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(setDefaultConnection(db, 'c2', id)).rejects.toMatchObject({ code: 'not_found' })
    await expect(replaceConnection(ctx, 'company', 'c2', 'u2', id, input())).rejects.toMatchObject({ code: 'not_found' })
    await expect(testConnection(ctx, 'company', 'c2', 'u2', id)).rejects.toMatchObject({ code: 'not_found' })
  })

  it('thay key tạo id mới, giữ vai trò mặc định', async () => {
    const id = await saveConnection(ctx, 'company', 'c1', 'u1', input())
    const next = await replaceConnection(ctx, 'company', 'c1', 'u1', id, input({ name: 'Đã thay' }))
    expect(next).not.toBe(id)
    expect(await listConnections(db, 'c1')).toMatchObject([{ id: next, name: 'Đã thay', isDefault: true }])
    await expect(replaceConnection(ctx, 'company', 'c1', 'u1', next, input({ purpose: 'image', model: 'gpt-image-1' }))).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('xóa key mặc định thì key còn lại thành mặc định; key ảnh bật tính năng tạo ảnh', async () => {
    const a = await saveConnection(ctx, 'company', 'c1', 'u1', input())
    const b = await saveConnection(ctx, 'company', 'c1', 'u1', input({ name: 'B' }))
    await deleteConnection(db, 'c1', a)
    expect(await listConnections(db, 'c1')).toMatchObject([{ id: b, isDefault: true }])
    expect(await customerHasImageConnection(db, 'c1')).toBe(false)
    const image = await saveConnection(ctx, 'company', 'c1', 'u1', input({ purpose: 'image', model: 'gpt-image-1', imageSize: '1024x1024' }))
    expect(await customerHasImageConnection(db, 'c1')).toBe(true)
    await expect(testConnection(ctx, 'company', 'c1', 'u1', image)).rejects.toMatchObject({ code: 'confirm_required' })
    expect((await testConnection(ctx, 'company', 'c1', 'u1', image, { confirmCharge: true })).image?.kind).toBe('base64')
    expect(await testConnection(ctx, 'company', 'c1', 'u1', b)).toMatchObject({ reply: 'OK' })
  })

  it('giới hạn số lần thử kết nối', async () => {
    for (let i = 0; i < 20; i++) await previewConnection(ctx, 'company', 'u9', { baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    await expect(previewConnection(ctx, 'company', 'u9', { baseUrl: fake.baseUrl, apiKey: fake.apiKey })).rejects.toMatchObject({ code: 'too_many_attempts' })
  })
})
