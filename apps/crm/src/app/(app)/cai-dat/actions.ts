'use server'

import { revalidatePath } from 'next/cache'
import {
  UserError, confirmPassword, readRuntimeSettings, retentionImpact, routes, saveOperations, saveRetention,
  saveKeywordSettings, type KeywordSettingsInput, saveNotificationSettings, sendTestNotice, type NotificationInput,
  saveSmtpSettings, testSmtpSettings, type OperationsInput, type RetentionImpact, type RetentionInput, type SmtpInput,
} from '@crm/core'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'
import { formError } from '@/server/settings'

type Change =
  | { tab: 'operations', input: OperationsInput }
  | { tab: 'retention', input: RetentionInput }
  | { tab: 'smtp', input: SmtpInput }
  | { tab: 'keywords', input: KeywordSettingsInput }
  | { tab: 'notifications', input: NotificationInput }

export async function saveSettings(change: Change, password: string, confirmDeletion: boolean) {
  const { session, env } = await requirePage('settings')
  const { db } = await runtime()
  try {
    const confirmed = await confirmPassword(db, session, password)
    switch (change.tab) {
      case 'keywords':
        await saveKeywordSettings(db, env.mode, env.encryptionKey, confirmed, change.input)
        revalidatePath(routes.keywords)
        break
      case 'operations':
        await saveOperations(db, env.mode, confirmed, change.input, env.encryptionKey)
        break
      case 'retention':
        await saveRetention(db, env.mode, confirmed, { ...change.input, confirmDeletion: confirmDeletion === true })
        break
      case 'smtp':
        await saveSmtpSettings(db, env.encryptionKey, confirmed, change.input)
        break
      case 'notifications':
        await saveNotificationSettings(db, confirmed, change.input)
        break
      default:
        throw new UserError('invalid_input', 'Mục cài đặt không hợp lệ.')
    }
  } catch (error) {
    if (error instanceof UserError && error.code === 'confirm_required') {
      return { error: error.message, impact: error.details as RetentionImpact }
    }
    return formError(error)
  }
  revalidatePath(routes.settings, 'layout')
  return { done: true as const }
}

export async function previewCleanup(articleRetentionDays: number, deliveryRetentionDays: number) {
  const { env } = await requirePage('settings')
  const { db } = await runtime()
  const { limits } = await readRuntimeSettings(db, env.mode)
  const values = { articleRetentionDays, deliveryRetentionDays }
  for (const key of ['articleRetentionDays', 'deliveryRetentionDays'] as const) {
    if (!Number.isInteger(values[key]) || values[key] < limits[key].min || values[key] > limits[key].max) return null
  }
  return retentionImpact(db, values)
}

export async function testConnection(revision: number) {
  const { env } = await requirePage('settings')
  const { db } = await runtime()
  try {
    await testSmtpSettings(db, env.encryptionKey, { revision })
    return { testedAt: new Date() }
  } catch (error) {
    return formError(error)
  }
}

export async function sendTestEmail() {
  const { env } = await requirePage('settings')
  const { db } = await runtime()
  try {
    return { recipients: await sendTestNotice({ db, encryptionKey: env.encryptionKey, publicUrl: env.publicUrl.origin }) }
  } catch (error) {
    return formError(error)
  }
}
