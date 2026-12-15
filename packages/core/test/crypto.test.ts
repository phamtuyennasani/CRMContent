import { expect, test } from 'vitest'
import { digest, hashPassword, issueToken, safeEqual, seal, tokenPattern, unseal, verifyPassword } from '../src/crypto.ts'
import legacy from './legacy-fixture.json' with { type: 'json' }

// Fixture được tạo bằng chính mã của hệ thống cũ (node_service/src/security.ts).
const legacyKey = Buffer.from(legacy.key, 'base64')

test('đọc được mật khẩu đã băm bởi hệ thống cũ', async () => {
  expect(await verifyPassword(legacy.password, legacy.hash)).toBe(true)
  expect(await verifyPassword('sai-mat-khau-roi', legacy.hash)).toBe(false)
})

test('giải mã được dữ liệu mã hóa bởi hệ thống cũ', () => {
  expect(unseal(legacy.sealed, legacyKey)).toBe(legacy.plain)
  expect(() => unseal(legacy.sealed, Buffer.alloc(32, 1))).toThrow()
})

test('mã hóa và băm mới vẫn cùng định dạng', async () => {
  const sealed = seal('xin chào', legacyKey)
  expect(sealed.split('.')).toHaveLength(3)
  expect(unseal(sealed, legacyKey)).toBe('xin chào')
  const hash = await hashPassword('mot-mat-khau-dai')
  expect(hash).toMatch(/^[A-Za-z0-9_-]{32}\.[A-Za-z0-9_-]{86}$/)
  expect(await verifyPassword('mot-mat-khau-dai', hash)).toBe(true)
})

test('từ chối mã băm sai định dạng mà không chạy scrypt', async () => {
  expect(await verifyPassword('abc', '')).toBe(false)
  expect(await verifyPassword('abc', 'a.b')).toBe(false)
  expect(await verifyPassword('x'.repeat(257), legacy.hash)).toBe(false)
})

test('token và so sánh', () => {
  expect(issueToken()).toMatch(tokenPattern)
  expect(digest('abc')).toHaveLength(64)
  expect(safeEqual('abc', 'abc')).toBe(true)
  expect(safeEqual('abc', 'abd')).toBe(false)
  expect(safeEqual('abc', 'ab')).toBe(false)
})
