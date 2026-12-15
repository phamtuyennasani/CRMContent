// Chạy toàn bộ test, kể cả test cần MySQL, trên MySQL sandbox.
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { sandboxUrl, start } from './sandbox.ts'

await start()
const root = resolve(import.meta.dirname, '..')
const result = spawnSync(join(root, 'node_modules', '.bin', 'vitest'), ['run', ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, TEST_DATABASE_URL: sandboxUrl('crm_test') },
})
process.exitCode = result.status ?? 1
