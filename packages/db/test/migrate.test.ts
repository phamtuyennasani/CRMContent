import { cp, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it, test } from 'vitest'
import { createConnection } from 'mysql2/promise'
import { latestMigration, schemaVersion, createDatabase } from '../src/index.ts'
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
    expect(tables.length).toBe(37)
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

  it('từ chối database đã có bảng lạ', async () => {
    const url = await emptyDatabase()
    const connection = await createConnection(url)
    await connection.query('CREATE TABLE khac (id INT PRIMARY KEY)')
    await connection.end()
    await expect(migrate(url)).rejects.toThrow(/không do CRM tạo/)
  })
})
