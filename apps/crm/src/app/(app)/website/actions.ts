'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import {
  createSite, deleteSite, issueSiteToken, issueWebhookSecret, normalizeLogo, overlayFileBytes, revokeSiteToken, routes, saveSiteOverlay,
  setSigningKey, syncCatalog, updateSite, UserError, webhookReceiverCode, type OverlayMode, type ReceiverFile,
} from '@crm/core'
import { siteContext } from '@/server/ai'
import { field, formError } from '@/server/customers'
import { siteAccess } from '@/server/sites'

function refreshSite(id: string) {
  revalidatePath(routes.websites)
  revalidatePath(`${routes.websites}/${id}`)
}

/** Tệp người dùng chọn trong form. undefined: không chọn tệp. Từ chối tệp quá lớn trước khi đọc vào bộ nhớ. */
async function upload(data: FormData, name: string, label: string): Promise<Buffer | undefined> {
  const file = data.get(name)
  if (!(file instanceof File) || !file.size) return undefined
  if (file.size > overlayFileBytes) throw new UserError('invalid_input', `Tệp ${label} tối đa 2 MB.`)
  return Buffer.from(await file.arrayBuffer())
}

export async function saveSiteAction(id: string | null, data: FormData) {
  const { db, scope, companyAdmin } = await siteAccess()
  const ctx = await siteContext()
  const input = {
    name: field(data, 'name'), domain: field(data, 'domain'),
    webhookUrl: field(data, 'webhookUrl'), catalogUrl: field(data, 'catalogUrl'),
    ...(companyAdmin && !id ? { customerId: field(data, 'customerId') } : {}),
  }
  let created: string | undefined
  try {
    if (id) await updateSite(ctx, scope, id, input)
    else {
      // Logo chọn lúc tạo website: kiểm tra tệp trước khi tạo, rồi bật đóng logo cho mọi ảnh.
      const logo = await upload(data, 'logo', 'logo')
      if (logo) await normalizeLogo(logo)
      created = await createSite(ctx, scope, input)
      if (logo) await saveSiteOverlay(db, scope, created, { cover: 'logo', inline: 'logo', logo })
    }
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

/** Logo, khung và cách đóng cho ảnh đại diện, ảnh trong bài. Tệp mới thay tệp cũ; đánh dấu gỡ thì xóa tệp đang dùng. */
export async function saveOverlayAction(id: string, data: FormData) {
  const { db, scope } = await siteAccess()
  try {
    const logo = await upload(data, 'logo', 'logo') ?? (data.get('remove-logo') ? null : undefined)
    const frame = await upload(data, 'frame', 'khung') ?? (data.get('remove-frame') ? null : undefined)
    const logoLayout = data.has('logo-size') ? {
      left: Number(data.get('logo-left') ?? NaN), top: Number(data.get('logo-top') ?? NaN), size: Number(data.get('logo-size')),
      opacity: Number(data.get('logo-opacity') ?? 100),
      rotation: Number(data.get('logo-rotation') ?? 0),
    } : data.has('reset-logo') ? null : undefined
    await saveSiteOverlay(db, scope, id, {
      cover: field(data, 'cover') as OverlayMode, inline: field(data, 'inline') as OverlayMode, logoLayout,
      ...(logo !== undefined && { logo }), ...(frame !== undefined && { frame }),
    })
  } catch (error) {
    return formError(error)
  }
  refreshSite(id)
  return { message: 'Đã lưu. Áp dụng cho ảnh mới.' }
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
