import { isIPv6 } from 'node:net'

type DatabaseKey = 'DB_DATABASE' | 'DB_TEST_DATABASE' | 'DB_TYPES_DATABASE'

/** Dùng chung máy chủ nhưng tách tài khoản công cụ khỏi tài khoản CRM. */
export function mysqlUrlFromFields(env: NodeJS.ProcessEnv, databaseKey: DatabaseKey = 'DB_DATABASE'): string {
  const driver = env.DB_CONNECTION?.trim() || 'mysql'
  if (driver !== 'mysql') throw new Error('DB_CONNECTION chỉ hỗ trợ mysql.')

  const host = env.DB_HOST?.trim() || '127.0.0.1'
  const ipv6 = host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
  const server = isIPv6(ipv6) ? '[' + ipv6 + ']' : host
  if (!isIPv6(ipv6) && !/^[a-z0-9_.-]+$/i.test(host)) {
    throw new Error('DB_HOST chỉ gồm địa chỉ IP hoặc tên máy chủ. Điền cổng ở DB_PORT.')
  }
  const port = env.DB_PORT?.trim() || '3306'
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('DB_PORT phải là số nguyên từ 1 đến 65535.')
  }

  const database = env[databaseKey]?.trim()
  if (!database) throw new Error('Thiếu ' + databaseKey + '.')
  if (/[./\\\0]/.test(database)) throw new Error(databaseKey + ' chứa ký tự không hợp lệ.')
  const prefix = databaseKey === 'DB_DATABASE' ? 'DB_' : 'DB_TOOLS_'
  const user = env[prefix + 'USERNAME']?.trim()
  if (!user) throw new Error('Thiếu ' + prefix + 'USERNAME.')
  const password = env[prefix + 'PASSWORD'] ?? ''

  // mysql2 giải mã từng thành phần URL. Mật khẩu trong .env là văn bản gốc, kể cả dấu % và @.
  const url = new URL('mysql://' + server + ':' + port)
  url.username = encodeURIComponent(user)
  url.password = encodeURIComponent(password)
  url.pathname = '/' + encodeURIComponent(database)
  if (['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname.toLowerCase())) {
    url.searchParams.set('allowPublicKeyRetrieval', 'true')
  }
  return url.toString()
}
