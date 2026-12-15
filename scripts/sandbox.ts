// MySQL riêng cho phát triển và test, chạy bằng mysqld có sẵn trên máy.
// Chỉ nghe ở 127.0.0.1:3407. Không dùng cho production.
//
//   pnpm sandbox start | stop | status | env
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createConnection } from 'mysql2/promise'

const root = resolve(import.meta.dirname, '..')
const dir = join(root, '.sandbox', 'mysql')
const data = join(dir, 'data')
const socket = join(dir, 'mysql.sock')
const pidFile = join(dir, 'mysqld.pid')
export const sandboxPort = 3407
// Máy chủ chỉ nghe ở 127.0.0.1, nên được phép lấy khóa công khai mà không cần TLS.
export const sandboxUrl = (database: string) => `mysql://crm:crm@127.0.0.1:${sandboxPort}/${database}?allowPublicKeyRetrieval=true`

function running(): number | null {
  if (!existsSync(pidFile)) return null
  const pid = Number(readFileSync(pidFile, 'utf8').trim())
  try { process.kill(pid, 0); return pid } catch { return null }
}

async function rootConnection() {
  return createConnection({ socketPath: socket, user: 'root' })
}

export async function start() {
  if (running()) return
  mkdirSync(dir, { recursive: true })
  if (!existsSync(data)) {
    const init = spawnSync('mysqld', ['--no-defaults', '--initialize-insecure', `--datadir=${data}`], { encoding: 'utf8' })
    if (init.status !== 0) throw new Error(`Không khởi tạo được MySQL: ${init.stderr || init.error?.message}`)
  }
  const child = spawn('mysqld', ['--no-defaults', `--datadir=${data}`, `--socket=${socket}`, `--pid-file=${pidFile}`,
    `--port=${sandboxPort}`, '--bind-address=127.0.0.1', '--mysqlx=OFF', `--log-error=${join(dir, 'error.log')}`],
  { detached: true, stdio: 'ignore' })
  child.unref()
  for (let i = 0; i < 60; i++) {
    await sleep(500)
    try {
      const connection = await rootConnection()
      await connection.query(`CREATE USER IF NOT EXISTS 'crm'@'127.0.0.1' IDENTIFIED BY 'crm'`)
      await connection.query('CREATE DATABASE IF NOT EXISTS crm_dev')
      await connection.query("GRANT ALL ON `crm\\_%`.* TO 'crm'@'127.0.0.1'")
      await connection.end()
      return
    } catch { /* Still starting. */ }
  }
  throw new Error(`MySQL chưa sẵn sàng sau 30 giây. Xem ${join(dir, 'error.log')}`)
}

export async function stop() {
  const pid = running()
  if (!pid) return
  process.kill(pid, 'SIGTERM')
  for (let i = 0; i < 60 && running(); i++) await sleep(500)
}

/** Tạo file .env cho môi trường phát triển nếu chưa có. Không bao giờ ghi đè. */
function writeEnv() {
  const file = join(root, '.env')
  if (existsSync(file)) return false
  const template = readFileSync(join(root, '.env.example'), 'utf8')
  const values: Record<string, string> = {
    DB_CONNECTION: 'mysql', DB_HOST: '127.0.0.1', DB_PORT: String(sandboxPort),
    DB_DATABASE: 'crm_dev', DB_USERNAME: 'crm', DB_PASSWORD: 'crm',
    DB_TEST_DATABASE: '', DB_TYPES_DATABASE: '', DB_TOOLS_USERNAME: '', DB_TOOLS_PASSWORD: '',
    ENCRYPTION_KEY: randomBytes(32).toString('base64'),
    CRM_ADMIN_USERNAME: 'admin',
    CRM_ADMIN_EMAIL: 'admin@example.test',
    CRM_ADMIN_PASSWORD: randomBytes(12).toString('base64url'),
  }
  const text = template.replace(/^(\w+)=.*$/gm, (line, key: string) => key in values ? `${key}=${values[key]}` : line)
  writeFileSync(file, text, { mode: 0o600 })
  return true
}

if (import.meta.main) {
  const command = process.argv[2] ?? 'status'
  if (command === 'start') {
    await start()
    console.log(`MySQL sandbox đang chạy: ${sandboxUrl('crm_dev')}`)
  } else if (command === 'stop') {
    await stop()
    console.log('Đã dừng MySQL sandbox.')
  } else if (command === 'env') {
    console.log(writeEnv() ? 'Đã tạo .env dùng MySQL sandbox. Tài khoản quản trị mặc định nằm trong file này.' : '.env đã có, không ghi đè.')
  } else {
    console.log(running() ? `Đang chạy: ${sandboxUrl('crm_dev')}` : 'Đang dừng.')
  }
}
