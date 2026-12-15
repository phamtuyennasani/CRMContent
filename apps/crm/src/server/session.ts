import 'server-only'
import { cache } from 'react'
import { cookies, headers } from 'next/headers'
import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { canUse, featureLabel, readSession, type Env, type Feature, type SessionUser } from '@crm/core'
import { runtime } from './runtime'

export const sessionCookieName = (env: Env) => env.secureCookies ? '__Host-crm_session' : 'crm_session'

export function sessionCookieOptions(env: Env, maxAge?: number) {
  return { httpOnly: true, secure: env.secureCookies, sameSite: 'lax' as const, path: '/', ...(maxAge ? { maxAge } : {}) }
}

/** Cookie thiết bị tin cậy: còn hạn thì đăng nhập không hỏi mã qua email. */
export const deviceCookieName = (env: Env) => env.secureCookies ? '__Host-crm_device' : 'crm_device'
export const deviceCookieOptions = (env: Env, maxAge: number) => sessionCookieOptions(env, maxAge)

/** Phiên của request hiện tại. Gọi nhiều lần trong một request chỉ đọc database một lần. */
export const getSession = cache(async (): Promise<SessionUser | null> => {
  const { env, db } = await runtime()
  const store = await cookies()
  return readSession(db, env.mode, store.get(sessionCookieName(env))?.value)
})

export interface PageContext { session: SessionUser, env: Env }

/** Mọi trang trong CRM gọi hàm này. Chưa đăng nhập thì về trang đăng nhập; chức năng không có trong chế độ hiện tại thì 404. */
export async function requirePage(feature: Feature): Promise<PageContext> {
  const { env } = await runtime()
  const session = await getSession()
  if (!session) redirect('/login')
  if (!canUse(env.mode, session.role, feature)) notFound()
  return { session, env }
}

/**
 * IP của người dùng. Không có proxy (TRUSTED_PROXY_HOPS=0) thì Next tự điền địa chỉ kết nối,
 * nhưng trình duyệt có thể gửi sẵn X-Forwarded-For giả. Production nên đặt CRM sau một proxy.
 */
export async function clientIp(): Promise<string> {
  const { env } = await runtime()
  const list = ((await headers()).get('x-forwarded-for') ?? '').split(',').map(part => part.trim()).filter(Boolean)
  return list[list.length - Math.max(env.trustedProxyHops, 1)] ?? 'unknown'
}

/** Tiêu đề tab theo chế độ chạy. Chức năng không có trong chế độ này thì không lộ tên trang. */
export function featureMetadata(feature: Feature) {
  return async (): Promise<Metadata> => {
    const { env } = await runtime()
    const session = await getSession()
    if (!session) return { title: 'Đăng nhập' }
    return { title: canUse(env.mode, session.role, feature) ? featureLabel(env.mode, feature) : 'Không tìm thấy trang' }
  }
}
