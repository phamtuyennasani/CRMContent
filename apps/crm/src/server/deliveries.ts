import 'server-only'
import {
  deliverySettings, getDelivery, listDeliveries, readyMaxAttempts, UserError,
  type Actor, type DeliveryStatus, type DeliverySummary,
} from '@crm/core'
import { sql } from '@crm/db'
import { runtime } from './runtime'
import { requirePage } from './session'

export type DeliveryQuery = Record<string, string | string[] | undefined>
export type DeliveryDetail = Awaited<ReturnType<typeof getDelivery>>
export type DeliveryRow = Pick<DeliverySummary, 'id' | 'jobId' | 'keyword' | 'siteName' | 'siteDomain' | 'event' | 'status' | 'attemptCount'
  | 'httpStatus' | 'errorMessage' | 'idPost' | 'targetIdPost' | 'nextAttemptAt' | 'deliveredAt'>

export async function deliveryContext() {
  const { session, env } = await requirePage('deliveries')
  const { db } = await runtime()
  const actor: Actor = { mode: env.mode, role: session.role, customerId: session.customerId }
  return { db, actor }
}

function startOfDay(value: string) {
  const date = new Date(value + 'T00:00:00+07:00')
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(date.getTime()) ? date : null
}

export async function deliveryData(params: DeliveryQuery) {
  const { db, actor } = await deliveryContext()
  const get = (name: string) => typeof params[name] === 'string' ? params[name].trim() : ''
  const status = get('status')
  const active = status === 'pending' || status === 'sending' || status === 'failed' || status === 'delivered' ? status : ''
  const q = get('q').slice(0, 500)
  const event = get('event')
  const siteId = get('website')
  const customerId = get('khach')
  const from = startOfDay(get('tu'))
  const to = startOfDay(get('den'))
  const filters = { q, event, website: siteId, khach: customerId, tu: from ? get('tu') : '', den: to ? get('den') : '', status: active }
  const limit = 25

  let query = db.selectFrom('deliveries as d').innerJoin('jobs as j', 'j.id', 'd.job_id').innerJoin('sites as s', 's.id', 'j.site_id')
  if (siteId) query = query.where('j.site_id', '=', siteId)
  if (customerId) query = query.where('j.customer_id', '=', customerId)
  if (event === 'article.ready' || event === 'article.failed' || event === 'article.updated') query = query.where('d.event', '=', event)
  if (from) query = query.where('d.created_at', '>=', from)
  if (to) query = query.where('d.created_at', '<', new Date(to.getTime() + 86_400_000))
  if (q) {
    const like = '%' + q.replace(/[\\%_]/g, '\\$&') + '%'
    query = query.where(eb => eb.or([
      eb('j.keyword', 'like', like), eb('j.id', 'like', like), eb('j.client_request_id', 'like', like),
      eb('d.id', 'like', like), eb(sql<string>`json_unquote(d.id_post)`, 'like', like),
      eb.exists(eb.selectFrom('articles').select('job_id').whereRef('job_id', '=', 'j.id').where('title', 'like', like)),
    ]))
  }
  const [groups, sites, customers, settings] = await Promise.all([
    query.select('d.status').select(eb => eb.fn.countAll().as('n')).groupBy('d.status').execute(),
    db.selectFrom('sites').select(['id', 'name', 'customer_id']).orderBy('name').execute(),
    db.selectFrom('customers').select(['id', 'name']).orderBy('name').execute(),
    deliverySettings(db),
  ])
  const counts: Record<DeliveryStatus, number> = { pending: 0, sending: 0, failed: 0, delivered: 0 }
  for (const row of groups) counts[row.status] = Number(row.n)
  const total = active ? counts[active] : Object.values(counts).reduce((sum, n) => sum + n, 0)
  const page = Math.min(Math.max(1, Math.floor(Number(get('trang'))) || 1), Math.max(1, Math.ceil(total / limit)))
  const offset = (page - 1) * limit

  let rows: DeliveryRow[]
  if (!q && !event && !from && !to && !offset) {
    const list = await listDeliveries(db, actor, { siteId, customerId, limit, ...(active && { status: active }) })
    rows = list.items
  } else {
    // Tìm kiếm, thời gian và phân trang theo số trang chưa có trong listDeliveries.
    if (active) query = query.where('d.status', '=', active)
    rows = await query.select([
      'd.id', 'd.job_id as jobId', 'j.keyword', 's.name as siteName', 's.domain as siteDomain', 'd.event', 'd.status', 'd.attempt_count as attemptCount',
      'd.http_status as httpStatus', 'd.error_message as errorMessage', 'd.next_attempt_at as nextAttemptAt', 'd.delivered_at as deliveredAt',
      sql<string | number | null>`d.id_post`.as('idPost'), sql<string | number | null>`d.target_id_post`.as('targetIdPost'),
    ]).orderBy('d.created_at', 'desc').orderBy('d.id', 'desc').limit(limit).offset(offset).execute()
  }

  let detail: DeliveryDetail | undefined
  let error = ''
  if (get('luot')) {
    try {
      detail = await getDelivery(db, actor, get('luot'))
    } catch (e) {
      if (!(e instanceof UserError)) throw e
      error = e.message
    }
  }
  // Lượt article.failed chỉ còn trong lịch sử cũ, không gửi lại.
  const attempts = { 'article.ready': readyMaxAttempts, 'article.failed': 1, 'article.updated': readyMaxAttempts }
  return { rows, detail, error, sites, customers, counts, page, offset, total, attempts, filters, retryMinutes: settings.retryMinutes }
}

export type DeliveryData = Awaited<ReturnType<typeof deliveryData>>
