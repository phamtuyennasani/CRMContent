// Chạy test trên database riêng của MySQL có sẵn hoặc sandbox.
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { toolDatabase } from './tool-db.ts'

const { url } = await toolDatabase('test')
const root = resolve(import.meta.dirname, '..')
const vitest = join(root, 'node_modules', 'vitest', 'vitest.mjs')
const result = spawnSync(process.execPath, [vitest, 'run', ...process.argv.slice(2)], {
  stdio: 'inherit', env: { ...process.env, TEST_DATABASE_URL: url },
})
if (result.error) throw result.error
process.exitCode = result.status ?? 1
