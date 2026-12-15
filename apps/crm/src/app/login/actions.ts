'use server'

import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { AuthError, login, logout } from '@crm/core'
import { runtime } from '@/server/runtime'
import { clientIp, sessionCookieName, sessionCookieOptions } from '@/server/session'

export interface LoginState {
  error?: string
  username?: string
}

function waitText(seconds: number) {
  return seconds >= 90 ? `${Math.ceil(seconds / 60)} phút` : `${seconds} giây`
}

export async function loginAction(_previous: LoginState, form: FormData): Promise<LoginState> {
  const { env, db } = await runtime()
  const store = await cookies()
  const name = sessionCookieName(env)
  const username = String(form.get('username') ?? '')
  try {
    const session = await login(db, env.mode, {
      username, password: String(form.get('password') ?? ''), remember: form.get('remember') === 'on',
      ip: await clientIp(), previousToken: store.get(name)?.value,
    })
    store.set(name, session.token, sessionCookieOptions(env, session.cookieMaxAgeSeconds))
  } catch (error) {
    if (!(error instanceof AuthError)) throw error
    const message = error.retryAfterSeconds && error.code !== 'busy'
      ? `${error.message} Thử lại sau ${waitText(error.retryAfterSeconds)}.` : error.message
    return { error: message, username }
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
