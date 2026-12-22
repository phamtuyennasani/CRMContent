import 'server-only'
import { notFound } from 'next/navigation'
import {
  AuthError, ProviderError, UserError, availableModels, creditTopups, customerBalance, customerDebts, customerPayments, customerSubscriptions, renewSubscriptions, runtimeSettings, customerResearchKeys,
  customerImageGrant, imageBalance,
  getCustomer, listConnections, listCustomers, listPackages, modelAllowed, planLabel, quotaHistory,
  type ModelInfo, type Plan,
} from '@crm/core'
import type { Database } from '@crm/db'
import { creditPrice } from '@/components/providers/format'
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
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  const [models, images, settings, packages] = await Promise.all([availableModels(db, 'text'), availableModels(db, 'image'), runtimeSettings(db), listPackages(db, env.mode)])
  // Công ty đã cấu hình công cụ tìm kiếm thì mới có quyền "Cho dùng API tìm kiếm của công ty".
  const research = settings.researchEnabled && (settings.researchProvider === 'duckduckgo' || settings.researchKeyNames.length > 0)
  return {
    models: models.map(({ code, name }) => ({ code, name })), imageModels: images.map(({ code, name }) => ({ code, name })), research, packages,
  }
}

export type CustomerOptions = Awaited<ReturnType<typeof customerOptions>>
export const pageSize = 30

export async function customerList(q: string, kind: string, page: number) {
  const { env } = await requirePage('customers')
  const { db } = await runtime()
  const [customers, sites] = await Promise.all([
    db.selectFrom('customers').select(eb => eb.fn.countAll().as('n')).executeTakeFirstOrThrow(),
    db.selectFrom('sites').select(eb => eb.fn.countAll().as('n')).executeTakeFirstOrThrow(),
  ])
  const counts = { customers: Number(customers.n), sites: Number(sites.n) }
  const filter = Object.hasOwn(planLabel, kind) ? kind as Plan['kind'] : null
  const [result, debts] = await Promise.all([listCustomers(db, env.mode, { q, kind: filter, limit: pageSize, offset: (page - 1) * pageSize }), customerDebts(db)])
  return { ...counts, items: result.items.map(item => ({ ...item, debt: debts.get(item.id)?.amount ?? 0 })), more: !!result.nextCursor }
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
  const credits = result.items.filter(item => item.unit === 'credits')
  const jobIds = result.items.map(item => item.jobId)
  const [sites, calls] = await Promise.all([
    jobIds.length ? db.selectFrom('jobs as j').innerJoin('sites as s', 'j.site_id', 's.id')
      .select(['j.id', 's.domain']).where('j.customer_id', '=', id).where('j.id', 'in', jobIds).execute() : [],
    credits.length ? db.selectFrom('ai_calls').select(['job_id', 'charge_key', 'model_code', 'stage', 'status', 'input_tokens', 'output_tokens'])
      .where('customer_id', '=', id).where('key_mode', '=', 'service').where('job_id', 'in', credits.map(row => row.jobId)).execute() : [],
  ])
  const items = result.items.map(row => {
    const related = calls.filter(call => call.job_id === row.jobId && call.charge_key === row.chargeKey)
    return {
      ...row, domain: sites.find(site => site.id === row.jobId)?.domain ?? row.siteName,
      tokens: related.reduce((sum, call) => sum + (call.stage === 'image' ? 0 : (call.input_tokens ?? 0) + (call.output_tokens ?? 0)), 0),
      images: related.filter(call => call.stage === 'image' && call.status === 'succeeded').length,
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

export async function customerTopups(id: string, page: number) {
  await requirePage('customers')
  const { db } = await runtime()
  return creditTopups(db, id, page, pageSize)
}

/** Các lượt đăng ký của khách (một trang), và gói đang dùng cùng các gói chờ theo thứ tự thời gian. */
export async function customerPackages(id: string, page: number) {
  await requirePage('customers')
  const { db } = await runtime()
  const now = new Date()
  // Chu kỳ tới hạn mà worker chưa kịp tạo.
  await renewSubscriptions(db, now, id)
  // Gói còn hiệu lực và gói chờ luôn nằm đầu danh sách vì xếp theo ngày bắt đầu.
  const first = await customerSubscriptions(db, id, 1, pageSize, now)
  const items = page === 1 ? first : await customerSubscriptions(db, id, page, pageSize, now)
  const debt = (await customerDebts(db, { customerId: id }, now)).get(id) ?? null
  const open = first.filter(item => item.state === 'active' || item.state === 'upcoming').reverse()
    .map(({ quantity, used, reserved, id, name, kind, startsAt, endsAt, autoRenew, renewed }) =>
      ({ id, name, kind, remaining: Math.max(0, quantity - used - reserved), startsAt, endsAt, autoRenew, renewed }))
  return { items, open, debt }
}

export async function customerPaymentList(id: string) {
  await requirePage('customers')
  const { db } = await runtime()
  return customerPayments(db, id)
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
      'q.quota_day', 'q.quota_mode', 'q.amount', 'q.extra_amount', 'q.status', 'q.pending_reason'])
    .orderBy('e.created_at', 'desc').orderBy('e.job_id').orderBy('e.charge_key')
    .limit(11).offset((page - 1) * 10).execute()
}

export async function ownPlan(page: number, topupPage: number) {
  const { customerId, mode } = await planOwner()
  const { db, env } = await runtime()
  const [customer, balance, connections, history, textModels, imageModels, research, settings, imageGrant, images, topups, subscriptions] = await Promise.all([
    db.selectFrom('customers').select('name').where('id', '=', customerId).executeTakeFirstOrThrow(),
    customerBalance(db, customerId),
    listConnections(db, customerId),
    usageHistory(db, customerId, page),
    availableModels(db, 'text'),
    availableModels(db, 'image'),
    customerResearchKeys(db, mode, env.encryptionKey, customerId),
    runtimeSettings(db),
    customerImageGrant(db, mode, customerId),
    imageBalance(db, mode, customerId),
    creditTopups(db, customerId, topupPage, 10),
    customerSubscriptions(db, customerId, 1, 5),
  ])
  const plan = balance.plan
  // Gói Credit dùng được mọi model có giá Credit, kèm giá để khách biết. Gói theo số bài chỉ gồm model đã chọn.
  const usable = (models: ModelInfo[]) => models.filter(model => plan.kind === 'credits' ? model.creditPrice !== null : modelAllowed(plan, model))
    .map(model => plan.kind === 'credits' ? `${model.name} (${creditPrice(model.purpose, model.creditPrice!)})` : model.name)
  const allowed = { text: plan.kind === 'own' ? [] : usable(textModels), image: imageGrant.kind === 'none' ? [] : usable(imageModels) }
  const companyResearch = settings.researchProvider === 'duckduckgo' || settings.researchKeyNames.length > 0
  return {
    customer, balance, connections, history, allowed, imageGrant: imageGrant.kind, images,
    /** Gói nối tiếp gói đang dùng. */
    upcoming: balance.active ? subscriptions.findLast(item => item.state === 'upcoming' && !item.renewed) ?? null : null,
    // Ghi chú và người nhập là thông tin nội bộ của công ty, không gửi cho khách.
    topups: topups.map(({ id, credits, amountVnd, createdAt }) => ({ id, credits, amountVnd, createdAt })),
    research: { ...research, companyAllowed: research.companyAllowed && companyResearch, enabled: settings.researchEnabled },
  }
}
