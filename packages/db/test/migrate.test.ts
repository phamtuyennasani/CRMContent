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

describeDb('migrate', () => {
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
    expect(tables.length).toBe(36)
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

  it('từ chối database đã có bảng lạ', async () => {
    const url = await emptyDatabase()
    const connection = await createConnection(url)
    await connection.query('CREATE TABLE khac (id INT PRIMARY KEY)')
    await connection.end()
    await expect(migrate(url)).rejects.toThrow(/không do CRM tạo/)
  })
})
