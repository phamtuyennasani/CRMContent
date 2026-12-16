'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import {
  createCustomer, deleteCustomer, reconcileCredits, routes, startOfVietnamDay, updateCustomer, UserError, vietnamDay,
  type CustomerInput, type Plan,
} from '@crm/core'
import { customerReservation, field, formError } from '@/server/customers'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'

function planInput(data: FormData): Plan {
  const kind = field(data, 'plan')
  if (kind === 'own') return { kind }
  function integer(name: string) {
    const value = field(data, name)
    return /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(value) ? Number(value.replaceAll('.', '')) : NaN
  }
  function boundary(name: string) {
    const day = field(data, name)
    if (!day) return null
    const date = startOfVietnamDay(day)
    if (!Number.isFinite(date.getTime()) || vietnamDay(date) !== day) throw new UserError('invalid_input', 'Ngày hiệu lực không hợp lệ.')
    return name === 'end' ? new Date(date.getTime() + 86400000) : date
  }
  const terms = { startsAt: boundary('start'), endsAt: boundary('end'), maxLength: field(data, 'maxLength') ? integer('maxLength') : null }
  if (kind === 'unlimited') return { kind, ...terms }
  const limits = { monthlyLimit: integer('month'), dailyLimit: integer('daily') }
  if (kind === 'credits') return { kind, ...limits, ...terms, creditValueVnd: integer('value') }
  if (kind === 'articles') return { kind, ...limits, ...terms, models: data.getAll('models').map(String) }
  throw new UserError('invalid_input', 'Chọn gói.')
}

export async function saveCustomerAction(id: string | null, data: FormData) {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  let created: string | undefined
  try {
    const input: CustomerInput = {
      name: field(data, 'name'), email: field(data, 'email'), phone: field(data, 'phone'), notes: field(data, 'notes'),
      plan: planInput(data),
    }
    if (data.has('imageOption')) {
      input.allowImages = data.has('images')
      // Gói Credit trừ Credit theo giá ảnh nên không có số ảnh/tháng.
      const limit = field(data, 'imageMonthly')
      input.imageMonthlyLimit = !input.allowImages || field(data, 'plan') === 'credits' || !limit ? null
        : /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(limit) ? Number(limit.replaceAll('.', '')) : NaN
    }
    if (data.has('researchOption')) input.allowResearch = data.has('research')
    if (data.has('username')) input.login = {
      username: field(data, 'username'), enabled: data.has('login'), password: field(data, 'password'),
    }
    if (id) await updateCustomer(db, env.mode, id, input)
    else created = await createCustomer(db, env.mode, input)
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.customers)
  if (created) redirect(`${routes.customers}/${created}`)
  revalidatePath(`${routes.customers}/${id}`)
  return {}
}

export async function deleteCustomerAction(id: string) {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  try {
    await deleteCustomer(db, env.mode, id)
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.customers)
  redirect(routes.customers)
}

export async function reconcileAction(customerId: string, reservationId: string, data: FormData) {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  try {
    const value = field(data, 'amount').trim()
    if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,8})?$/.test(value)) {
      throw new UserError('invalid_input', 'Tổng chi phí AI phải là số không âm, tối đa 8 chữ số sau dấu phẩy.')
    }
    const hold = await customerReservation(customerId, reservationId)
    if (!hold) throw new UserError('conflict', 'Không còn khoản Credit cần đối soát cho bài này.')
    await reconcileCredits(db, env.mode, reservationId, value.replaceAll('.', '').replace(',', '.'))
  } catch (error) {
    return formError(error)
  }
  revalidatePath(`${routes.customers}/${customerId}`)
  revalidatePath(routes.customers)
  return {}
}
