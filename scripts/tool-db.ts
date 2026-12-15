import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { mysqlUrlFromFields } from '../packages/db/src/config.ts'
import { sandboxUrl, start } from './sandbox.ts'

const envFile = resolve(import.meta.dirname, '..', '.env')

/** Chỉ đọc cấu hình cần cho công cụ, không truyền tài khoản quản trị CRM vào test. */
export async function toolDatabase(kind: 'test' | 'types') {
  const local = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}
  const env = { ...local, ...process.env }
  const urlKey = kind === 'test' ? 'TEST_DATABASE_URL' : 'DB_TYPES_URL'
  const databaseKey = kind === 'test' ? 'DB_TEST_DATABASE' : 'DB_TYPES_DATABASE'
  const override = env[urlKey]?.trim()
  const key = override ? urlKey : databaseKey
  const configured = override || (env[databaseKey]?.trim() && mysqlUrlFromFields(env, databaseKey))
  const url = URL.parse(configured || sandboxUrl('crm_' + kind))
  if (!url) throw new Error(urlKey + ' không phải địa chỉ hợp lệ.')
  const name = decodeURIComponent(url.pathname.slice(1))
  if (url.protocol !== 'mysql:' || !/^[a-z0-9_]+$/i.test(name) || !name.toLowerCase().endsWith('_' + kind)) {
    throw new Error(`${key} phải dùng database MySQL riêng có tên kết thúc bằng _${kind}.`)
  }
  // Bảo vệ cả hai tên nếu máy triển khai còn đặt DATABASE_URL bên cạnh DB_DATABASE.
  const main = env.DATABASE_URL?.trim()
  const mainUrl = main ? URL.parse(main) : null
  if (main && !mainUrl) throw new Error('DATABASE_URL không phải địa chỉ hợp lệ.')
  const protectedNames = [env.DB_DATABASE?.trim(), mainUrl && decodeURIComponent(mainUrl.pathname.slice(1))]
  if (protectedNames.some(value => value?.toLowerCase() === name.toLowerCase())) {
    throw new Error(`${key} trùng tên database CRM. Dừng để bảo vệ dữ liệu.`)
  }
  if (!configured) await start()
  return { url: url.toString(), name }
}
