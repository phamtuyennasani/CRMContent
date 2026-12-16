import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import type { OtpPurpose } from './mail.ts'

/** Mã 8 chữ số gửi qua email: đăng nhập trên thiết bị mới, đổi email và đặt lại mật khẩu. */

export const otpLifetimeMs = 10 * 60_000
export const otpResendMs = 60_000
/** Số lần nhập sai tối đa cho một mã. */
export const otpMaxAttempts = 5
export const trustedDeviceMaxAgeSeconds = 30 * 24 * 60 * 60

export const createOtp = () => randomInt(0, 100_000_000).toString().padStart(8, '0')
export const otpPattern = /^\d{8}$/

/** HMAC bằng ENCRYPTION_KEY: chỉ đọc được database thì vẫn không dò ra mã 8 số. */
export function otpHash(key: Buffer, challengeId: string, purpose: OtpPurpose, code: string): string {
  return createHmac('sha256', key).update(JSON.stringify([challengeId, purpose, code])).digest('hex')
}

export function otpMatches(stored: string | null | undefined, expected: string): boolean {
  if (!stored || !/^[a-f0-9]{64}$/.test(stored) || !/^[a-f0-9]{64}$/.test(expected)) return false
  return timingSafeEqual(Buffer.from(stored, 'hex'), Buffer.from(expected, 'hex'))
}

/** q***@example.com */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@')
  return at > 0 ? `${email.slice(0, 1)}***${email.slice(at)}` : '***'
}

/** Tên gợi nhớ của thiết bị tin cậy, lấy từ User-Agent. */
export function deviceLabel(userAgent: string | null | undefined): string {
  const agent = userAgent ?? ''
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\/|Opera/.test(agent) ? 'Opera' : /Firefox\//.test(agent) ? 'Firefox'
    : /Chrome\//.test(agent) ? 'Chrome' : /Safari\//.test(agent) ? 'Safari' : null
  const system = /Windows/.test(agent) ? 'Windows' : /Mac OS X|Macintosh/.test(agent) ? 'macOS' : /Android/.test(agent) ? 'Android'
    : /iPhone|iPad/.test(agent) ? 'iOS' : /Linux/.test(agent) ? 'Linux' : null
  if (browser && system) return `${browser} trên ${system}`
  return browser ?? system ?? 'Thiết bị không rõ'
}

/** Thông tin bước nhập mã gửi cho giao diện. */
export interface OtpChallengeInfo {
  challengeId: string
  /** Email đã che, ví dụ q***@example.com. */
  emailHint: string
  expiresInSeconds: number
  resendAfterSeconds: number
}

export function challengeInfo(challengeId: string, email: string, expiresAt: Date, lastSentAt: Date, now: Date): OtpChallengeInfo {
  return {
    challengeId, emailHint: maskEmail(email),
    expiresInSeconds: Math.max(0, Math.floor((expiresAt.getTime() - now.getTime()) / 1000)),
    resendAfterSeconds: Math.max(0, Math.ceil((lastSentAt.getTime() + otpResendMs - now.getTime()) / 1000)),
  }
}
