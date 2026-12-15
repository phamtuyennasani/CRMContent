import { describe } from 'vitest'
import { createConnection } from 'mysql2/promise'
import { createDatabase, type Database } from '../src/index.ts'
import { migrate } from '../src/migrate.ts'

/** Test cần MySQL chỉ chạy khi có TEST_DATABASE_URL (pnpm test:db tự đặt biến này). */
export const testUrl = process.env.TEST_DATABASE_URL
export const describeDb = testUrl ? describe : describe.skip

/** Xóa sạch database test rồi tạo lại. Không bao giờ chạy với database không có chữ "test" trong tên. */
export async function emptyDatabase(): Promise<string> {
  const url = new URL(testUrl!)
  const name = decodeURIComponent(url.pathname.slice(1))
  if (!/test/i.test(name)) throw new Error(`Từ chối xóa database "${name}": tên database test phải chứa "test".`)
  const server = new URL(url)
  server.pathname = '/'
  const connection = await createConnection(server.toString())
  await connection.query(`DROP DATABASE IF EXISTS \`${name}\``)
  await connection.query(`CREATE DATABASE \`${name}\``)
  await connection.end()
  return url.toString()
}

export async function freshDatabase(): Promise<{ url: string, db: Database }> {
  const url = await emptyDatabase()
  await migrate(url)
  return { url, db: createDatabase(url, { connectionLimit: 12 }) }
}
