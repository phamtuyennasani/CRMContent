import 'server-only'
import { periodsOf, startOfVietnamDay, vietnamDay } from '@crm/core'
import { sql } from '@crm/db'
import { dayMs, isDay, shiftDay, value, type Params } from '@/components/articles/format'
import { commonColumns, jobQuery, readScope, type Context } from './articles'

const dates = {
  scheduled: sql<Date>`if(j.status <> 'canceled', j.scheduled_at, null)`,
  written: sql<Date>`if(j.status = 'ready', j.completed_at, null)`,
  delivered: sql<Date>`if(d.status = 'delivered', d.delivered_at, null)`,
}
export type Metrics = Record<keyof typeof dates, number>
export const blank = (): Metrics => ({ scheduled: 0, written: 0, delivered: 0 })

export async function readCalendar(ctx: Context, params: Params) {
  const today = vietnamDay(new Date())
  const day = isDay(value(params.day)) ? value(params.day) : today
  const daily = value(params.view) === 'day'
  const hour = daily && /^([01]\d|2[0-3])$/.test(value(params.hour)) ? value(params.hour) : ''
  const start = startOfVietnamDay(day)
  const { monthStart, nextMonthStart } = periodsOf(start)
  const from = startOfVietnamDay(monthStart)
  const until = startOfVietnamDay(nextMonthStart)
  const after = new Date(start.getTime() + dayMs)
  const rangeStart = hour ? new Date(start.getTime() + Number(hour) * 3600000) : start
  const rangeEnd = hour ? new Date(rangeStart.getTime() + 3600000) : after
  const base = jobQuery(ctx, params)
  const metrics = Object.keys(dates) as (keyof Metrics)[]
  const counts: Record<string, Metrics> = {}
  const total = blank()
  const dailyTotal = blank()

  async function count(metric: keyof Metrics) {
    const at = dates[metric]
    const rows = await base.select([
      sql<string>`date_format(date_add(${at}, interval 7 hour), '%Y-%m-%d %H')`.as('bucket'),
      sql<number>`count(*)`.as('n'),
    ]).where(at, '>=', from).where(at, '<', until).groupBy('bucket').execute()
    for (const { bucket, n } of rows) {
      const key = bucket.slice(0, 10)
      total[metric] += Number(n)
      counts[key] ??= blank()
      counts[key][metric] += Number(n)
      if (day === key) {
        dailyTotal[metric] += Number(n)
        counts[bucket] ??= blank()
        counts[bucket][metric] = Number(n)
      }
    }
  }

  const events = [...Object.values(dates), sql<Date>`if(j.status in ('queued', 'writing', 'failed'), coalesce(j.started_at, j.created_at), null)`]
  const within = events.map(at => sql<boolean>`(${at} >= ${rangeStart} and ${at} < ${rangeEnd})`)
  const at = sql<Date>`coalesce(${sql.join(events.map((col, i) => sql`if(${within[i]}, ${col}, null)`))})`
  const selected = base.where(eb => eb.or(within))
  const [scope, size] = await Promise.all([
    readScope(ctx), selected.select(sql<number>`count(*)`.as('n')).executeTakeFirstOrThrow(), ...metrics.map(count),
  ])
  const n = Number(size.n)
  const page = Math.max(1, Math.min(Math.ceil(n / 25), Math.floor(Number(value(params.page))) || 1))
  const items = await selected.select([...commonColumns, at.as('eventTime')]).orderBy('eventTime').orderBy('j.id')
    .limit(daily ? 25 : 3).offset(daily ? (page - 1) * 25 : 0).execute()
  const firstCell = shiftDay(monthStart, -((new Date(monthStart).getUTCDay() + 6) % 7))
  const weeks = Math.ceil((Date.parse(nextMonthStart) - Date.parse(firstCell)) / (7 * dayMs))
  const cells = Array.from({ length: weeks * 7 }, (_, i) => shiftDay(firstCell, i))
  return { today, day, monthStart, nextMonthStart, daily, hour, cells, counts, total: daily ? dailyTotal : total, items, scope, n, page }
}
