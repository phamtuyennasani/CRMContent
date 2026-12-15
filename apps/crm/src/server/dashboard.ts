import 'server-only'
import { availableModels, periodsOf, startOfVietnamDay, vietnamDay } from '@crm/core'
import { sql } from '@crm/db'
import { dayMs, isDay, shiftDay, value, type Params } from '@/components/articles/format'
import {
  commonColumns, costVnd, failedDelivery, failedWrite, jobQuery, pendingCredit, readScope, recovery, siteIds, type Context,
} from './articles'

function dateRange(params: Params, now: Date) {
  const today = vietnamDay(now)
  const period = value(params.period)
  const custom = period === 'custom'
  const until = custom && isDay(value(params.to)) ? value(params.to) : today
  const start = period === 'today' ? today : period === 'month' ? periodsOf(now).monthStart
    : custom && isDay(value(params.from)) ? value(params.from) : shiftDay(until, -13)
  const from = start > until ? until : start
  const days = Math.round((Date.parse(until) - Date.parse(from)) / dayMs) + 1
  return { from, until, days, begin: startOfVietnamDay(from), end: startOfVietnamDay(shiftDay(until, 1)) }
}

export async function readDashboard(ctx: Context, params: Params, now: Date) {
  const { db, companyAdmin } = ctx
  const range = dateRange(params, now)
  const { begin, end } = range
  const base = jobQuery(ctx, params)
  const writing = sql<boolean>`j.status = 'writing' and j.lease_expires_at > ${now}`
  const sending = sql<boolean>`d.status = 'sending' and d.lease_expires_at > ${now}`
  const scheduled = sql<boolean>`j.status = 'scheduled' and j.scheduled_at > ${now}`
  const count = (condition: ReturnType<typeof sql<boolean>>) => sql<number>`count(if(${condition},1,null))`
  const written = base.where('j.status', '=', 'ready').where('j.completed_at', '>=', begin).where('j.completed_at', '<', end)
  const errors = base.where(eb => eb.or([failedWrite, failedDelivery]))
  const customer = value(params.customer)
  const sites = siteIds(params)
  let calls = db.selectFrom('ai_calls').where('key_mode', '=', 'service').where('job_id', 'is not', null)
  if (customer) calls = calls.where('customer_id', '=', customer)
  if (sites.length) calls = calls.where('site_id', 'in', sites)

  const [scope, anyJob, stats, deliveries, output, costs, missing, running, waiting, upcoming, recent, perSite] = await Promise.all([
    readScope(ctx),
    db.selectFrom('jobs').select('id').limit(1).executeTakeFirst(),
    base.select([
      count(failedWrite).as('failed'), count(failedDelivery).as('delivery'), count(recovery(now)).as('recovery'),
      count(pendingCredit).as('credit'), count(writing).as('writing'), count(sending).as('sending'),
      count(sql`j.status = 'queued'`).as('queued'), count(sql`d.status = 'pending'`).as('pending'),
    ]).executeTakeFirstOrThrow(),
    base.select(sql<number>`count(*)`.as('n')).where('d.status', '=', 'delivered')
      .where('d.delivered_at', '>=', begin).where('d.delivered_at', '<', end).executeTakeFirstOrThrow(),
    written.select([
      sql<string>`date_format(date_add(j.completed_at, interval 7 hour), '%Y-%m-%d')`.as('day'),
      sql<number>`count(*)`.as('n'), count(sql`j.key_mode = 'service'`).as('service'),
    ]).groupBy('day').execute(),
    companyAdmin ? calls.select([
      sql<string>`date_format(date_add(requested_at, interval 7 hour), '%Y-%m-%d')`.as('day'),
      costVnd.as('amount'), count(sql`cost_source = 'pending'`).as('pending'),
    ]).where('requested_at', '>=', begin).where('requested_at', '<', end).groupBy('day').execute() : [],
    companyAdmin ? calls.select(sql<number>`count(*)`.as('n')).where('cost_source', '=', 'pending').executeTakeFirst() : null,
    base.select([...commonColumns, 'c.name as customer',
      sql<number>`(select count(*) from article_images i where i.job_id=j.id and i.status='ready')`.as('images')])
      .where(writing).orderBy('j.started_at').limit(5).execute(),
    base.select(['j.id', 'j.keyword', 'j.available_at']).where('j.status', '=', 'queued')
      .where('j.available_at', '<=', now).orderBy('j.available_at').limit(1).executeTakeFirst(),
    base.select(['j.id', 'j.keyword', 's.domain', 'j.scheduled_at']).where(scheduled).orderBy('j.scheduled_at').limit(5).execute(),
    errors.select(['j.id', 'j.keyword', 'j.site_id', 'j.key_mode', 'j.status', 'j.generate_images', 'j.error_message', 'd.error_message as deliveryError',
      sql<number>`(s.webhook_url is not null and s.webhook_secret_encrypted is not null)`.as('webhook'),
      sql<Date>`if(j.status = 'failed', j.updated_at, d.updated_at)`.as('at')])
      .orderBy('at', 'desc').limit(5).execute(),
    companyAdmin ? [] : written.select(['s.domain', sql<number>`count(*)`.as('n')]).groupBy('s.domain').execute(),
  ])
  const issues = {
    failed: Number(stats.failed), delivery: Number(stats.delivery), recovery: Number(stats.recovery),
    credit: companyAdmin ? Number(stats.credit) : 0, cost: Number(missing?.n ?? 0),
  }
  const active = { writing: Number(stats.writing), queued: Number(stats.queued), sending: Number(stats.sending), pending: Number(stats.pending) }
  const cost = Math.round(costs.reduce((total, item) => total + Number(item.amount), 0))
  const unknown = costs.reduce((total, item) => total + Number(item.pending), 0)
  const writtenCount = output.reduce((total, item) => total + Number(item.n), 0)
  const serviceCount = output.reduce((total, item) => total + Number(item.service), 0)
  const filteredSites = scope.sites.filter(s => (!customer || customer === s.customer_id) && (!sites.length || sites.includes(s.id)))
  const customerCount = sites.length ? new Set(filteredSites.map(s => s.customer_id)).size : scope.customers.filter(c => !customer || customer === c.id).length
  const checklist = []
  if (!anyJob) {
    const [smtp, models] = await Promise.all([
      db.selectFrom('settings').select('section').where('section', '=', 'smtp').executeTakeFirst(), availableModels(db, 'text'),
    ])
    checklist.push({ label: 'Cấu hình email gửi mã đăng nhập', done: !!smtp, href: '/cai-dat' },
      { label: 'Thêm nhà cung cấp API và chọn model viết bài', done: !!models.length, href: '/nha-cung-cap-api' })
    if (companyAdmin) checklist.push({ label: 'Tạo khách hàng và cấp hạn mức', done: !!scope.customers.length, href: '/khach-hang' })
    checklist.push({ label: 'Thêm website', done: !!scope.sites.length, href: '/website' },
      { label: 'Kết nối webhook (tùy chọn)', done: scope.sites.some(s => !!s.webhook), href: '/website' },
      { label: 'Viết bài đầu tiên', done: false, href: '/bai-viet/moi' })
  }
  return {
    scope, issues, active, recent: recent.map(r => ({ ...r, webhook: Number(r.webhook) === 1 })),
    running, waiting, upcoming, range, costs, output, cost, unknown, writtenCount, serviceCount,
    delivered: Number(deliveries.n), customerCount, sites: filteredSites, perSite, checklist,
  }
}
export type DashboardData = Awaited<ReturnType<typeof readDashboard>>
