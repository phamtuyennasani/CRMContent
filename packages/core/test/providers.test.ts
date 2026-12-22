import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { sql, type Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import {
  addModels, availableModels, connectProvider, deleteModel, deleteProvider, getProvider, listProviders,
  refreshModels, setDefaultModel, testModel, updateModel, updateProvider, type AiContext,
} from '../src/ai/providers.ts'
import { startFakeOpenAi, type FakeOpenAi } from './fake-openai.ts'

const encryptionKey = Buffer.alloc(32, 5)

describeDb('nhà cung cấp API và model', () => {
  let db: Database
  let fake: FakeOpenAi
  let ctx: AiContext
  beforeAll(async () => { fake = await startFakeOpenAi() })
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    fake.apiKey = 'sk-test-key-123'
    fake.models = ['gpt-4o-mini', 'gpt-image-1', 'openai/gpt-4o']
    ctx = { db, encryptionKey, policy: { allowPrivate: true } }
  })
  afterAll(async () => { await db?.destroy(); await fake.close() })

  const connect = (name = 'OpenRouter', purpose: 'text' | 'image' = 'text') =>
    connectProvider(ctx, { purpose, name, baseUrl: `${fake.baseUrl}/`, apiKey: fake.apiKey })

  it('kết nối: gọi /models rồi mới lưu, key được mã hóa', async () => {
    const { code, models } = await connect()
    expect(models).toContain('gpt-4o-mini')
    const row = await db.selectFrom('ai_providers').selectAll().where('code', '=', code).executeTakeFirstOrThrow()
    expect(row.base_url).toBe(fake.baseUrl)
    expect(row.api_key_encrypted).not.toContain(fake.apiKey)
    await expect(connect()).rejects.toMatchObject({ code: 'conflict' })
    await expect(connectProvider(ctx, { name: 'Sai key', baseUrl: fake.baseUrl, apiKey: 'sk-sai' })).rejects.toMatchObject({ code: 'unauthorized' })
    expect(await db.selectFrom('ai_providers').select('code').execute()).toHaveLength(1)
  })

  it('mặc định chặn http và mạng nội bộ', async () => {
    const strict = { ...ctx, policy: { allowPrivate: false } }
    await expect(connectProvider(strict, { name: 'Nội bộ', baseUrl: fake.baseUrl, apiKey: fake.apiKey })).rejects.toMatchObject({ code: 'invalid_url' })
    await expect(connectProvider(strict, { name: 'Nội bộ', baseUrl: 'https://127.0.0.1/v1', apiKey: fake.apiKey })).rejects.toMatchObject({ code: 'private_address' })
  })

  it('chọn model: chỉ nhận model có trong /models, mã dễ đọc và không trùng', async () => {
    const first = await connect('Nhà A')
    const second = await connect('Nhà B')
    await expect(addModels(ctx, first.code, 'text', ['gpt-5-tu-go'])).rejects.toMatchObject({ code: 'invalid_input' })
    expect(await addModels(ctx, first.code, 'text', ['gpt-4o-mini', 'openai/gpt-4o'])).toEqual(['gpt-4o-mini', 'openai-gpt-4o'])
    expect(await addModels(ctx, first.code, 'text', ['gpt-4o-mini'])).toEqual([])
    expect(await addModels(ctx, second.code, 'text', ['gpt-4o-mini'])).toEqual(['gpt-4o-mini-2'])
    const studio = await connect('Nhà A', 'image')
    await expect(addModels(ctx, first.code, 'image', ['gpt-image-1'])).rejects.toThrow(/không khớp/)
    await expect(addModels(ctx, studio.code, 'text', ['gpt-4o-mini'])).rejects.toThrow(/không khớp/)
    await expect(addModels(ctx, studio.code, 'image', ['gpt-image-1'], { imageSize: 'to' })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(await addModels(ctx, studio.code, 'image', ['gpt-image-1'], { imageSize: '1536x1024' })).toEqual(['gpt-image-1'])

    const text = await availableModels(db, 'text')
    expect(text.filter(model => model.isDefault).map(model => model.code)).toEqual(['gpt-4o-mini'])
    const image = await availableModels(db, 'image')
    expect(image).toMatchObject([{ code: 'gpt-image-1', isDefault: true, imageSize: '1536x1024' }])
    const providers = await listProviders(db)
    expect(providers.find(provider => provider.code === first.code)).toMatchObject({ purpose: 'text', enabledModels: { text: 2, image: 0 } })
    expect(providers.find(provider => provider.code === studio.code)).toMatchObject({ purpose: 'image', enabledModels: { text: 0, image: 1 } })
  })

  it('tạo ảnh chỉ có khi có model ảnh đang bật', async () => {
    const { code } = await connect('Studio', 'image')
    expect(await availableModels(db, 'image')).toHaveLength(0)
    await addModels(ctx, code, 'image', ['gpt-image-1'])
    expect(await availableModels(db, 'image')).toHaveLength(1)
    await updateModel(db, 'gpt-image-1', { enabled: false })
    expect(await availableModels(db, 'image')).toHaveLength(0)
    await updateModel(db, 'gpt-image-1', { enabled: true })
    await updateProvider(ctx, code, { enabled: false })
    expect(await availableModels(db, 'image')).toHaveLength(0)
  })

  it('đổi riêng địa chỉ và key tạo ảnh, không gửi key cũ sang địa chỉ mới', async () => {
    const writing = await connect('A')
    const studio = await connect('A', 'image')
    await addModels(ctx, writing.code, 'text', ['gpt-4o-mini'])
    await addModels(ctx, studio.code, 'image', ['gpt-image-1'])
    const text = () => db.selectFrom('ai_providers').selectAll().where('code', '=', writing.code).executeTakeFirstOrThrow()
    const before = await text()
    const images = await startFakeOpenAi({ apiKey: 'sk-image-only', models: ['gpt-image-1'] })
    try {
      const update = { name: 'B', baseUrl: images.baseUrl }
      await expect(updateProvider(ctx, studio.code, update)).rejects.toThrow(/API key/)
      expect(images.requests).toHaveLength(0)
      await expect(updateProvider(ctx, studio.code, { ...update, apiKey: 'sk-invalid' })).rejects.toMatchObject({ code: 'unauthorized' })
      expect(await getProvider(db, studio.code)).toMatchObject({ name: 'A', baseUrl: fake.baseUrl })
      await updateProvider(ctx, studio.code, { ...update, apiKey: images.apiKey })
      expect(await refreshModels(ctx, studio.code)).toEqual([{ id: 'gpt-image-1', saved: { image: 'gpt-image-1' } }])
      expect(images.requests.at(-1)?.authorization).toBe('Bearer ' + images.apiKey)
      await updateProvider(ctx, studio.code, { enabled: false })
      await deleteProvider(db, studio.code)
      expect(await text()).toEqual(before)
      expect(await availableModels(db, 'text')).toMatchObject([{ providerCode: writing.code, isDefault: true }])
      expect(await availableModels(db, 'image')).toEqual([])
    } finally { await images.close() }
  })

  it('model không còn trong danh sách thì gắn nhãn, không tự xóa', async () => {
    const { code } = await connect()
    await addModels(ctx, code, 'text', ['gpt-4o-mini', 'openai/gpt-4o'])
    fake.models = ['gpt-4o-mini', 'model-moi']
    const listed = await refreshModels(ctx, code)
    expect(listed).toEqual([{ id: 'gpt-4o-mini', saved: { text: 'gpt-4o-mini' } }, { id: 'model-moi', saved: {} }])
    const provider = await getProvider(db, code)
    expect(provider.models.find(model => model.code === 'openai-gpt-4o')).toMatchObject({ missing: true, enabled: true })
    fake.models = ['gpt-4o-mini', 'openai/gpt-4o']
    await refreshModels(ctx, code)
    expect((await getProvider(db, code)).models.every(model => !model.missing)).toBe(true)
  })

  it('model mặc định: tắt hay xóa thì chuyển sang model khác', async () => {
    const { code } = await connect()
    await addModels(ctx, code, 'text', ['gpt-4o-mini', 'openai/gpt-4o'])
    await setDefaultModel(db, 'openai-gpt-4o')
    const defaults = async () => (await availableModels(db, 'text')).filter(model => model.isDefault).map(model => model.code)
    expect(await defaults()).toEqual(['openai-gpt-4o'])
    await updateModel(db, 'openai-gpt-4o', { enabled: false })
    expect(await defaults()).toEqual(['gpt-4o-mini'])
    await expect(setDefaultModel(db, 'openai-gpt-4o')).rejects.toMatchObject({ code: 'not_available' })
    await deleteModel(db, 'gpt-4o-mini')
    expect(await defaults()).toEqual([])
    await updateModel(db, 'openai-gpt-4o', { enabled: true })
    expect(await defaults()).toEqual(['openai-gpt-4o'])
  })

  it('giới hạn token dàn ý chỉnh theo từng model viết bài; để trống hoặc bằng mặc định là dùng mặc định', async () => {
    const { code } = await connect()
    await addModels(ctx, code, 'text', ['gpt-4o-mini', 'openai/gpt-4o'])
    const limits = async () => Object.fromEntries((await getProvider(db, code)).models.map(model => [model.code, model.outlineTokens]))
    expect(await limits()).toEqual({ 'gpt-4o-mini': null, 'openai-gpt-4o': null })
    await updateModel(db, 'openai-gpt-4o', { outlineTokens: 8192 })
    expect(await limits()).toEqual({ 'gpt-4o-mini': null, 'openai-gpt-4o': 8192 })
    // Sửa tên không làm mất giới hạn đã đặt.
    await updateModel(db, 'openai-gpt-4o', { name: 'GPT-4o' })
    expect((await limits())['openai-gpt-4o']).toBe(8192)
    for (const outlineTokens of [1023, 32769, 4096.5, Number.NaN]) {
      await expect(updateModel(db, 'openai-gpt-4o', { outlineTokens })).rejects.toMatchObject({ code: 'invalid_input' })
    }
    await updateModel(db, 'openai-gpt-4o', { outlineTokens: 2048 })
    expect((await limits())['openai-gpt-4o']).toBeNull()
    await updateModel(db, 'openai-gpt-4o', { outlineTokens: 4096 })
    await updateModel(db, 'openai-gpt-4o', { outlineTokens: null })
    expect((await limits())['openai-gpt-4o']).toBeNull()
    // Model tạo ảnh không có bước dàn ý.
    const studio = await connectProvider(ctx, { purpose: 'image', name: 'Ảnh', baseUrl: fake.baseUrl, apiKey: fake.apiKey })
    await addModels(ctx, studio.code, 'image', ['gpt-image-1'])
    await expect(updateModel(db, 'gpt-image-1', { outlineTokens: 4096 })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('không xóa model hay nhà cung cấp đang có bài chờ viết', async () => {
    const { code } = await connect()
    await addModels(ctx, code, 'text', ['gpt-4o-mini'])
    await db.transaction().execute(async tx => {
      await sql`SET FOREIGN_KEY_CHECKS = 0`.execute(tx)
      await tx.insertInto('jobs').values({
        id: 'job-1', customer_id: 'c', site_id: 's', group_id: 'g', client_request_id: 'r', request_hash: 'h'.repeat(64), mode: 'preview',
        keyword: 'k', tone: 't', style: 's', target_words: 800, provider_code: code, model_code: 'gpt-4o-mini', key_mode: 'own',
        status: 'queued', auto_deliver: 0, available_at: new Date(),
      }).execute()
      await sql`SET FOREIGN_KEY_CHECKS = 1`.execute(tx)
    })
    await expect(deleteModel(db, 'gpt-4o-mini')).rejects.toMatchObject({ code: 'in_use' })
    await expect(deleteProvider(db, code)).rejects.toMatchObject({ code: 'in_use' })
    await db.updateTable('jobs').set({ status: 'ready' }).execute()
    await deleteProvider(db, code)
    expect(await db.selectFrom('ai_models').select('code').execute()).toEqual([])
  })

  it('xóa nhà cung cấp thì model mặc định chuyển sang nhà khác', async () => {
    const first = await connect('Nhà A')
    const second = await connect('Nhà B')
    await addModels(ctx, first.code, 'text', ['gpt-4o-mini'])
    await addModels(ctx, second.code, 'text', ['openai/gpt-4o'])
    await deleteProvider(db, first.code)
    expect((await availableModels(db, 'text')).map(model => [model.code, model.isDefault])).toEqual([['openai-gpt-4o', true]])
  })

  it('đổi key: kiểm tra trước khi lưu, key bị thu hồi thì báo Lỗi key', async () => {
    const { code } = await connect()
    await addModels(ctx, code, 'text', ['gpt-4o-mini'])
    await expect(updateProvider(ctx, code, { apiKey: 'sk-khac' })).rejects.toMatchObject({ code: 'unauthorized' })
    fake.apiKey = 'sk-moi-456'
    await expect(testModel(ctx, 'gpt-4o-mini')).rejects.toMatchObject({ code: 'unauthorized' })
    expect((await listProviders(db))[0]?.status).toBe('key_error')
    await updateProvider(ctx, code, { apiKey: 'sk-moi-456', name: 'Tên mới', limits: { maxConcurrency: 3 } })
    expect((await listProviders(db))[0]).toMatchObject({ status: 'active', name: 'Tên mới', limits: { maxConcurrency: 3 } })
    await expect(updateProvider(ctx, code, { limits: { requestsPerMinute: 0 } })).rejects.toMatchObject({ code: 'invalid_input' })
  })

  it('kiểm tra model: viết bài trả lời thử, ảnh phải xác nhận vì tính phí', async () => {
    const { code } = await connect()
    await addModels(ctx, code, 'text', ['gpt-4o-mini'])
    const studio = await connect('Studio', 'image')
    await addModels(ctx, studio.code, 'image', ['gpt-image-1'])
    expect(await testModel(ctx, 'gpt-4o-mini')).toMatchObject({ reply: 'OK', usageReported: true })
    fake.reportUsage = false
    expect(await testModel(ctx, 'gpt-4o-mini')).toMatchObject({ usageReported: false })
    fake.reportUsage = true
    const before = fake.requests.length
    await expect(testModel(ctx, 'gpt-image-1')).rejects.toMatchObject({ code: 'confirm_required' })
    expect(fake.requests.length).toBe(before)
    const result = await testModel(ctx, 'gpt-image-1', { confirmCharge: true })
    expect(result.image).toMatchObject({ kind: 'base64', data: expect.stringMatching(/^iVBOR/) })
  })
})
