'use server'

import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import {
  changePassword, confirmPassword, removeTrustedDevices, routes, startEmailChange, updateDisplayName, verifyEmailChange,
  type Env, type NewSession, type VerifyEmailInput,
} from '@crm/core'
import { runtime } from '@/server/runtime'
import { deviceCookieName, requirePage, sessionCookieName, sessionCookieOptions } from '@/server/session'
import { formError } from '@/server/settings'

async function renewSession(env: Env, renewed: NewSession) {
  const store = await cookies()
  store.set(sessionCookieName(env), renewed.token, sessionCookieOptions(env, renewed.cookieMaxAgeSeconds))
  store.delete(deviceCookieName(env))
  revalidatePath(routes.account)
}

export async function changePasswordAction(form: FormData) {
  const { env, session } = await requirePage('account')
  const { db } = await runtime()
  const current = String(form.get('current') ?? '')
  const next = String(form.get('next') ?? '')
  if (next !== String(form.get('confirm') ?? '')) return { error: 'Hai lần nhập mật khẩu mới không khớp.' }
  try {
    await renewSession(env, await changePassword(db, session, current, next))
    return { done: true as const }
  } catch (error) {
    return formError(error)
  }
}

export async function saveName(name: string, password: string) {
  const { session } = await requirePage('account')
  const { db } = await runtime()
  try {
    await confirmPassword(db, session, password)
    const displayName = await updateDisplayName(db, session, name)
    revalidatePath('/', 'layout')
    return { done: true as const, displayName }
  } catch (error) {
    return formError(error)
  }
}

export async function requestEmailChange(email: string, password: string) {
  const { env, session } = await requirePage('account')
  const { db } = await runtime()
  try {
    const confirmed = await confirmPassword(db, session, password)
    const challenge = await startEmailChange({ db, mode: env.mode, encryptionKey: env.encryptionKey }, session, confirmed, { email })
    return { challenge }
  } catch (error) {
    return formError(error)
  }
}

export async function confirmEmailChange(input: VerifyEmailInput) {
  const { env, session } = await requirePage('account')
  const { db } = await runtime()
  try {
    const renewed = await verifyEmailChange({ db, mode: env.mode, encryptionKey: env.encryptionKey }, session, input)
    await renewSession(env, renewed)
    return { done: true as const }
  } catch (error) {
    return formError(error)
  }
}

export async function removeDevice(which: string, password: string) {
  const { session } = await requirePage('account')
  const { db } = await runtime()
  try {
    await confirmPassword(db, session, password)
    const removed = await removeTrustedDevices(db, session, which)
    if (!removed) return { error: 'Thiết bị không còn trong danh sách tin cậy của bạn.' }
    revalidatePath(routes.account)
    revalidatePath('/cai-dat/thiet-bi')
    return { done: true as const }
  } catch (error) {
    return formError(error)
  }
}
