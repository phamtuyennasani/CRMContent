import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { createGzip } from 'node:zlib'

export class BackupError extends Error {
  override name = 'BackupError'
}

/** Giá trị trong tệp cấu hình của MySQL: đặt trong nháy kép, thoát \ và ". */
const quoted = (value: string) => `"${value.replace(/[\\"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r')}"`

/**
 * Sao lưu toàn bộ database bằng mysqldump thành tệp .sql.gz, trả về đường dẫn tệp.
 * Tệp chỉ mang tên chính thức khi mysqldump báo thành công và đã ghi dòng kết thúc; lỗi thì xóa phần dở.
 */
export async function backupDatabase(url: string, dir: string, options: { label: string, command?: string, now?: Date }): Promise<string> {
  const target = new URL(url)
  const database = decodeURIComponent(target.pathname.slice(1))
  const command = options.command?.trim() || 'mysqldump'
  const stamp = (options.now ?? new Date()).toISOString().replace(/\D/g, '').slice(0, 14)
  const file = join(dir, `${`${database}-${stamp}-${options.label}`.replace(/[^\w.-]/g, '_')}.sql.gz`)
  const partial = `${file}.partial`
  // Bản sao lưu chứa mã băm mật khẩu và API key đã mã hóa: chỉ tài khoản chạy CRM đọc được.
  await mkdir(dir, { recursive: true, mode: 0o700 })
  // Mật khẩu nằm trong tệp riêng, không lộ ở danh sách tiến trình.
  const secrets = await mkdtemp(join(tmpdir(), 'crm-backup-'))
  try {
    const config = join(secrets, 'client.cnf')
    await writeFile(config, ['[client]', `host=${quoted(target.hostname.replace(/^\[|\]$/g, ''))}`, `port=${target.port || 3306}`, 'protocol=TCP',
      `user=${quoted(decodeURIComponent(target.username))}`, `password=${quoted(decodeURIComponent(target.password))}`, ''].join('\n'), { mode: 0o600 })
    const child = spawn(command, [`--defaults-file=${config}`, '--single-transaction', '--quick', '--hex-blob', '--no-tablespaces', '--set-gtid-purged=OFF',
      '--default-character-set=utf8mb4', ...(target.searchParams.has('ssl') ? ['--ssl-mode=REQUIRED'] : []),
      ...(target.searchParams.get('allowPublicKeyRetrieval') === 'true' ? ['--get-server-public-key'] : []), database], { stdio: ['ignore', 'pipe', 'pipe'] })
    let problem = ''
    child.stderr.setEncoding('utf8').on('data', (text: string) => { problem = (problem + text).slice(-2000) })
    const exited = new Promise<number | null>((done, fail) => {
      child.once('error', error => fail((error as NodeJS.ErrnoException).code === 'ENOENT'
        ? new BackupError(`Không tìm thấy "${command}" để sao lưu. Cài MySQL client 8.4 hoặc đặt MYSQLDUMP_PATH tới tệp mysqldump.`) : error))
      child.once('close', done)
    })
    let tail = ''
    const watch = new Transform({ transform(chunk: Buffer, _encoding, next) { tail = (tail + chunk.subarray(-200).toString('latin1')).slice(-200); next(null, chunk) } })
    // Đợi cả hai xong rồi mới xét lỗi, để không còn ai ghi vào tệp dở khi xóa.
    const [exit, written] = await Promise.allSettled([exited, pipeline(child.stdout, watch, createGzip(), createWriteStream(partial, { flags: 'wx', mode: 0o600, flush: true }))])
    if (exit.status === 'rejected') throw exit.reason
    if (written.status === 'rejected') throw new BackupError(`Không ghi được bản sao lưu vào ${dir}: ${(written.reason as Error).message}`)
    if (exit.value !== 0) throw new BackupError(`Sao lưu database lỗi (mã ${exit.value}): ${problem.trim() || 'mysqldump không báo lý do'}`)
    if (!tail.includes('-- Dump completed')) throw new BackupError('Bản sao lưu bị thiếu phần cuối.')
    await rename(partial, file)
    return file
  } catch (error) {
    await rm(partial, { force: true })
    throw error
  } finally {
    await rm(secrets, { recursive: true, force: true })
  }
}
