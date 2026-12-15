import { createCipheriv, createDecipheriv, createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

// Cùng định dạng với hệ thống cũ, để dữ liệu chuyển sang vẫn đọc được.
const derive = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>

export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export const issueToken = () => randomBytes(32).toString('base64url')
export const tokenPattern = /^[A-Za-z0-9_-]{43}$/

/** AES-256-GCM, dạng "nonce.tag.cipher" base64url. */
export function seal(value: string, key: Buffer): string {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return [nonce, cipher.getAuthTag(), encrypted].map(part => part.toString('base64url')).join('.')
}

export function unseal(value: string, key: Buffer): string {
  const parts = value.split('.').map(part => Buffer.from(part, 'base64url'))
  if (parts.length !== 3) throw new Error('Malformed encrypted value')
  const [nonce, tag, encrypted] = parts as [Buffer, Buffer, Buffer]
  const decipher = createDecipheriv('aes-256-gcm', key, nonce)
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
}

export async function hashPassword(password: string): Promise<string> {
  if (password.length > 256) throw new Error('Password exceeds the supported length')
  const salt = randomBytes(24)
  const hash = await derive(password, salt, 64)
  return [salt, hash].map(part => part.toString('base64url')).join('.')
}

export async function verifyPassword(password: string, value: string): Promise<boolean> {
  // Từ chối dữ liệu lạ trước khi chạy scrypt: muối 24 byte, khóa 64 byte.
  if (password.length > 256 || !/^[A-Za-z0-9_-]{32}\.[A-Za-z0-9_-]{86}$/.test(value)) return false
  const [salt, expected] = value.split('.').map(part => Buffer.from(part, 'base64url')) as [Buffer, Buffer]
  if (salt.length !== 24 || expected.length !== 64 ||
      `${salt.toString('base64url')}.${expected.toString('base64url')}` !== value) return false
  const entered = await derive(password, salt, expected.length)
  return timingSafeEqual(entered, expected)
}

export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}
