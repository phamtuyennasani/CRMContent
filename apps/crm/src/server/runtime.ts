import 'server-only'
import { resolve } from 'node:path'
import { applyMode, ensureEncryptionContext, loadEnv, loadEnvFile, SystemError, type Env } from '@crm/core'
import { createDatabase, latestMigration, schemaBehind, schemaVersion, type Database } from '@crm/db'

interface Runtime { env: Env, db: Database }

// Giữ qua các lần nạp lại mã khi phát triển, để không mở thêm kết nối MySQL.
const state = globalThis as typeof globalThis & { crmRuntime?: Promise<Runtime> }

async function boot(): Promise<Runtime> {
  // Một file .env ở thư mục gốc dùng chung cho CRM, worker và lệnh quản trị.
  // CRM chạy trong apps/crm; đặt CRM_ROOT_DIR nếu triển khai ở chỗ khác.
  loadEnvFile(process.env.CRM_ROOT_DIR || resolve(process.cwd(), '..', '..'))
  const env = loadEnv()
  const db = createDatabase(env.databaseUrl)
  try {
    const version = await schemaVersion(db)
    if (schemaBehind(version)) {
      throw new SystemError('mode_missing', version
        ? `Database đang ở phiên bản ${version}, CRM cần ${latestMigration}. Chạy "pnpm crm setup".`
        : 'Database chưa có bảng. Chạy "pnpm crm setup" trước.')
    }
    if (version !== latestMigration) console.warn(`Database đang ở phiên bản ${version}, mới hơn bản CRM này (${latestMigration}). CRM vẫn chạy; hãy sớm lên lại bản mới.`)
    await ensureEncryptionContext(db, env.encryptionKey, { initialize: true })
    const change = await applyMode(db, env.mode)
    if (change.previous && change.previous !== change.current) console.log(`Đã đổi chế độ: ${change.previous} → ${change.current}`)
    return { env, db }
  } catch (error) {
    await db.destroy().catch(() => undefined)
    throw error
  }
}

/** Môi trường và database dùng chung cho mọi request. Lỗi cấu hình được báo một lần khi khởi động. */
export function runtime(): Promise<Runtime> {
  state.crmRuntime ??= boot().catch(error => { state.crmRuntime = undefined; throw error })
  return state.crmRuntime
}

/** Chỉ gọi khi khởi động máy chủ Node.js. */
export async function startRuntime() {
  try {
    await runtime()
  } catch (error) {
    console.error(`\nCRM không khởi động được.\n${error instanceof Error ? error.message : String(error)}\n`)
    // Production phải báo lỗi cho trình quản lý tiến trình khi không mở được database.
    if (process.env.NODE_ENV === 'production') process.exit(1)
  }
}
