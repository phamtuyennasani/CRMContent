import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createConnection, type RowDataPacket } from 'mysql2/promise'
import { connectionOptions } from './client.ts'

/** Hàm thay vì hằng số: module này không được chạy trong bản build của Next. */
export const migrationsDir = () => join(import.meta.dirname, '..', 'migrations')

export interface MigrationResult {
  applied: string[]
  skipped: string[]
}

export class MigrationError extends Error {
  override name = 'MigrationError'
}

const checksum = (text: string) => createHash('sha256').update(text).digest('hex')

/**
 * Apply SQL files in order. MySQL commits DDL immediately, so a failed file can
 * leave part of its changes behind: restore the database before running it again.
 */
export async function migrate(url: string, dir = migrationsDir()): Promise<MigrationResult> {
  const connection = await createConnection({ ...connectionOptions(url), multipleStatements: true })
  try {
    await connection.query("SET time_zone = '+00:00'")
    const [[lock]] = await connection.query<RowDataPacket[]>("SELECT GET_LOCK('crm_migrate', 60) AS ok")
    if (Number(lock?.ok) !== 1) throw new MigrationError('Một tiến trình khác đang chạy migration. Hãy thử lại sau.')

    const [[tracking]] = await connection.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'schema_migrations'")
    if (!Number(tracking?.n)) {
      const [[existing]] = await connection.query<RowDataPacket[]>(
        'SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE()')
      if (Number(existing?.n)) {
        throw new MigrationError('Database đã có bảng nhưng không do CRM tạo. Hãy dùng một database trống.')
      }
      await connection.query(`CREATE TABLE schema_migrations (
        version     VARCHAR(100) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        checksum    CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
        applied_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
        PRIMARY KEY (version)
      ) ENGINE = InnoDB`)
    }

    const [rows] = await connection.query<RowDataPacket[]>('SELECT version, checksum FROM schema_migrations')
    const done = new Map(rows.map(row => [String(row.version), String(row.checksum)]))
    const files = (await readdir(dir)).filter(name => /^\d{4}_[\w-]+\.sql$/.test(name)).sort()
    const result: MigrationResult = { applied: [], skipped: [] }

    for (const file of files) {
      const version = file.replace(/\.sql$/, '')
      const sql = await readFile(join(dir, file), 'utf8')
      const sum = checksum(sql)
      const previous = done.get(version)
      if (previous) {
        if (previous !== sum) {
          throw new MigrationError(`File ${file} đã chạy trước đó nhưng nội dung đã bị sửa. Hãy tạo file migration mới thay vì sửa file cũ.`)
        }
        result.skipped.push(version)
        continue
      }
      try {
        await connection.query(sql)
      } catch (error) {
        throw new MigrationError(`Migration ${file} lỗi: ${(error as Error).message}. Database có thể đã thay đổi một phần; hãy khôi phục bản sao lưu trước khi chạy lại.`)
      }
      await connection.query('INSERT INTO schema_migrations (version, checksum) VALUES (?, ?)', [version, sum])
      result.applied.push(version)
    }
    return result
  } finally {
    await connection.end().catch(() => undefined)
  }
}

/** Fail early, with a clear message, when the CRM starts against an empty or outdated database. */
export async function pendingMigrations(url: string, dir = migrationsDir()): Promise<string[]> {
  const connection = await createConnection(connectionOptions(url))
  try {
    const files = (await readdir(dir)).filter(name => /^\d{4}_[\w-]+\.sql$/.test(name)).sort().map(name => name.replace(/\.sql$/, ''))
    const [[tracking]] = await connection.query<RowDataPacket[]>(
      "SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'schema_migrations'")
    if (!Number(tracking?.n)) return files
    const [rows] = await connection.query<RowDataPacket[]>('SELECT version FROM schema_migrations')
    const done = new Set(rows.map(row => String(row.version)))
    return files.filter(version => !done.has(version))
  } finally {
    await connection.end().catch(() => undefined)
  }
}
