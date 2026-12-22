import { spawnSync } from 'node:child_process'
import { chmod, cp, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { createConnection, type RowDataPacket } from 'mysql2/promise'
import { afterAll, beforeAll, describe, expect, it, test } from 'vitest'
import { backupDatabase } from '../src/backup.ts'
import { createDatabase, latestMigration, schemaBehind, schemaVersion } from '../src/index.ts'
import { migrate, migrationsDir } from '../src/migrate.ts'
import { emptyDatabase, testUrl } from './helpers.ts'

test('CRM chỉ từ chối database thiếu migration, không từ chối database mới hơn', () => {
  expect(schemaBehind(null)).toBe(true)
  expect(schemaBehind('0001_schema')).toBe(true)
  expect(schemaBehind(latestMigration)).toBe(false)
  expect(schemaBehind('9999_ban_sau')).toBe(false)
})

let temp: string
beforeAll(async () => { temp = await mkdtemp(join(tmpdir(), 'crm-backup-test-')) })
afterAll(async () => { await rm(temp, { recursive: true, force: true }) })

// Lệnh giả thay cho mysqldump, viết bằng sh.
describe.skipIf(process.platform === 'win32')('sao lưu lỗi thì không để lại tệp', () => {
  const url = 'mysql://crm:bi-mat@127.0.0.1:1/crm_test'
  const fake = async (name: string, body: string) => {
    const file = join(temp, name)
    await writeFile(file, '#!/bin/sh\n' + body)
    await chmod(file, 0o755)
    return file
  }
  it.each([
    ['thoat-loi', 'echo "CREATE TABLE a;"; echo "Access denied" >&2; exit 2', /mã 2\): Access denied/],
    ['thieu-cuoi', 'echo "CREATE TABLE a;"', /thiếu phần cuối/],
  ])('%s', async (name, body, message) => {
    const dir = join(temp, name + '-dir')
    await expect(backupDatabase(url, dir, { label: 'x', command: await fake(name, body) })).rejects.toThrow(message)
    expect(await readdir(dir)).toEqual([])
  })

  it('thiếu mysqldump thì chỉ cách sửa', async () => {
    const dir = join(temp, 'khong-co')
    await expect(backupDatabase(url, dir, { label: 'x', command: join(temp, 'khong-ton-tai') })).rejects.toThrow(/MYSQLDUMP_PATH/)
    expect(await readdir(dir)).toEqual([])
  })

  it('mật khẩu không nằm trong tham số, tệp chỉ chủ sở hữu đọc được', async () => {
    const dir = join(temp, 'quyen')
    const file = await backupDatabase('mysql://crm:m%22%5C%23%20k@127.0.0.1:1/crm_test', dir, {
      label: 'truoc/0002', now: new Date('2026-12-22T04:05:06Z'),
      command: await fake('in-tham-so', 'echo "args: $@"; cat "${1#--defaults-file=}"; echo "-- Dump completed on x"'),
    })
    expect(file).toBe(join(dir, 'crm_test-20261222040506-truoc_0002.sql.gz'))
    const [args, ...config] = gunzipSync(await readFile(file)).toString().split('\n')
    expect(args).not.toContain('k@')
    expect(args).not.toContain('m"')
    expect(config).toContain('password="m\\"\\\\# k"')
    expect((await stat(file)).mode & 0o777).toBe(0o600)
    expect((await stat(dir)).mode & 0o777).toBe(0o700)
  })
})

const version = spawnSync('mysqldump', ['--version'], { encoding: 'utf8' }).stdout ?? ''
describe.skipIf(!testUrl || !version || /mariadb/i.test(version))('sao lưu bằng mysqldump thật', { timeout: 90_000 }, () => {
  it('khôi phục vào database trống được đúng dữ liệu cũ và nâng cấp tiếp được', async () => {
    const url = await emptyDatabase()
    const before = join(temp, 'migrations')
    await cp(migrationsDir(), before, { recursive: true, filter: source => !source.endsWith(latestMigration + '.sql') })
    await migrate(url, before)
    const notes = 'Dấu tiếng Việt, "nháy", \\ gạch chéo; -- và 😀\nxuống dòng'
    let db = createDatabase(url)
    await db.insertInto('customers').values({ id: '0e7d9f62-6f0c-4bb8-9d8e-3f1f1c0f1a11', name: 'Khách cũ', key_mode: 'service', quota_mode: 'unlimited', notes }).execute()
    const old = await schemaVersion(db)
    await db.destroy()

    const file = await backupDatabase(url, join(temp, 'that'), { label: 'truoc' })
    await migrate(url)

    await emptyDatabase()
    const connection = await createConnection({ uri: url, multipleStatements: true })
    await connection.query(gunzipSync(await readFile(file)).toString())
    const [rows] = await connection.query<RowDataPacket[]>('SELECT name, notes FROM customers')
    await connection.end()
    expect(rows).toEqual([{ name: 'Khách cũ', notes }])
    db = createDatabase(url)
    expect(await schemaVersion(db)).toBe(old)
    await db.destroy()
    expect((await migrate(url)).applied).toEqual([latestMigration])
  })
})
