// Sinh lại packages/db/src/schema.ts từ migration trên một database tạm.
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { createConnection } from 'mysql2/promise'
import { migrate } from '../packages/db/src/migrate.ts'
import { toolDatabase } from './tool-db.ts'

const root = resolve(import.meta.dirname, '..')
const { url, name } = await toolDatabase('types')
const server = new URL(url)
server.pathname = '/'
const admin = await createConnection(server.toString())
let created = false
try {
  // Không xóa nếu database đã tồn tại hoặc lệnh khác đang sinh kiểu.
  await admin.query('CREATE DATABASE ??', [name])
  created = true
  await migrate(url)
  // Cột sinh tự động (GENERATED) chỉ đọc, không được ghi khi thêm hoặc sửa dòng.
  const [generated] = await admin.query(
    "SELECT table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = ? AND (extra LIKE '%VIRTUAL GENERATED%' OR extra LIKE '%STORED GENERATED%')", [name])
  const columns = Object.fromEntries((generated as { t: string, c: string, d: string }[]).map(row =>
    [`${row.t}.${row.c}`, `ColumnType<${row.d === 'binary' ? 'Buffer' : 'string'} | null, never, never>`]))
  const out = join(root, 'packages', 'db', 'src', 'schema.ts')
  const cli = join(root, 'node_modules', 'kysely-codegen', 'dist', 'cli', 'bin.js')
  const result = spawnSync(process.execPath,
    [cli, '--dialect', 'mysql', '--out-file', out, '--exclude-pattern', 'schema_migrations', '--overrides', JSON.stringify({ columns })],
    { stdio: 'inherit', env: { ...process.env, DATABASE_URL: url } })
  if (result.error) throw result.error
  if (result.status !== 0) process.exitCode = 1
} finally {
  try {
    if (created) await admin.query('DROP DATABASE ??', [name])
  } finally { await admin.end() }
}
