'use server'

import { cookies } from 'next/headers'
import { AuthError, changePassword } from '@crm/core'
import { runtime } from '@/server/runtime'
import { getSession, sessionCookieName, sessionCookieOptions } from '@/server/session'

export interface PasswordState {
  error?: string
  done?: boolean
}

export async function changePasswordAction(_previous: PasswordState, form: FormData): Promise<PasswordState> {
  const { env, db } = await runtime()
  const session = await getSession()
  if (!session) return { error: 'Phiên đăng nhập đã hết. Hãy đăng nhập lại.' }
  const current = String(form.get('current') ?? '')
  const next = String(form.get('next') ?? '')
  if (next !== String(form.get('confirm') ?? '')) return { error: 'Hai lần nhập mật khẩu mới không khớp.' }
  try {
    const renewed = await changePassword(db, session, current, next)
    ;(await cookies()).set(sessionCookieName(env), renewed.token, sessionCookieOptions(env, renewed.cookieMaxAgeSeconds))
    return { done: true }
  } catch (error) {
    if (error instanceof AuthError) return { error: error.message }
    throw error
  }
}
