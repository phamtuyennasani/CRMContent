import 'server-only'
import { notFound } from 'next/navigation'
import {
  AuthError, ProviderError, UserError, availableModels, companyImagesAvailable, customerBalance, runtimeSettings, customerResearchKeys,
  customerImageGrant, imageBalance,
  getCustomer, listConnections, listCustomers, monthlyRemaining, planLabel, planOf, quotaHistory,
  type CustomerListItem, type Plan,
} from '@crm/core'
import type { Database } from '@crm/db'
import { runtime } from './runtime'
import { requirePage } from './session'

export function formError(error: unknown) {
  if (error instanceof UserError || error instanceof AuthError || error instanceof ProviderError) return { error: error.message }
  throw error
}

export function missing(error: unknown): never {
  if (error instanceof UserError && error.code === 'not_found') notFound()
  throw error
}

export const field = (data: FormData, name: string) => String(data.get(name) ?? '')

export async function planOwner() {
  const { session, env } = await requirePage('plan')
  if (!session.customerId) notFound()
  return { customerId: session.customerId, actorId: session.userId, mode: env.mode }
}

export async function customerOptions() {
  await requirePage('customers')
  const { db } = await runtime()
  const [models, images, settings] = await Promise.all([availableModels(db, 'text'), companyImagesAvailable(db), runtimeSettings(db)])
  // Công ty đã cấu hình công cụ tìm kiếm thì mới có quyền "Cho dùng API tìm kiếm của công ty".
  const research = settings.researchEnabled && (settings.researchProvider === 'duckduckgo' || settings.researchKeyNames.length > 0)
  return { models: models.map(({ code, name }) => ({ code, name })), images, research, labels: planLabel }
}

export type CustomerOptions = Awaited<ReturnType<typeof customerOptions>>
export const pageSize = 30

// listCustomers chưa hỗ trợ lọc gói hoặc chuyển theo số trang.
async function customerPage(db: Database, q: string, kind: Plan['kind'] | null, page: number) {
  let query = db.selectFrom('customers as c').leftJoin('users as u', 'u.customer_id', 'c.id')
    .select(['c.id', 'c.name', 'c.email', 'c.phone', 'c.key_mode', 'c.quota_mode', 'c.daily_limit',
      'c.monthly_limit', 'c.credit_value_vnd', 'c.max_length', 'c.starts_at', 'c.ends_at', 'u.enabled'])
    .select(eb => [
      eb.selectFrom('sites').select(eb => eb.fn.countAll<number>().as('n')).whereRef('customer_id', '=', 'c.id').as('sites'),
      eb.selectFrom('jobs').select(eb => eb.fn.countAll<number>().as('n')).whereRef('customer_id', '=', 'c.id')
        .where('status', '=', 'ready').as('articles'),
    ])
  if (kind === 'own') query = query.where('c.key_mode', '=', 'own')
  else if (kind) query = query.where('c.key_mode', '=', 'service').where('c.quota_mode', '=', kind)
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    query = query.where(eb => eb.or([eb('c.name', 'like', like), eb('c.email', 'like', like), eb('c.phone', 'like', like)]))
  }
  const rows = await query.orderBy('c.name').orderBy('c.id').limit(pageSize + 1).offset((page - 1) * pageSize).execute()
  const remaining = await monthlyRemaining(db, rows)
  return {
    more: rows.length > pageSize,
    items: rows.slice(0, pageSize).map((row): CustomerListItem & { limit: number | null } => ({
      id: row.id, name: row.name, phone: row.phone, email: row.email, plan: planOf(row, []).kind,
      limit: row.monthly_limit, monthRemaining: remaining.get(row.id) ?? null, sites: Number(row.sites), articles: Number(row.articles),
      login: row.enabled == null ? 'none' : row.enabled ? 'enabled' : 'disabled',
    })),
  }
}

export async function customerList(q: string, kind: string, page: number) {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  const [customers, sites] = await Promise.all([
    db.selectFrom('customers').select(eb => eb.fn.countAll().as('n')).executeTakeFirstOrThrow(),
    db.selectFrom('sites').select(eb => eb.fn.countAll().as('n')).executeTakeFirstOrThrow(),
  ])
  const counts = { customers: Number(customers.n), sites: Number(sites.n) }
  const filter = Object.hasOwn(planLabel, kind) ? kind as Plan['kind'] : null
  if (filter || page > 1) return { ...counts, ...await customerPage(db, q, filter, page) }

  const result = await listCustomers(db, env.mode, { q, limit: pageSize })
  const ids = result.items.map(item => item.id)
  const rows = ids.length ? await db.selectFrom('customers').select(['id', 'monthly_limit']).where('id', 'in', ids).execute() : []
  const limits = new Map(rows.map(row => [row.id, row.monthly_limit]))
  return { ...counts, items: result.items.map(row => ({ ...row, limit: limits.get(row.id) ?? null })), more: !!result.nextCursor }
}

export async function customerDetail(id: string) {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  return getCustomer(db, env.mode, id).catch(missing)
}

