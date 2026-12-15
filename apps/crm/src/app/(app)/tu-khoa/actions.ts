'use server'

import { revalidatePath } from 'next/cache'
import { cancelKeywordAnalysis, createKeywordAnalysis, UserError, type KeywordInput } from '@crm/core'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'

async function context() {
  const { env, session } = await requirePage('keywords')
  const { db } = await runtime()
  return { db, actor: { mode: env.mode, role: session.role } }
}

export async function analyze(data: KeywordInput) {
  const { db, actor } = await context()
  try {
    const result = await createKeywordAnalysis(db, actor, data)
    revalidatePath('/tu-khoa')
    return result
  } catch (e) {
    if (e instanceof UserError) return { error: e.message }
    throw e
  }
}

export async function cancel(id: string) {
  const { db, actor } = await context()
  try {
    await cancelKeywordAnalysis(db, actor, id)
    revalidatePath('/tu-khoa')
    return { error: '' }
  } catch (e) {
    if (e instanceof UserError) return { error: e.message }
    throw e
  }
}
