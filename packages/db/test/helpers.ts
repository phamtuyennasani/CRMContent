import { describe } from 'vitest'
import { createConnection, type RowDataPacket } from 'mysql2/promise'
import { createDatabase, type Database } from '../src/index.ts'
import { migrate } from '../src/migrate.ts'

/** Test cần MySQL chỉ chạy khi có TEST_DATABASE_URL (pnpm test:db tự đặt biến này). */
export const testUrl = process.env.TEST_DATABASE_URL
export const describeDb = testUrl ? describe : describe.skip
let preparedUrl: string | undefined

/** Xóa sạch database test rồi tạo lại. Không bao giờ chạy với database không có chữ "test" trong tên. */
export async function emptyDatabase(): Promise<string> {
  preparedUrl = undefined
  const url = new URL(testUrl!)
  const name = decodeURIComponent(url.pathname.slice(1))
  if (!/test/i.test(name)) throw new Error(`Từ chối xóa database "${name}": tên database test phải chứa "test".`)
  const server = new URL(url)
  server.pathname = '/'
  const connection = await createConnection(server.toString())
  try {
    await connection.query('DROP DATABASE IF EXISTS ??', [name])
    await connection.query('CREATE DATABASE ??', [name])
  } finally { await connection.end() }
  return url.toString()
}

// Mỗi file test chạy migration một lần. Trong cùng file, chỉ cần đưa các bảng
// về trạng thái trống sau migration. Kết nối dọn dữ liệu không thuộc pool của CRM.
async function clearRows(url: string) {
  const connection = await createConnection(url)
  try {
    // Đọc bộ đếm hiện tại thay vì số liệu cũ MySQL lưu trong cache.
    await connection.query('SET SESSION information_schema_stats_expiry = 0')
    const [tables] = await connection.query<RowDataPacket[]>(`
      SELECT table_name AS name, auto_increment AS nextId FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE' AND table_name <> 'schema_migrations'
    `)
    await connection.query('SET FOREIGN_KEY_CHECKS = 0')
    await connection.beginTransaction()
    for (const table of tables) await connection.query('DELETE FROM ??', [table.name])
    await connection.commit()
    for (const table of tables) {
      if (Number(table.nextId) > 1) await connection.query('ALTER TABLE ?? AUTO_INCREMENT = 1', [table.name])
    }
  } finally { await connection.end() }
}

export async function freshDatabase(): Promise<{ url: string, db: Database }> {
  if (preparedUrl) await clearRows(preparedUrl)
  else {
    const url = await emptyDatabase()
    await migrate(url)
    preparedUrl = url
  }
  return { url: preparedUrl, db: createDatabase(preparedUrl, { connectionLimit: 12 }) }
}