export async function ledger(id: string, cursor: string) {
  await requirePage('customers')
  const { db } = await runtime()
  const result = await quotaHistory(db, id, { cursor, limit: pageSize })
  const pending = result.items.filter(item => item.status === 'pending')
  const jobIds = result.items.map(item => item.jobId)
  const [sites, rates, calls] = await Promise.all([
    jobIds.length ? db.selectFrom('jobs as j').innerJoin('sites as s', 'j.site_id', 's.id')
      .select(['j.id', 's.domain']).where('j.customer_id', '=', id).where('j.id', 'in', jobIds).execute() : [],
    pending.length ? db.selectFrom('quota_reservations').select(['id', 'credit_value_vnd'])
      .where('customer_id', '=', id).where('id', 'in', pending.map(row => row.id)).execute() : [],
    pending.length ? db.selectFrom('ai_calls').select(['job_id', 'charge_key', 'model_code'])
      .where('customer_id', '=', id).where('key_mode', '=', 'service').where('job_id', 'in', pending.map(row => row.jobId)).execute() : [],
  ])
  const items = result.items.map(row => {
    const related = calls.filter(call => call.job_id === row.jobId && call.charge_key === row.chargeKey)
    return {
      ...row, domain: sites.find(site => site.id === row.jobId)?.domain ?? row.siteName,
      rate: rates.find(rate => rate.id === row.id)?.credit_value_vnd,
      count: related.length, models: [...new Set(related.map(call => call.model_code))],
    }
  })
  return { items, nextCursor: result.nextCursor }
}

export type LedgerRow = Awaited<ReturnType<typeof ledger>>['items'][number]

export async function customerReservation(customerId: string, reservationId: string) {
  await requirePage('customers')
  const { db } = await runtime()
  return db.selectFrom('quota_reservations').select('id')
    .where('id', '=', reservationId).where('customer_id', '=', customerId).executeTakeFirst()
}

export async function customerCosts(id: string, page: number) {
  await requirePage('customers')
  const { db } = await runtime()
  return db.selectFrom('ai_calls as a').leftJoin('jobs as j', 'a.job_id', 'j.id')
    .select(['a.id', 'j.keyword', 'a.model_code', 'a.requested_at', 'a.cost_usd', 'a.cost_source', 'a.key_mode', 'a.stage'])
    .where('a.customer_id', '=', id).orderBy('a.requested_at', 'desc').orderBy('a.id', 'desc')
    .limit(pageSize + 1).offset((page - 1) * pageSize).execute()
}

function usageHistory(db: Database, customerId: string, page: number) {
  // Mỗi khoản giữ có một dòng, kể cả ảnh của bài dùng key viết riêng và khoản giữ của bài đã xóa.
  const unmetered = db.selectFrom('jobs as j')
    .select(['j.id as job_id', 'j.created_at', eb => eb.val('article').as('charge_key')])
    .where('j.customer_id', '=', customerId)
    .where(eb => eb.not(eb.exists(eb.selectFrom('quota_reservations').select('id')
      .whereRef('job_id', '=', 'j.id').where('customer_id', '=', customerId))))
    .where(eb => eb.or([eb('j.status', '=', 'ready'), eb.exists(eb.selectFrom('ai_calls').select('id')
      .whereRef('job_id', '=', 'j.id').where('customer_id', '=', customerId))]))
  const events = db.selectFrom('quota_reservations').select(['job_id', 'created_at', 'charge_key'])
    .where('customer_id', '=', customerId).unionAll(unmetered)
  return db.selectFrom(events.as('e'))
    .leftJoin('jobs as j', join => join.onRef('j.id', '=', 'e.job_id').on('j.customer_id', '=', customerId))
    .leftJoin('quota_reservations as q', join => join.onRef('q.job_id', '=', 'e.job_id')
      .onRef('q.charge_key', '=', 'e.charge_key').on('q.customer_id', '=', customerId))
    .select(['e.job_id as id', 'e.created_at', 'e.charge_key', 'j.keyword', 'j.key_mode', 'j.scheduled_at',
      'q.quota_day', 'q.quota_mode', 'q.amount', 'q.status', 'q.pending_reason'])
    .orderBy('e.created_at', 'desc').orderBy('e.job_id').orderBy('e.charge_key')
    .limit(11).offset((page - 1) * 10).execute()
}

export async function ownPlan(page: number) {
  const { customerId, mode } = await planOwner()
  const { db, env } = await runtime()
  const [customer, balance, connections, history, models, research, settings, imageGrant, images] = await Promise.all([
    db.selectFrom('customers').select('name').where('id', '=', customerId).executeTakeFirstOrThrow(),
    customerBalance(db, customerId),
    listConnections(db, customerId),
    usageHistory(db, customerId, page),
    availableModels(db, 'text'),
    customerResearchKeys(db, mode, env.encryptionKey, customerId),
    runtimeSettings(db),
    customerImageGrant(db, mode, customerId),
    imageBalance(db, mode, customerId),
  ])
  const plan = balance.plan
  const priced = plan.kind === 'credits' ? await db.selectFrom('model_prices as p')
    .innerJoin('ai_models as m', join => join.onRef('m.code', '=', 'p.model_code').onRef('m.provider_code', '=', 'p.provider_code'))
    .select('p.model_code').distinct()
    .where('effective_at', '<=', new Date()).where('pricing_mode', '!=', 'image').execute() : []
  const allowed = models.filter(model => {
    if (plan.kind === 'articles') return plan.models.includes(model.code)
    if (plan.kind === 'credits') return priced.some(row => row.model_code === model.code)
    return plan.kind === 'unlimited'
  }).map(model => model.name)
  const companyResearch = settings.researchProvider === 'duckduckgo' || settings.researchKeyNames.length > 0
  return {
    customer, balance, connections, history, allowed, imageGrant: imageGrant.kind, images,
    research: { ...research, companyAllowed: research.companyAllowed && companyResearch, enabled: settings.researchEnabled },
  }
}
