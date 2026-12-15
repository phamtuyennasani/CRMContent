'use server'

import { cookies, headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { AuthError, login, logout, resendLoginOtp, verifyLoginOtp, type AuthContext, type OtpChallengeInfo } from '@crm/core'
import { runtime } from '@/server/runtime'
import { clientIp, deviceCookieName, deviceCookieOptions, sessionCookieName, sessionCookieOptions } from '@/server/session'

export interface LoginState {
  error?: string
  username?: string
  /** Bước 2: nhập mã gửi qua email. */
  otp?: OtpChallengeInfo
  /** Tăng mỗi lần máy chủ trả bước nhập mã, để giao diện tính lại đồng hồ đếm ngược. */
  issued?: number
}

function waitText(seconds: number) {
  return seconds >= 90 ? `${Math.ceil(seconds / 60)} phút` : `${seconds} giây`
}

function errorText(error: AuthError) {
  return error.retryAfterSeconds && error.code !== 'busy' ? `${error.message} Thử lại sau ${waitText(error.retryAfterSeconds)}.` : error.message
}

async function authContext(): Promise<AuthContext> {
  const { env, db } = await runtime()
  return { db, mode: env.mode, encryptionKey: env.encryptionKey }
}

/** Một form cho cả hai bước: intent là password, otp, resend hoặc restart ("Đổi tài khoản"). */
export async function loginAction(previous: LoginState, form: FormData): Promise<LoginState> {
  const { env } = await runtime()
  const ctx = await authContext()
  const store = await cookies()
  const intent = String(form.get('intent') ?? 'password')
  if (intent === 'restart') return { username: previous.username ?? '' }

  if (intent === 'otp' || intent === 'resend') {
    const challengeId = previous.otp?.challengeId ?? ''
    try {
      if (intent === 'resend') {
        const otp = await resendLoginOtp(ctx, { challengeId })
        return { ...previous, error: undefined, otp, issued: (previous.issued ?? 0) + 1 }
      }
      const result = await verifyLoginOtp(ctx, {
        challengeId, code: String(form.get('code') ?? ''), trustDevice: form.get('trust') === 'on', ip: await clientIp(),
      })
      store.set(sessionCookieName(env), result.session.token, sessionCookieOptions(env, result.session.cookieMaxAgeSeconds))
      if (result.device) store.set(deviceCookieName(env), result.device.token, deviceCookieOptions(env, result.device.maxAgeSeconds))
    } catch (error) {
      if (!(error instanceof AuthError)) throw error
      // Mã hết hiệu lực hẳn (hết hạn, sai quá số lần, tài khoản vừa đổi) thì quay về bước mật khẩu.
      const restart = ['otp_expired', 'account_disabled', 'account_not_allowed'].includes(error.code)
        || (error.code === 'too_many_attempts' && !error.retryAfterSeconds)
      return restart ? { error: errorText(error), username: previous.username ?? '' } : { ...previous, error: errorText(error) }
    }
    redirect('/')
  }

  const username = String(form.get('username') ?? '')
  try {
    const result = await login(ctx, {
      username, password: String(form.get('password') ?? ''), remember: form.get('remember') === 'on',
      ip: await clientIp(), previousToken: store.get(sessionCookieName(env))?.value,
      deviceToken: store.get(deviceCookieName(env))?.value, userAgent: (await headers()).get('user-agent') ?? undefined,
    })
    if (result.kind === 'otp') return { username, otp: result.challenge, issued: (previous.issued ?? 0) + 1 }
    store.set(sessionCookieName(env), result.session.token, sessionCookieOptions(env, result.session.cookieMaxAgeSeconds))
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
    return { error: errorText(error), username }
  }
  redirect('/')
}

export async function logoutAction() {
  const { env, db } = await runtime()
  const store = await cookies()
  await logout(db, store.get(sessionCookieName(env))?.value)
  store.delete(sessionCookieName(env))
  redirect('/login')
}
