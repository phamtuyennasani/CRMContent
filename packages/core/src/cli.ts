// Lệnh quản trị: pnpm crm <lệnh>
import { resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { createDatabase } from '@crm/db'
import { BackupError, backupDatabase } from '@crm/db/backup'
import { migrate, pendingMigrations } from '@crm/db/migrate'
import { AccountError, createAdmin, hasAdmin, parseNewAdmin } from './accounts.ts'
import { EnvError, loadEnvFile, parseEnv } from './env.ts'
import { clearSmtpSettings } from './settings/smtp.ts'
import { applyMode, ensureEncryptionContext, SystemError } from './system.ts'

const help = `Cách dùng: pnpm crm <lệnh>

  setup         Tạo bảng, ghi chế độ chạy, tạo tài khoản quản trị đầu tiên.
                Chạy lại an toàn: chỉ làm phần còn thiếu.
  migrate       Chỉ chạy migration còn thiếu.
                --backup-dir <thư mục>: có migration cần chạy thì sao lưu database
                vào thư mục này trước, sao lưu lỗi thì không chạy migration. Cần
                mysqldump của MySQL 8, đặt MYSQLDUMP_PATH nếu không có trong PATH.
  create-admin  Tạo thêm một tài khoản quản trị.
  check         Kiểm tra cấu hình và database, không thay đổi gì.
  smtp-off      Bỏ cấu hình email SMTP. Dùng khi máy chủ email hỏng và không ai
                nhận được mã đăng nhập: đăng nhập lại chỉ cần mật khẩu, rồi lưu
                lại SMTP ở Cài đặt → Email / SMTP để bật lại mã đăng nhập.
`

async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try { return (await rl.question(question)).trim() } finally { rl.close() }
}

/** Nhập mật khẩu không hiện ký tự trên màn hình. */
async function askHidden(question: string): Promise<string> {
  const { stdin, stdout } = process
  if (!stdin.isTTY) throw new Error('Cần chạy trong terminal để nhập mật khẩu, hoặc đặt CRM_ADMIN_PASSWORD.')
  stdout.write(question)
  stdin.setRawMode(true)
  stdin.resume()
  stdin.setEncoding('utf8')
  return new Promise((done, fail) => {
    let value = ''
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') { finish(); done(value); return }
        if (char === '\u0003') { finish(); fail(new Error('Đã hủy.')); return }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1)
        else if (char >= ' ') value += char
      }
    }
    const finish = () => { stdin.off('data', onData); stdin.setRawMode(false); stdin.pause(); stdout.write('\n') }
    stdin.on('data', onData)
  })
}

async function adminFromInput() {
  const env = process.env
  if (env.CRM_ADMIN_USERNAME && env.CRM_ADMIN_EMAIL && env.CRM_ADMIN_PASSWORD) {
    return parseNewAdmin({ username: env.CRM_ADMIN_USERNAME, email: env.CRM_ADMIN_EMAIL, password: env.CRM_ADMIN_PASSWORD })
  }
  if (!process.stdin.isTTY) throw new Error('Đặt CRM_ADMIN_USERNAME, CRM_ADMIN_EMAIL và CRM_ADMIN_PASSWORD, hoặc chạy lệnh trong terminal để nhập.')
  console.log('Tạo tài khoản quản trị. Email dùng để nhận mã đăng nhập (OTP).')
  for (;;) {
    const username = await ask('Tên đăng nhập: ')
    const email = await ask('Email: ')
    const password = await askHidden('Mật khẩu (ít nhất 12 ký tự): ')
    const again = await askHidden('Nhập lại mật khẩu: ')
    if (password !== again) { console.log('Hai lần nhập mật khẩu không khớp. Thử lại.\n'); continue }
    try { return parseNewAdmin({ username, email, password }) } catch (error) {
      if (!(error instanceof AccountError)) throw error
      console.log(`${error.message}\n`)
    }
  }
}

