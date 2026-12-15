// Worker chạy liên tục. Bản nền tảng mới có kiểm tra cấu hình và dọn dữ liệu hết hạn;
// viết bài, giao webhook và tạo ảnh sẽ thêm vào vòng lặp này.
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { acquireLease, assertMode, deleteExpired, ensureEncryptionContext, EnvError, loadEnvFile, parseEnv, releaseLease, SystemError } from '@crm/core'
import { createDatabase } from '@crm/db'
import { pendingMigrations } from '@crm/db/migrate'

const cleanupEveryMs = 5 * 60_000
const modeCheckEveryMs = 30_000

const log = (message: string, data?: Record<string, unknown>) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), message, ...data }))

async function main() {
  loadEnvFile(resolve(import.meta.dirname, '..', '..', '..'))
  const env = parseEnv()
  const pending = await pendingMigrations(env.databaseUrl)
  if (pending.length) throw new SystemError('mode_missing', `Database còn thiếu migration ${pending.join(', ')}. Chạy "pnpm crm setup" trước.`)

  const db = createDatabase(env.databaseUrl, { connectionLimit: 4 })
  const controller = new AbortController()
  const stop = (signal: string) => { log('Đang dừng worker', { signal }); controller.abort() }
  process.once('SIGTERM', () => stop('SIGTERM'))
  process.once('SIGINT', () => stop('SIGINT'))

  try {
    await ensureEncryptionContext(db, env.encryptionKey, { initialize: false })
    await assertMode(db, env.mode)
    log('Worker đã sẵn sàng', { mode: env.mode })

    let nextCleanup = 0
    while (!controller.signal.aborted) {
      // CRM đổi chế độ khi khởi động lại. Worker dừng thay vì chạy với cấu hình cũ.
      await assertMode(db, env.mode)
      if (Date.now() >= nextCleanup) {
        nextCleanup = Date.now() + cleanupEveryMs
        const lease = await acquireLease(db, 'cleanup-expired', 10 * 60_000)
        if (lease) {
          try {
            const counts = await deleteExpired(db)
            const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
            if (total) log('Đã dọn dữ liệu hết hạn', counts)
          } finally { await releaseLease(db, 'cleanup-expired', lease) }
        }
      }
      await sleep(modeCheckEveryMs, undefined, { signal: controller.signal }).catch(() => undefined)
    }
  } finally {
    await db.destroy()
    log('Worker đã dừng')
  }
}

main().catch((error: unknown) => {
  const known = error instanceof EnvError || error instanceof SystemError
  console.error(known ? (error as Error).message : error)
  process.exitCode = 1
})
