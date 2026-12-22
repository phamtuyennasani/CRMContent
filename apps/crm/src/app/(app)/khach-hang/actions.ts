'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import {
  addCreditTopup, createCustomer, deleteCustomer, recordPayment, reconcileCredits, routes, setAutoRenew, startOfVietnamDay, stopSubscription, subscribe, updateCustomer, UserError, vietnamDay,
  type Access, type CustomerInput,
} from '@crm/core'
import { creditAmount } from '@/components/customers/format'
import { customerReservation, field, formError } from '@/server/customers'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'

function integerField(data: FormData, name: string) {
  const value = field(data, name)
  return /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(value) ? Number(value.replaceAll('.', '')) : NaN
}

/** Giá của lần đăng ký. Bỏ trống: không theo dõi thanh toán. */
const priceInput = (data: FormData) => ({ priceVnd: field(data, 'price') ? integerField(data, 'price') : null, paid: data.has('paid') })

/** Quyền tạo ảnh bằng API của công ty và số ảnh mỗi tháng (khách không dùng gói). */
function imageInput(data: FormData): Pick<CustomerInput, 'allowImages' | 'imageMonthlyLimit'> {
  if (!data.has('imageOption')) return {}
  const allowImages = data.has('images')
  if (field(data, 'access') === 'subscription') return { allowImages }
  return { allowImages, imageMonthlyLimit: !allowImages || !field(data, 'imageMonthly') ? null : integerField(data, 'imageMonthly') }
}

function accessInput(data: FormData): Access {
  const kind = field(data, 'access')
  if (kind === 'own' || kind === 'subscription') return { kind }
  if (kind !== 'unlimited') throw new UserError('invalid_input', 'Chọn cách dùng.')
  function boundary(name: string) {
    const day = field(data, name)
    if (!day) return null
    const date = startOfVietnamDay(day)
    if (!Number.isFinite(date.getTime()) || vietnamDay(date) !== day) throw new UserError('invalid_input', 'Ngày hiệu lực không hợp lệ.')
    return name === 'end' ? new Date(date.getTime() + 86400000) : date
  }
  return { kind, startsAt: boundary('start'), endsAt: boundary('end'), maxLength: field(data, 'maxLength') ? integerField(data, 'maxLength') : null }
}

export async function saveCustomerAction(id: string | null, data: FormData) {
  const { env, session } = await requirePage('customers')
  const { db } = await runtime()
  let created: string | undefined
  try {
    const input: CustomerInput = {
      name: field(data, 'name'), email: field(data, 'email'), phone: field(data, 'phone'), notes: field(data, 'notes'),
      access: accessInput(data), ...imageInput(data),
    }
    if (!id && input.access.kind === 'subscription' && field(data, 'package')) {
      input.subscribe = { requestId: field(data, 'request'), packageId: field(data, 'package'), actorId: session.userId, autoRenew: data.has('renew'), ...priceInput(data) }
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
    const value = creditAmount(field(data, 'amount'))
    if (value === null) {
      throw new UserError('invalid_input', 'Số Credit phải là số không âm, tối đa 2 chữ số sau dấu phẩy.')
    }
    const hold = await customerReservation(customerId, reservationId)
    if (!hold) throw new UserError('conflict', 'Không còn khoản Credit cần đối soát cho bài này.')
    await reconcileCredits(db, env.mode, reservationId, String(value))
  } catch (error) {
    return formError(error)
  }
  revalidatePath(`${routes.customers}/${customerId}`)
  revalidatePath(routes.customers)
  return {}
}

function refresh(customerId: string) {
  revalidatePath(`${routes.customers}/${customerId}`)
  revalidatePath(routes.customers)
  revalidatePath(routes.packages)
  revalidatePath(routes.finance)
  return {}
}

export async function subscribeAction(customerId: string, data: FormData) {
  const { env, session } = await requirePage('customers')
  const { db } = await runtime()
  try {
    const start = field(data, 'start')
    await subscribe(db, env.mode, customerId, {
      requestId: field(data, 'request'), packageId: field(data, 'package'), actorId: session.userId, start: start === 'now' || start === 'after' ? start : null,
      autoRenew: data.has('renew'), ...priceInput(data),
    })
  } catch (error) {
    return formError(error)
  }
  return refresh(customerId)
}

export async function stopSubscriptionAction(customerId: string, id: string) {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  try {
    await stopSubscription(db, env.mode, customerId, id)
  } catch (error) {
    return formError(error)
  }
  return refresh(customerId)
}

export async function autoRenewAction(customerId: string, id: string, enabled: boolean): Promise<{ error?: string }> {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  try {
    await setAutoRenew(db, env.mode, customerId, id, enabled)
  } catch (error) {
    return formError(error)
  }
  return refresh(customerId)
}

/** Công ty đã nhận (hoặc trả lại) tiền ngoài CRM, chỉ ghi lại và đổi số dư Credit mua thêm. */
export async function topupAction(customerId: string, data: FormData) {
  const { env, session } = await requirePage('customers')
  const { db } = await runtime()
  try {
    await addCreditTopup(db, env.mode, customerId, {
      requestId: field(data, 'request'), kind: field(data, 'kind') === 'subtract' ? 'subtract' : 'add',
      credits: field(data, 'credits'), amountVnd: field(data, 'amount') ? Number(field(data, 'amount')) : NaN, note: field(data, 'note'), actorId: session.userId,
    })
  } catch (error) {
    return formError(error)
  }
  revalidatePath(`${routes.customers}/${customerId}`)
  revalidatePath(routes.customers)
  return {}
}

/** Công ty nhận hoặc hoàn tiền ngoài CRM, chỉ ghi lại cho từng chu kỳ của gói. */
export async function paymentAction(customerId: string, subscriptionId: string, data: FormData) {
  const { env, session } = await requirePage('customers')
  const { db } = await runtime()
  const kind = field(data, 'kind')
  try {
    await recordPayment(db, env.mode, customerId, {
      requestId: field(data, 'request'), subscriptionId, kind: kind === 'refund' || kind === 'correction' ? kind : 'receive',
      priceVnd: field(data, 'price') ? integerField(data, 'price') : null, amountVnd: integerField(data, 'amount'),
      paidOn: field(data, 'paidOn'), note: field(data, 'note'), actorId: session.userId,
    })
  } catch (error) {
    return formError(error)
  }
  return refresh(customerId)
}
