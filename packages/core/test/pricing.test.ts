import { afterAll, beforeAll, beforeEach, expect, it, test } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { addPrice, currentPrice, deletePrices, listPrices, priceCost } from '../src/ai/pricing.ts'
import { addModels, connectProvider, deleteModel } from '../src/ai/providers.ts'
import { startFakeOpenAi, type FakeOpenAi } from './fake-openai.ts'

const rate = '26000'
const base = { inputPrice: null, outputPrice: null, totalPrice: null, imagePrice: null, usdToVnd: rate }

test('ví dụ trong tài liệu: 6.000 In + 4.000 Out', () => {
  const split = priceCost({ ...base, mode: 'split', currency: 'VND', inputPrice: '4000', outputPrice: '16000' }, { input: 6000, output: 4000 })
  expect(split.vnd).toBe('88')
  const total = priceCost({ ...base, mode: 'total', currency: 'VND', totalPrice: '10000' }, { input: 6000, output: 4000 })
  expect(total.vnd).toBe('100')
})

test('quy đổi USD và giá ảnh', () => {
  const usd = priceCost({ ...base, mode: 'split', currency: 'USD', inputPrice: '0.15', outputPrice: '0.6' }, { input: 1_000_000, output: 1_000_000 })
  expect(usd).toMatchObject({ usd: '0.75', vnd: '19500', currency: 'USD' })
  const image = priceCost({ ...base, mode: 'image', currency: 'USD', imagePrice: '0.04' }, { images: 3 })
  expect(image).toMatchObject({ usd: '0.12', vnd: '3120' })
  const vnd = priceCost({ ...base, mode: 'total', currency: 'VND', totalPrice: '26000' }, { input: 1, output: 0 })
  expect(vnd.usd).toBe('0.000001')
  expect(() => priceCost({ ...base, mode: 'image', currency: 'USD', imagePrice: '1' }, { input: 1, output: 1 })).toThrow()
})

describeDb('bảng giá', () => {
  let db: Database
  let fake: FakeOpenAi
  beforeAll(async () => { fake = await startFakeOpenAi() })
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    const ctx = { db, encryptionKey: Buffer.alloc(32, 5), policy: { allowPrivate: true } }
    const { code } = await connectProvider(ctx, { name: 'A', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    await addModels(ctx, code, 'text', ['gpt-4o-mini'])
    const studio = await connectProvider(ctx, { purpose: 'image', name: 'A', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    await addModels(ctx, studio.code, 'image', ['gpt-image-1'])
  })
  afterAll(async () => { await db?.destroy(); await fake.close() })

  const day = (offset: number) => new Date(Date.UTC(2026, 11, 15 + offset))

  it('không kế thừa giá đã lưu của nhà cung cấp cũ kể cả với dữ liệu từng bị trùng mã', async () => {
    const code = 'gpt-4o-mini'
    const price = { modelCode: code, effectiveAt: day(0), mode: 'total' as const, currency: 'VND' as const, totalPrice: 5, usdToVnd: rate }
    const old = await addPrice(db, 'company', price)
    await deleteModel(db, code)
    const ctx = { db, encryptionKey: Buffer.alloc(32, 5), policy: { allowPrivate: true } }
    const replacement = await connectProvider(ctx, { name: 'B', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    const [fresh] = await addModels(ctx, replacement.code, 'text', [code])
    expect(fresh).not.toBe(code)
    expect(await currentPrice(db, fresh!, day(1))).toBeNull()
    await db.updateTable('ai_models').set({ code }).where('code', '=', fresh!).execute()
    expect(await currentPrice(db, code, day(1))).toBeNull()
    const active = await addPrice(db, 'company', { ...price, totalPrice: 9 })
    expect((await currentPrice(db, code, day(1)))?.id).toBe(active)
    const history = await listPrices(db, 'company', { modelCode: code }, day(1))
    expect(history.find(item => item.id === old)).toMatchObject({ state: 'old', modelName: null, providerName: 'A' })
    expect(history.find(item => item.id === active)).toMatchObject({ state: 'current', providerName: 'B' })
  })

  it('chỉ có ở chế độ company', async () => {
    await expect(addPrice(db, 'single', { modelCode: 'gpt-4o-mini', effectiveAt: day(0), mode: 'total', currency: 'VND', totalPrice: 1, usdToVnd: rate }))
      .rejects.toMatchObject({ code: 'not_available' })
    await expect(listPrices(db, 'single')).rejects.toMatchObject({ code: 'not_available' })
  })

  it('kiểm tra cách tính giá theo loại model và tỷ giá', async () => {
    await expect(addPrice(db, 'company', { modelCode: 'gpt-image-1', effectiveAt: day(0), mode: 'total', currency: 'VND', totalPrice: 1, usdToVnd: rate }))
      .rejects.toThrow(/giá mỗi ảnh/)
    await expect(addPrice(db, 'company', { modelCode: 'gpt-4o-mini', effectiveAt: day(0), mode: 'image', currency: 'VND', imagePrice: 1, usdToVnd: rate }))
      .rejects.toThrow(/theo token/)
    await expect(addPrice(db, 'company', { modelCode: 'gpt-4o-mini', effectiveAt: day(0), mode: 'split', currency: 'VND', inputPrice: '1', usdToVnd: rate }))
      .rejects.toThrow(/giá Out/)
    await expect(addPrice(db, 'company', { modelCode: 'gpt-4o-mini', effectiveAt: day(0), mode: 'total', currency: 'VND', totalPrice: '-1', usdToVnd: rate }))
      .rejects.toMatchObject({ code: 'invalid_input' })
    await expect(addPrice(db, 'company', { modelCode: 'gpt-4o-mini', effectiveAt: day(0), mode: 'total', currency: 'VND', totalPrice: '1' }))
      .rejects.toThrow(/Chưa có tỷ giá/)
    await db.insertInto('settings').values({ section: 'runtime', settings: JSON.stringify({ usdToVnd: 25500 }) }).execute()
    const id = await addPrice(db, 'company', { modelCode: 'gpt-4o-mini', effectiveAt: day(0), mode: 'total', currency: 'VND', totalPrice: '1' })
    expect((await currentPrice(db, 'gpt-4o-mini', day(1)))).toMatchObject({ id, usdToVnd: '25500' })
  })

  it('giá theo phiên bản: đang áp dụng, sắp áp dụng, cũ', async () => {
    const add = (offset: number, totalPrice: string) =>
      addPrice(db, 'company', { modelCode: 'gpt-4o-mini', effectiveAt: day(offset), mode: 'total', currency: 'VND', totalPrice, usdToVnd: rate })
    const old = await add(-10, '8000')
    const now = await add(-1, '10000')
    const next = await add(5, '12000')
    await expect(add(-1, '9000')).rejects.toMatchObject({ code: 'conflict' })
    expect((await currentPrice(db, 'gpt-4o-mini', day(0)))?.id).toBe(now)
    expect((await currentPrice(db, 'gpt-4o-mini', day(6)))?.id).toBe(next)
    expect(await currentPrice(db, 'gpt-image-1', day(0))).toBeNull()
    const list = await listPrices(db, 'company', { modelCode: 'gpt-4o-mini' }, day(0))
    expect(list.map(item => [item.id, item.state])).toEqual([[next, 'upcoming'], [now, 'current'], [old, 'old']])
    expect(list[0]).toMatchObject({ modelName: 'gpt-4o-mini', providerName: 'A', totalPrice: '12000' })
    expect(await deletePrices(db, 'company', [old, next])).toBe(2)
  })
})
