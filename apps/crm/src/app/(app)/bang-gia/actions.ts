'use server'

import { revalidatePath } from 'next/cache'
import { addPrice, deletePrices, routes, setCreditPrice, UserError } from '@crm/core'
import { requirePage } from '@/server/session'
import { runtime } from '@/server/runtime'
import { actionError } from '@/server/providers'
import { decimal } from '@/components/providers/format'
import type { Result } from '@/components/providers/use-operation'

export async function savePrice(form: FormData): Promise<Result<string>> {
  const { env } = await requirePage('pricing')
  const { db } = await runtime()
  const value = (key: string) => String(form.get(key) ?? '').trim()
  try {
    const mode = value('mode')
    const currency = value('currency')
    if (mode !== 'split' && mode !== 'total' && mode !== 'image') throw new UserError('invalid_input', 'Chọn cách tính giá.')
    if (currency !== 'VND' && currency !== 'USD') throw new UserError('invalid_input', 'Đơn vị tiền là VND hoặc USD.')
    const id = await addPrice(db, env.mode, {
      modelCode: value('model'), mode, currency, effectiveAt: new Date(value('effectiveAt') + '+07:00'),
      inputPrice: decimal(value('inputPrice')), outputPrice: decimal(value('outputPrice')),
      totalPrice: decimal(value('totalPrice')), imagePrice: decimal(value('imagePrice')),
      sourceUrl: value('sourceUrl'), usdToVnd: decimal(value('rate')),
    })
    revalidatePath(routes.pricing)
    revalidatePath(routes.providers)
    return { value: id }
  } catch (error) {
    return { error: actionError(error) }
  }
}

/** null: bỏ giá, model không còn dùng được với gói Credit. */
export async function saveCreditPrice(model: string, value: string | null): Promise<Result<true>> {
  const { env } = await requirePage('pricing')
  const { db } = await runtime()
  try {
    await setCreditPrice(db, env.mode, model, value)
    revalidatePath(routes.pricing)
    revalidatePath(routes.providers)
    return { value: true }
  } catch (error) {
    return { error: actionError(error) }
  }
}

export async function removePrices(ids: string[]): Promise<Result<number>> {
  const { env } = await requirePage('pricing')
  const { db } = await runtime()
  try {
    if (!ids.length || ids.length > 500) throw new UserError('invalid_input', 'Chọn từ 1 đến 500 phiên bản giá mỗi lần xóa.')
    const count = await deletePrices(db, env.mode, ids)
    revalidatePath(routes.pricing)
    revalidatePath(routes.providers)
    return { value: count }
  } catch (error) {
    return { error: actionError(error) }
  }
}
