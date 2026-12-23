import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, test } from 'vitest'
import { createConnection } from 'mysql2/promise'
import { latestMigration, schemaVersion, sql, createDatabase } from '../src/index.ts'
import { migrate, migrationsDir, pendingMigrations } from '../src/migrate.ts'
import { describeDb, emptyDatabase } from './helpers.ts'

test('latestMigration khớp với file mới nhất', async () => {
  const files = (await readdir(migrationsDir())).filter(name => name.endsWith('.sql')).sort()
  expect(files.at(-1)).toBe(`${latestMigration}.sql`)
})

// Các ca này dựng lại toàn bộ schema ngay trong test, có thể phải đợi khóa migration.
describeDb('migrate', { timeout: 90_000 }, () => {
  const temp: string[] = []
  afterAll(async () => { for (const dir of temp) await rm(dir, { recursive: true, force: true }) })

  it('tạo đủ bảng, chạy lại không làm gì', async () => {
    const url = await emptyDatabase()
    const all = (await readdir(migrationsDir())).filter(name => name.endsWith('.sql')).sort().map(name => name.slice(0, -4))
    expect(await pendingMigrations(url)).toEqual(all)
    expect((await migrate(url)).applied).toEqual(all)
    expect(await migrate(url)).toEqual({ applied: [], skipped: all })
    expect(await pendingMigrations(url)).toEqual([])
    const db = createDatabase(url)
    expect(await schemaVersion(db)).toBe(latestMigration)
    const tables = await db.selectFrom('information_schema.tables' as never).select('table_name' as never)
      .where('table_schema' as never, '=', new URL(url).pathname.slice(1) as never).execute()
    expect(tables.length).toBe(44)
    await db.destroy()
  })

  it('từ chối khi file đã chạy bị sửa', async () => {
    const url = await emptyDatabase()
    const dir = await mkdtemp(join(tmpdir(), 'crm-migrations-'))
    temp.push(dir)
    await cp(migrationsDir(), dir, { recursive: true })
    await migrate(url, dir)
    await writeFile(join(dir, '0001_schema.sql'), '-- sửa\n', { flag: 'a' })
    await expect(migrate(url, dir)).rejects.toThrow(/đã bị sửa/)
  })

  it('tách kết nối cũ dùng chung mà vẫn giữ model, key, giá và cấu hình chỉ dùng cho ảnh', async () => {
    const url = await emptyDatabase()
    const dir = await mkdtemp(join(tmpdir(), 'crm-migrations-'))
    temp.push(dir)
    for (const file of await readdir(migrationsDir())) {
      if (file.endsWith('.sql') && file < '0004_') await cp(join(migrationsDir(), file), join(dir, file))
    }
    await migrate(url, dir)
    const db = createDatabase(url)
    try {
      await db.insertInto('ai_providers').values(['both', 'photo', 'empty'].map(code => ({
        code, display_name: code, api_key_encrypted: 'sealed-' + code, base_url: 'https://example.com/v1',
      }))).execute()
      await db.insertInto('ai_models').values([
        { code: 'writer', provider_code: 'both', purpose: 'text', display_name: 'T', upstream_model: 't' },
        { code: 'cover', provider_code: 'both', purpose: 'image', display_name: 'I', upstream_model: 'i', is_default: 1 },
        { code: 'other', provider_code: 'photo', purpose: 'image', display_name: 'O', upstream_model: 'o', enabled: 0 },
      ]).execute()
      await db.insertInto('model_prices').values({
        id: 'p', provider_code: 'both', model_code: 'cover', pricing_mode: 'image',
        effective_at: new Date(), currency: 'USD', image_price: '0.04', usd_to_vnd: '26000',
      }).execute()
      await migrate(url)
      const providers = await db.selectFrom('ai_providers').selectAll().execute()
      expect(providers).toHaveLength(4)
      expect(providers.find(p => p.code === 'empty')?.purpose).toBe('text')
      expect(providers.find(p => p.code === 'photo')?.purpose).toBe('image')
      expect(providers.find(p => p.code === 'both')?.purpose).toBe('text')
      const image = providers.find(p => p.display_name === 'both' && p.purpose === 'image')
      expect(image?.api_key_encrypted).toBe('sealed-both')
      const models = await db.selectFrom('ai_models').selectAll().execute()
      expect(models.find(m => m.code === 'writer')?.provider_code).toBe('both')
      expect(models.find(m => m.code === 'cover')).toMatchObject({ provider_code: image!.code, is_default: 1 })
      expect((await db.selectFrom('model_prices').selectAll().executeTakeFirstOrThrow()).provider_code).toBe(image!.code)
      await expect(db.updateTable('ai_models').set({ provider_code: 'both' }).where('code', '=', 'cover').execute())
        .rejects.toMatchObject({ errno: 1452 })
    } finally { await db.destroy() }
  })

  it('nâng cấp dữ liệu cũ giữ mã yêu cầu, đánh dấu đúng bài mất lịch sử và kết thúc thông báo lỗi cũ', async () => {
    const url = await emptyDatabase()
    const dir = await mkdtemp(join(tmpdir(), 'crm-migrations-'))
    temp.push(dir)
    for (const file of await readdir(migrationsDir())) {
      if (file.endsWith('.sql') && file < '0009_') await cp(join(migrationsDir(), file), join(dir, file))
    }
    await migrate(url, dir)
    const db = createDatabase(url)
    try {
      const scope = { site_id: 'site', customer_id: 'customer' }
      await db.insertInto('customers').values({ id: 'customer', name: 'C', key_mode: 'service', quota_mode: 'unlimited' }).execute()
      await db.insertInto('sites').values({ id: 'site', customer_id: 'customer', domain: 'blog.test', name: 'S' }).execute()
      await db.insertInto('article_groups').values({ id: 'group', ...scope }).execute()
      const base = { ...scope, group_id: 'group', mode: 'preview' as const, keyword: 'hoa', tone: 't', style: 's', target_words: 800,
        model_code: 'model', provider_code: 'provider', key_mode: 'service' as const, quota_mode: 'unlimited' as const,
        available_at: new Date(), completed_at: new Date(), status: 'ready' as const, request_hash: 'hash' }
      for (const id of ['pruned', 'manual', 'sent', 'error']) {
        await db.insertInto('jobs').values({ ...base, id, client_request_id: id, auto_deliver: Number(id !== 'manual'),
          status: id === 'error' ? 'failed' : 'ready' }).execute()
      }
      await db.insertInto('deliveries').values([
        { id: 'good', job_id: 'sent', event: 'article.ready', status: 'delivered' },
        { id: 'bad', job_id: 'error', event: 'article.failed', status: 'pending' },
      ]).execute()
      await db.insertInto('keyword_analyses').values({ id: 'analysis', ...scope, client_request_id: 'req',
        request_hash: 'hash', cache_key: 'key', seed: 'hoa', input: '{}', available_at: new Date() }).execute()
      await migrate(url)
      expect(await db.selectFrom('jobs').select('id').where('delivery_history_removed_at', 'is not', null).execute()).toEqual([{ id: 'pruned' }])
      expect(await db.selectFrom('deliveries').select('id').where('status', '=', 'failed').execute()).toEqual([{ id: 'bad' }])
      expect(await db.selectFrom('keyword_requests').selectAll().execute()).toEqual([
        { site_id: 'site', client_request_id: 'req', analysis_id: 'analysis', request_hash: 'hash' },
      ])
    } finally { await db.destroy() }
  })

  it('khách gói theo số bài đang được tạo ảnh giữ quyền dùng các model ảnh đang bật', async () => {
    const url = await emptyDatabase()
    const dir = await mkdtemp(join(tmpdir(), 'crm-migrations-'))
    temp.push(dir)
    for (const file of await readdir(migrationsDir())) {
      if (file.endsWith('.sql') && file < '0018_') await cp(join(migrationsDir(), file), join(dir, file))
    }
    await migrate(url, dir)
    const db = createDatabase(url)
    try {
      await db.insertInto('ai_providers').values((['text', 'image'] as const).map(code => ({
        code, purpose: code, display_name: code, api_key_encrypted: 'x', base_url: 'https://example.com/v1',
      }))).execute()
      await db.insertInto('ai_models').values([
        { code: 'chu', provider_code: 'text', purpose: 'text', display_name: 'T', upstream_model: 't' },
        { code: 'anh', provider_code: 'image', purpose: 'image', display_name: 'I', upstream_model: 'i' },
        { code: 'tat', provider_code: 'image', purpose: 'image', display_name: 'O', upstream_model: 'o', enabled: 0 },
      ]).execute()
      const plan = { key_mode: 'service' as const, quota_mode: 'articles' as const, daily_limit: 1, monthly_limit: 1 }
      await db.insertInto('customers').values([
        { id: 'bai', name: 'A', ...plan, allow_images: 1 }, { id: 'khong-anh', name: 'B', ...plan, allow_images: 0 },
        { id: 'credit', name: 'C', ...plan, quota_mode: 'credits', credit_value_vnd: 1, allow_images: 1 },
        { id: 'rieng', name: 'D', key_mode: 'own', quota_mode: 'articles', allow_images: 1 },
      ]).execute()
      await db.insertInto('customer_models').values({ customer_id: 'bai', model_code: 'chu' }).execute()
      await migrate(url)
      expect(await db.selectFrom('customer_models').selectAll().orderBy('model_code').execute())
        .toEqual([{ customer_id: 'bai', model_code: 'anh' }, { customer_id: 'bai', model_code: 'chu' }])
    } finally { await db.destroy() }
  })

  it('hạn mức tháng cũ chuyển thành gói 30 ngày, giữ phần đã dùng trong tháng này', async () => {
    const url = await emptyDatabase()
    const dir = await mkdtemp(join(tmpdir(), 'crm-migrations-'))
    temp.push(dir)
    for (const file of await readdir(migrationsDir())) {
      if (file.endsWith('.sql') && file < '0021_') await cp(join(migrationsDir(), file), join(dir, file))
    }
    await migrate(url, dir)
    const db = createDatabase(url)
    try {
      await sql`INSERT INTO ai_providers (code, purpose, display_name, api_key_encrypted, base_url) VALUES
        ('text', 'text', 'T', 'x', 'https://example.com/v1'), ('image', 'image', 'I', 'x', 'https://example.com/v1')`.execute(db)
      await sql`INSERT INTO ai_models (code, provider_code, purpose, display_name, upstream_model) VALUES ('chu', 'text', 'text', 'T', 't'), ('anh', 'image', 'image', 'I', 'i')`.execute(db)
      const soon = new Date(Math.floor(Date.now() / 1000) * 1000 + 5 * 86_400_000)
      await sql`INSERT INTO customers (id, name, key_mode, quota_mode, daily_limit, monthly_limit, credit_value_vnd, max_length, allow_images, image_monthly_limit, starts_at, ends_at) VALUES
        ('bai', 'A', 'service', 'articles', 30, 30, NULL, 900, 1, 50, NULL, NULL),
        ('khong-anh', 'B', 'service', 'articles', 2, 30, NULL, NULL, 0, NULL, NULL, ${soon}),
        ('credit', 'C', 'service', 'credits', 100, 1000, 500, NULL, 1, NULL, ${soon}, NULL),
        ('rieng', 'D', 'own', 'articles', NULL, NULL, NULL, NULL, 1, NULL, NULL, NULL),
        ('tu-do', 'E', 'service', 'unlimited', NULL, NULL, NULL, NULL, 1, 9, NULL, NULL)`.execute(db)
      await sql`INSERT INTO customer_models (customer_id, model_code) VALUES ('bai', 'chu'), ('bai', 'anh')`.execute(db)
      const today = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10)
      await sql`INSERT INTO quota_reservations (id, customer_id, job_id, charge_key, quota_mode, quota_day, status, amount) VALUES
        ('nay', 'bai', 'a', 'article', 'articles', ${today}, 'used', 1), ('anh', 'bai', 'a', 'images', 'images', ${today}, 'used', 2),
        ('cu', 'bai', 'b', 'article', 'articles', '2020-01-15', 'used', 1), ('tu-do', 'tu-do', 'c', 'images', 'images', ${today}, 'used', 2)`.execute(db)
      await migrate(url)

      const rows = new Map((await db.selectFrom('subscriptions').selectAll().execute()).map(row => [row.customer_id, row]))
      expect([...rows.keys()].sort()).toEqual(['bai', 'credit', 'khong-anh'])
      expect(rows.get('bai')).toMatchObject({ kind: 'articles', days: 30, quantity: 30, daily_limit: null, image_limit: 50, max_length: 900, text_models: ['chu'], image_models: ['anh'], auto_renew: 1 })
      expect(rows.get('khong-anh')).toMatchObject({ daily_limit: 2, image_limit: 0, ends_at: soon, auto_renew: 0 })
      expect(rows.get('credit')).toMatchObject({ kind: 'credits', quantity: 1000, daily_limit: 100, image_limit: null, credit_value_vnd: 500, starts_at: soon, text_models: [] })
      const lasting = (id: string, from: number) => (rows.get(id)!.ends_at.getTime() - from) / 86_400_000
      expect(lasting('bai', Date.now())).toBeCloseTo(30, 2)
      expect(lasting('credit', soon.getTime())).toBe(30)
      expect(await db.selectFrom('customers').select(['id', 'quota_mode', 'allow_images']).orderBy('id').execute()).toEqual([
        { id: 'bai', quota_mode: 'subscription', allow_images: 1 }, { id: 'credit', quota_mode: 'subscription', allow_images: 1 },
        { id: 'khong-anh', quota_mode: 'subscription', allow_images: 1 }, { id: 'rieng', quota_mode: 'articles', allow_images: 1 },
        { id: 'tu-do', quota_mode: 'unlimited', allow_images: 1 },
      ])
      expect(await db.selectFrom('quota_reservations').select('id').where('subscription_id', '=', rows.get('bai')!.id).orderBy('id').execute()).toEqual([{ id: 'anh' }, { id: 'nay' }])
      expect(await db.selectFrom('quota_reservations').select('id').where('subscription_id', 'is', null).orderBy('id').execute()).toEqual([{ id: 'cu' }, { id: 'tu-do' }])
    } finally { await db.destroy() }
  })

  it('từ chối database đã có bảng lạ', async () => {
    const url = await emptyDatabase()
    const connection = await createConnection(url)
    await connection.query('CREATE TABLE khac (id INT PRIMARY KEY)')
    await connection.end()
    await expect(migrate(url)).rejects.toThrow(/không do CRM tạo/)
  })
})
