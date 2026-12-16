'use server'

import { revalidatePath } from 'next/cache'
import {
  deleteConnection, previewConnection, replaceConnection, routes, saveConnection, saveCustomerResearchKeys, setDefaultConnection,
  testConnection, UserError,
} from '@crm/core'
import { aiContext } from '@/server/ai'
import { field, formError, planOwner } from '@/server/customers'
import { runtime } from '@/server/runtime'

export async function connectionAction(id: string | null, data: FormData) {
  const { mode, actorId, customerId } = await planOwner()
  const ctx = await aiContext()
  const connection = { baseUrl: field(data, 'baseUrl'), apiKey: field(data, 'apiKey') }
  try {
    if (!data.has('model')) return { models: await previewConnection(ctx, mode, actorId, connection) }
    const purpose = field(data, 'purpose')
    if (purpose !== 'text' && purpose !== 'image') throw new UserError('invalid_input', 'Chọn loại model.')
    const input = {
      ...connection, purpose, name: field(data, 'name'), model: field(data, 'model'), imageSize: field(data, 'imageSize'),
    } as const
    if (id) await replaceConnection(ctx, mode, customerId, actorId, id, input)
    else await saveConnection(ctx, mode, customerId, actorId, input)
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.plan)
  revalidatePath(routes.websites, 'layout')
  return {}
}

/** Lưu hoặc xóa key Tavily/Brave riêng của khách. */
export async function researchKeysAction(input: { tavily?: string, brave?: string, clear?: ('tavily' | 'brave')[] }) {
  const { mode, customerId } = await planOwner()
  const { db, env } = await runtime()
  try {
    const clear = Array.isArray(input?.clear) ? input.clear.filter(name => name === 'tavily' || name === 'brave') : []
    await saveCustomerResearchKeys(db, mode, env.encryptionKey, customerId, {
      ...(typeof input?.tavily === 'string' ? { tavily: input.tavily } : {}), ...(typeof input?.brave === 'string' ? { brave: input.brave } : {}), clear,
    })
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.plan)
  return {}
}

export async function defaultAction(id: string) {
  const { customerId } = await planOwner()
  const { db } = await runtime()
  try {
    await setDefaultConnection(db, customerId, id)
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.plan)
  return {}
}

export async function removeAction(id: string) {
  const { customerId } = await planOwner()
  const { db } = await runtime()
  try {
    await deleteConnection(db, customerId, id)
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.plan)
  revalidatePath(routes.websites, 'layout')
  return {}
}

export async function testAction(id: string, data: FormData) {
  const { mode, actorId, customerId } = await planOwner()
  try {
    const result = await testConnection(await aiContext(), mode, customerId, actorId, id, { confirmCharge: data.has('confirm') })
    return { message: `Kết nối thành công · ${result.latencyMs.toLocaleString('vi-VN')} ms` }
  } catch (error) {
    return formError(error)
  }
}