async function main() {
  const command = process.argv[2]
  if (!command || command === 'help' || command === '--help') { console.log(help); return }
  loadEnvFile(resolve(import.meta.dirname, '..', '..', '..'))
  const env = parseEnv()

  if (command === 'migrate') {
    const { 'backup-dir': dir } = parseArgs({ args: process.argv.slice(3), options: { 'backup-dir': { type: 'string' } } }).values
    if (dir === '') throw new BackupError('--backup-dir cần đường dẫn thư mục.')
    const [next] = dir ? await pendingMigrations(env.databaseUrl) : []
    const backup = dir && next ? await backupDatabase(env.databaseUrl, resolve(dir), { label: `truoc-${next}`, command: process.env.MYSQLDUMP_PATH }) : null
    if (backup) console.log(`Đã sao lưu database: ${backup}`)
    try {
      const result = await migrate(env.databaseUrl)
      console.log(result.applied.length ? `Đã chạy: ${result.applied.join(', ')}` : 'Database đã mới nhất.')
    } catch (error) {
      if (backup) console.error(`Migration lỗi. Khôi phục từ bản sao lưu trước khi chạy lại: ${backup}`)
      throw error
    }
    return
  }

  const db = createDatabase(env.databaseUrl, { connectionLimit: 2 })
  try {
    if (command === 'setup') {
      const result = await migrate(env.databaseUrl)
      console.log(result.applied.length ? `Đã tạo bảng: ${result.applied.join(', ')}` : 'Bảng đã có sẵn.')
      await ensureEncryptionContext(db, env.encryptionKey, { initialize: true })
      const change = await applyMode(db, env.mode)
      console.log(change.previous === env.mode ? `Chế độ: ${env.mode}` : `Chế độ: ${change.previous ?? 'chưa có'} → ${env.mode}`)
      if (await hasAdmin(db)) console.log('Đã có tài khoản quản trị.')
      else {
        const admin = await adminFromInput()
        await createAdmin(db, admin)
        console.log(`Đã tạo tài khoản quản trị "${admin.username}".`)
      }
      console.log('\nXong. Chạy "pnpm dev" để mở CRM và "pnpm worker" để chạy worker.')
    } else if (command === 'create-admin') {
      const admin = await adminFromInput()
      await createAdmin(db, admin)
      console.log(`Đã tạo tài khoản quản trị "${admin.username}".`)
    } else if (command === 'check') {
      const pending = await pendingMigrations(env.databaseUrl)
      if (pending.length) { console.log(`Chưa chạy migration: ${pending.join(', ')}. Chạy "pnpm crm setup".`); process.exitCode = 1; return }
      await ensureEncryptionContext(db, env.encryptionKey, { initialize: false })
      const mode = await db.selectFrom('system_meta').select('content').where('name', '=', 'crm_mode').executeTakeFirst()
      console.log(`Database: đủ bảng. ENCRYPTION_KEY: khớp. Chế độ trong database: ${mode?.content || 'chưa có'}, trong env: ${env.mode}.`)
      if (!await hasAdmin(db)) { console.log('Chưa có tài khoản quản trị. Chạy "pnpm crm setup".'); process.exitCode = 1 }
    } else if (command === 'smtp-off') {
      console.log(await clearSmtpSettings(db)
        ? 'Đã bỏ cấu hình SMTP. Đăng nhập không còn hỏi mã qua email cho tới khi lưu lại SMTP trong Cài đặt.'
        : 'Chưa có cấu hình SMTP, không có gì để bỏ.')
    } else {
      console.log(help)
      process.exitCode = 1
    }
  } finally {
    await db.destroy()
  }
}

main().catch((error: unknown) => {
  const known = error instanceof EnvError || error instanceof SystemError || error instanceof AccountError || error instanceof BackupError || error?.constructor?.name === 'MigrationError'
  console.error(known ? (error as Error).message : error)
  process.exitCode = 1
})
