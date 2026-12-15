import { resolve } from 'node:path'
import { expect, test } from 'vitest'
import { EnvError, parseEnv } from '../src/env.ts'

const valid = {
  CRM_MODE: 'single', DATABASE_URL: 'mysql://u:p@127.0.0.1:3306/crm',
  ENCRYPTION_KEY: Buffer.alloc(32, 3).toString('base64'), PUBLIC_URL: 'http://localhost:3000', CRM_ROOT_DIR: '/srv/crm',
}
const problems = (source: Record<string, string | undefined>) => {
  try { parseEnv(source); return [] } catch (error) { return (error as EnvError).problems }
}

test('cấu hình hợp lệ', () => {
  const env = parseEnv(valid)
  expect(env.mode).toBe('single')
  expect(env.encryptionKey).toHaveLength(32)
  expect(env.secureCookies).toBe(false)
  expect(env.mediaDir).toBe(resolve(valid.CRM_ROOT_DIR, 'media'))
  expect(env.trustedProxyHops).toBe(0)
})

const flyenv = {
  ...valid, DATABASE_URL: '', DB_CONNECTION: 'mysql', DB_HOST: '127.0.0.1', DB_PORT: '3306',
  DB_DATABASE: 'crm_dev', DB_USERNAME: 'crmcontent', DB_PASSWORD: ' pass:%40@#/? & tiếng Việt ',
}

test('ghép DB_* thành kết nối FlyEnv, giữ nguyên mật khẩu và mã hóa ký tự đặc biệt', () => {
  const url = new URL(parseEnv(flyenv).databaseUrl)
  expect(url.host).toBe('127.0.0.1:3306')
  expect(url.pathname).toBe('/crm_dev')
  expect(url.username).toBe('crmcontent')
  expect(decodeURIComponent(url.password)).toBe(flyenv.DB_PASSWORD)
  expect(url.searchParams.get('allowPublicKeyRetrieval')).toBe('true')
  expect(url.hash).toBe('')
})

test('DB_* cho phép mật khẩu trống, mặc định MySQL nội bộ và nhận cổng riêng', () => {
  const defaults = { ...valid, DATABASE_URL: undefined, DB_DATABASE: 'crm_dev', DB_USERNAME: 'root' }
  expect(parseEnv(defaults).databaseUrl).toBe('mysql://root@127.0.0.1:3306/crm_dev?allowPublicKeyRetrieval=true')
  const remote = new URL(parseEnv({ ...defaults, DB_HOST: 'db.example', DB_PORT: '3307', DB_PASSWORD: '' }).databaseUrl)
  expect(remote.host).toBe('db.example:3307')
  expect(remote.searchParams.has('allowPublicKeyRetrieval')).toBe(false)
  expect(new URL(parseEnv({ ...defaults, DB_HOST: '::1' }).databaseUrl).hostname).toBe('[::1]')
})

test('ưu tiên DATABASE_URL có sẵn để không đổi kết nối khi nâng cấp', () => {
  const url = 'mysql://u:p@db.example:3309/crm?connectTimeout=20000'
  expect(parseEnv({ ...flyenv, DATABASE_URL: url }).databaseUrl).toBe(url)
  expect(problems({ ...flyenv, DATABASE_URL: 'sai' })[0]).toMatch(/DATABASE_URL/)
})

test.each([
  ['DB_CONNECTION', 'sqlite'], ['DB_HOST', 'localhost:3306'], ['DB_HOST', 'wrong?ssl=false'],
  ['DB_PORT', '0'], ['DB_PORT', '65536'], ['DB_PORT', 'a'], ['DB_DATABASE', ''], ['DB_USERNAME', ''],
])('báo tên trường sai %s và không để lộ mật khẩu', (key, value) => {
  const error = problems({ ...flyenv, [key]: value }).join(' ')
  expect(error).toContain(key)
  expect(error).not.toContain(flyenv.DB_PASSWORD)
})

test('báo đủ mọi lỗi cùng lúc, không lộ giá trị khóa', () => {
  const list = problems({ CRM_MODE: 'partner', DATABASE_URL: 'postgres://x/y', ENCRYPTION_KEY: 'bi-mat-ngan', PUBLIC_URL: 'crm.vn' })
  expect(list).toHaveLength(4)
  expect(list[0]).toMatch(/single hoặc company/)
  expect(list.join(' ')).not.toContain('bi-mat-ngan')
})

test('thiếu CRM_MODE thì không tự đoán', () => {
  expect(problems({ ...valid, CRM_MODE: undefined })[0]).toMatch(/Thiếu CRM_MODE/)
})

test('production bắt buộc https', () => {
  expect(problems({ ...valid, NODE_ENV: 'production' })).toEqual(['PUBLIC_URL phải dùng https khi chạy production.'])
  expect(parseEnv({ ...valid, NODE_ENV: 'production', PUBLIC_URL: 'https://crm.example.com' }).secureCookies).toBe(true)
})

test('PUBLIC_URL không có đường dẫn, TRUSTED_PROXY_HOPS trong giới hạn', () => {
  expect(problems({ ...valid, PUBLIC_URL: 'https://crm.example.com/app' })).toHaveLength(1)
  expect(problems({ ...valid, TRUSTED_PROXY_HOPS: '9' })).toHaveLength(1)
  expect(parseEnv({ ...valid, MEDIA_DIR: '/data/anh' }).mediaDir).toBe('/data/anh')
})
