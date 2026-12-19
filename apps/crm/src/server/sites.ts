import 'server-only'
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { canUse, getSite, listSites, ownerCustomerId, siteOverlayEditor, type SiteScope } from '@crm/core'
import { requirePage } from './session'
import { runtime } from './runtime'
import { missing, pageSize } from './customers'

export const siteAccess = cache(async () => {
  const { session, env } = await requirePage('websites')
  const { db } = await runtime()
  const companyAdmin = canUse(env.mode, session.role, 'customers')
  const customerId = env.mode === 'single' ? await ownerCustomerId(db) : session.customerId
  if (!companyAdmin && !customerId) notFound()
  const scope: SiteScope = { mode: env.mode, customerId: companyAdmin ? null : customerId }
  return { scope, companyAdmin, personal: session.role === 'customer', db, env }
})

export async function siteOptions() {
  const { db, companyAdmin } = await siteAccess()
  if (!companyAdmin) return []
  return db.selectFrom('customers').select(['id', 'name']).orderBy('name').orderBy('id').execute()
}

export async function siteDetail(id: string) {
  const { db, scope, companyAdmin, env } = await siteAccess()
  const site = await getSite(db, scope, id).catch(missing)
  return { site, companyAdmin, publicUrl: env.publicUrl.origin }
}

/** Chỉ gửi bản xem trước của các tệp, không gửi PNG gốc tới trình duyệt. */
export async function siteOverlay(id: string) {
  const { db, scope } = await siteAccess()
  const { cover, inline, logo, frame, logoLayout } = await siteOverlayEditor(db, scope, id).catch(missing)
  const layer = (file: typeof logo) => file && {
    src: 'data:image/webp;base64,' + file.data.toString('base64'), box: file.box, width: file.width, height: file.height,
  }
  return { cover, inline, logoLayout, logo: layer(logo), frame: layer(frame) }
}

// Bỏ qua con trỏ không hợp lệ trước khi core giải mã JSON.
function siteCursor(token: string) {
  if (!token || token.length > 1800) return ''
  try {
    const pair: unknown = JSON.parse(Buffer.from(token, 'base64url').toString('utf8'))
    if (Array.isArray(pair) && pair.length === 2 && pair.every(value => typeof value === 'string')) return token
  } catch {
    return ''
  }
  return ''
}

export async function siteList(customerId: string, q: string, cursor: string) {
  const { db, scope, companyAdmin } = await siteAccess()
  const result = await listSites(db, scope, { q, customerId: companyAdmin ? customerId : '', cursor: siteCursor(cursor), limit: pageSize })
  const ids = result.items.map(site => site.id)
  let info = db.selectFrom('sites as s').select(['s.id', 's.webhook_url'])
    .select(eb => [
      eb('s.webhook_secret_encrypted', 'is not', null).as('hasSecret'),
      eb.selectFrom('deliveries as d').innerJoin('jobs as j', 'd.job_id', 'j.id')
        .select(eb => eb.fn.max('d.updated_at').as('lastError'))
        .whereRef('j.site_id', '=', 's.id').whereRef('j.customer_id', '=', 's.customer_id')
        .where('j.status', '=', 'ready').where('j.publication_canceled_at', 'is', null)
        .where('d.event', '=', 'article.ready').where('d.status', '=', 'failed').as('lastError'),
    ])
  if (scope.customerId) info = info.where('s.customer_id', '=', scope.customerId)
  const rows = ids.length ? await info.where('s.id', 'in', ids).execute() : []
  return {
    items: result.items.map(site => {
      const row = rows.find(row => row.id === site.id)
      return { ...site, webhook: !!row?.webhook_url && !!row.hasSecret, error: row?.lastError }
    }),
    next: result.nextCursor,
  }
}
