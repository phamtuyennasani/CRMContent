'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import {
  createSite, deleteSite, issueSiteToken, issueWebhookSecret, revokeSiteToken, routes,
  setSigningKey, syncCatalog, updateSite, UserError, webhookReceiverCode, type ReceiverFile,
} from '@crm/core'
import { siteContext } from '@/server/ai'
import { field, formError } from '@/server/customers'
import { siteAccess } from '@/server/sites'

function refreshSite(id: string) {
  revalidatePath(routes.websites)
  revalidatePath(`${routes.websites}/${id}`)
}

export async function saveSiteAction(id: string | null, data: FormData) {
  const { scope, companyAdmin } = await siteAccess()
  const ctx = await siteContext()
  const input = {
    name: field(data, 'name'), domain: field(data, 'domain'),
    webhookUrl: field(data, 'webhookUrl'), catalogUrl: field(data, 'catalogUrl'),
    ...(companyAdmin && !id ? { customerId: field(data, 'customerId') } : {}),
  }
  let created: string | undefined
  try {
    if (id) await updateSite(ctx, scope, id, input)
    else created = await createSite(ctx, scope, input)
  } catch (error) {
    return formError(error)
  }
  if (created) {
    revalidatePath(routes.websites)
    redirect(`${routes.websites}/${created}`)
  }
  if (id) refreshSite(id)
  return {}
}

export async function deleteSiteAction(id: string) {
  const { db, scope } = await siteAccess()
  try {
    await deleteSite(db, scope, id)
  } catch (error) {
    return formError(error)
  }
  revalidatePath(routes.websites)
  redirect(routes.websites)
}

export async function issueSecretAction(id: string, kind: 'token' | 'webhook') {
  const { db, scope } = await siteAccess()
  try {
    const secret = kind === 'token' ? await issueSiteToken(db, scope, id)
      : await issueWebhookSecret(await siteContext(), scope, id)
    refreshSite(id)
    return { secret }
  } catch (error) {
    return formError(error)
  }
}

/** Code PHP nhận bài đã gắn khóa webhook, chỉ lấy khi người dùng bấm xem. */
export async function receiverCodeAction(id: string): Promise<{ php?: string, laravel?: ReceiverFile[], error?: string }> {
  const { scope, env } = await siteAccess()
  try {
    return await webhookReceiverCode(await siteContext(), scope, id, env.publicUrl.origin)
  } catch (error) {
    return formError(error)
  }
}

export async function revokeAction(id: string) {
  const { db, scope } = await siteAccess()
  try {
    await revokeSiteToken(db, scope, id)
    refreshSite(id)
    return {}
  } catch (error) {
    return formError(error)
  }
}

export async function signingAction(id: string, fingerprint: string | null, data: FormData) {
  const { db, scope } = await siteAccess()
  try {
    await setSigningKey(db, scope, id, field(data, 'publicKey'), fingerprint)
    refreshSite(id)
    return {}
  } catch (error) {
    return formError(error)
  }
}

export async function catalogAction(id: string) {
  const { scope } = await siteAccess()
  try {
    const result = await syncCatalog(await siteContext(), scope, id, { force: true })
    if (result.status === 'busy') throw new UserError('conflict', 'Danh mục đang được kiểm tra. Vui lòng thử lại sau.')
    return { message: `Đã đọc ${result.count.toLocaleString('vi-VN')} trang.` }
  } catch (error) {
    return formError(error)
  } finally {
    refreshSite(id)
  }
}
