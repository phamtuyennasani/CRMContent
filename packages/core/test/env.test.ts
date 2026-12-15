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
  expect(env.mediaDir).toBe('/srv/crm/media')
  expect(env.trustedProxyHops).toBe(0)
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
