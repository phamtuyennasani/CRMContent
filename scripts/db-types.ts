// Sinh lại packages/db/src/schema.ts từ migration, trên một database tạm của sandbox.
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { createConnection } from 'mysql2/promise'
import { migrate } from '../packages/db/src/migrate.ts'
import { sandboxUrl, start } from './sandbox.ts'

const root = resolve(import.meta.dirname, '..')
await start()
const name = 'crm_types'
const admin = await createConnection(sandboxUrl('crm_dev'))
await admin.query(`DROP DATABASE IF EXISTS ${name}`)
await admin.query(`CREATE DATABASE ${name}`)
try {
  await migrate(sandboxUrl(name))
  // Cột sinh tự động (GENERATED) chỉ đọc, không được ghi khi thêm hoặc sửa dòng.
  const [generated] = await admin.query(
    "SELECT table_name AS t, column_name AS c, data_type AS d FROM information_schema.columns WHERE table_schema = ? AND (extra LIKE '%VIRTUAL GENERATED%' OR extra LIKE '%STORED GENERATED%')", [name])
  const columns = Object.fromEntries((generated as { t: string, c: string, d: string }[]).map(row =>
    [`${row.t}.${row.c}`, `ColumnType<${row.d === 'binary' ? 'Buffer' : 'string'} | null, never, never>`]))
  const out = join(root, 'packages', 'db', 'src', 'schema.ts')
  const result = spawnSync(join(root, 'node_modules', '.bin', 'kysely-codegen'),
    ['--dialect', 'mysql', '--url', sandboxUrl(name), '--out-file', out, '--exclude-pattern', 'schema_migrations', '--overrides', JSON.stringify({ columns })],
    { stdio: 'inherit' })
  if (result.status !== 0) process.exitCode = 1
} finally {
  await admin.query(`DROP DATABASE IF EXISTS ${name}`)
  await admin.end()
}
