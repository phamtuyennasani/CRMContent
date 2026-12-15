import { existsSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import { mysqlUrlFromFields } from '@crm/db'
import type { CrmMode } from './mode.ts'

export interface Env {
  mode: CrmMode
  databaseUrl: string
  encryptionKey: Buffer
  publicUrl: URL
  /** Cookie chỉ gửi qua HTTPS khi PUBLIC_URL là https. */
  secureCookies: boolean
  mediaDir: string
  trustedProxyHops: number
  /** Cho phép nhà cung cấp AI dùng http và địa chỉ nội bộ (máy chủ AI trong mạng LAN). Chỉ áp dụng cho quản trị. */
  aiAllowPrivateNetwork: boolean
  /** Cho phép webhook và danh mục liên kết ở http:// hoặc địa chỉ nội bộ, ví dụ website thử trên máy. */
  siteAllowPrivateNetwork: boolean
  production: boolean
}

export class EnvError extends Error {
  override name = 'EnvError'
  readonly problems: string[]
  constructor(problems: string[]) {
    super(`Cấu hình môi trường chưa đúng:\n${problems.map(problem => `- ${problem}`).join('\n')}`)
    this.problems = problems
  }
}

/** Đọc .env ở thư mục gốc dự án. Biến đã có trong môi trường được giữ nguyên. */
export function loadEnvFile(rootDir: string) {
  process.env.CRM_ROOT_DIR ??= rootDir
  const file = join(rootDir, '.env')
  if (existsSync(file)) process.loadEnvFile(file)
}

export function parseEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const problems: string[] = []
  const production = source.NODE_ENV === 'production'
  const baseDir = source.CRM_ROOT_DIR || process.cwd()

  const mode = source.CRM_MODE?.trim()
  if (mode !== 'single' && mode !== 'company') {
    problems.push(mode ? `CRM_MODE="${mode}" không hợp lệ. Chỉ nhận single hoặc company.` : 'Thiếu CRM_MODE. Đặt single (người dùng cuối) hoặc company (công ty có nhiều khách hàng).')
  }

  // Giữ tương thích với máy chủ đã đặt DATABASE_URL, kể cả khi .env có DB_*.
  let databaseUrl = source.DATABASE_URL?.trim() ?? ''
  if (databaseUrl) {
    const url = URL.parse(databaseUrl)
    if (!url) problems.push('DATABASE_URL không phải địa chỉ hợp lệ.')
    else if (url.protocol !== 'mysql:') problems.push('DATABASE_URL phải bắt đầu bằng mysql://')
    else if (url.pathname.length < 2) problems.push('DATABASE_URL thiếu tên database.')
  } else {
    try { databaseUrl = mysqlUrlFromFields(source) }
    catch (error) { problems.push(error instanceof Error ? error.message : 'Cấu hình DB_* không hợp lệ.') }
  }

  const encoded = source.ENCRYPTION_KEY?.trim() ?? ''
  const encryptionKey = Buffer.from(encoded, 'base64')
  if (encryptionKey.length !== 32 || encryptionKey.toString('base64').replace(/=+$/, '') !== encoded.replace(/=+$/, '')) {
    problems.push(encoded ? 'ENCRYPTION_KEY phải là đúng 32 byte mã hóa base64.' : 'Thiếu ENCRYPTION_KEY (32 byte ngẫu nhiên, mã hóa base64).')
  }

  let publicUrl = new URL('http://localhost:3000')
  const rawPublicUrl = source.PUBLIC_URL?.trim()
  if (!rawPublicUrl) problems.push('Thiếu PUBLIC_URL, ví dụ https://crm.example.com')
  else {
    try {
      publicUrl = new URL(rawPublicUrl)
      if (!['http:', 'https:'].includes(publicUrl.protocol) || publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash || publicUrl.username) {
        problems.push('PUBLIC_URL chỉ gồm giao thức và tên miền, ví dụ https://crm.example.com')
      } else if (production && publicUrl.protocol !== 'https:') {
        problems.push('PUBLIC_URL phải dùng https khi chạy production.')
      }
    } catch { problems.push('PUBLIC_URL không phải địa chỉ hợp lệ.') }
  }

  const rawMedia = source.MEDIA_DIR?.trim() || 'media'
  const mediaDir = isAbsolute(rawMedia) ? rawMedia : resolve(baseDir, rawMedia)

  const hops = Number(source.TRUSTED_PROXY_HOPS?.trim() || '0')
  if (!Number.isInteger(hops) || hops < 0 || hops > 5) problems.push('TRUSTED_PROXY_HOPS phải là số nguyên từ 0 đến 5.')

  const flag = (name: string) => {
    const raw = source[name]?.trim().toLowerCase() || 'false'
    if (!['true', 'false', '1', '0'].includes(raw)) problems.push(`${name} chỉ nhận true hoặc false.`)
    return raw === 'true' || raw === '1'
  }
  const aiAllowPrivateNetwork = flag('AI_ALLOW_PRIVATE_NETWORK')
  const siteAllowPrivateNetwork = flag('WEBHOOK_ALLOW_PRIVATE_NETWORK')

  if (problems.length) throw new EnvError(problems)
  return {
    mode: mode as CrmMode, databaseUrl, encryptionKey, publicUrl, secureCookies: publicUrl.protocol === 'https:',
    mediaDir, trustedProxyHops: hops, aiAllowPrivateNetwork, siteAllowPrivateNetwork, production,
  }
}

let cached: Env | undefined
export function loadEnv(): Env {
  cached ??= parseEnv()
  return cached
}
