'use server'

import { revalidatePath } from 'next/cache'
import { deletePackage, routes, savePackage, UserError, type PackageContent } from '@crm/core'
import { field, formError } from '@/server/customers'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'

function integerField(data: FormData, name: string) {
  const value = field(data, name)
  return /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(value) ? Number(value.replaceAll('.', '')) : NaN
}

function packageInput(data: FormData): PackageContent {
  const integer = (name: string) => integerField(data, name)
  const optional = (name: string) => field(data, name) ? integer(name) : null
  const base = { name: field(data, 'name'), days: integer('days'), quantity: integer('quantity'), dailyLimit: optional('daily'), maxLength: optional('maxLength'), priceVnd: optional('price') }
  const kind = field(data, 'kind')
  if (kind === 'credits') return { kind, ...base, creditValueVnd: integer('value') }
  if (kind === 'articles') return { kind, ...base, imageLimit: integer('images'), models: data.getAll('models').map(String), imageModels: data.getAll('imageModels').map(String) }
  throw new UserError('invalid_input', 'Chọn loại gói.')
}

export async function savePackageAction(id: string | null, data: FormData) {
  const { env } = await requirePage('packages')
  const { db } = await runtime()
  try {
    await savePackage(db, env.mode, id, packageInput(data))
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.packages)
  revalidatePath(routes.customers)
  return {}
}

export async function deletePackageAction(id: string) {
  const { env } = await requirePage('packages')
  const { db } = await runtime()
  try {
    await deletePackage(db, env.mode, id)
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.packages)
  revalidatePath(routes.customers)
  return {}
}
