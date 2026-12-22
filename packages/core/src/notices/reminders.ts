import type { Database } from '@crm/db'
import { dayMs } from '../customers/plan.ts'
import { customerQuotas, type CustomerQuota } from '../customers/quota.ts'
import { accessColumnNames, unusedRenewal } from '../customers/subscriptions.ts'
import type { Notice } from '../mail.ts'
import { routes, type CrmMode } from '../mode.ts'
import { readNotificationSettings, type NotificationValues } from '../settings/notifications.ts'
import { smtpConfigured } from '../settings/smtp.ts'
import { vietnamNumber, vietnamTime } from './format.ts'
import { queueNotice, type NoticeContext } from './outbox.ts'

/** Email nhắc khách khi gói sắp hết hạn hoặc sắp hết số bài, số Credit. Mỗi lượt đăng ký nhắc mỗi loại một lần. */

const footer = 'Bạn nhận thư này vì đang dùng gói dịch vụ viết bài. Cần hỗ trợ, liên hệ công ty đã cung cấp gói cho bạn.'
const batch = 200

type ActivePlan = Extract<CustomerQuota['balance']['plan'], { subscriptionId: string }>

/** Gói sắp hết hạn: còn không quá số ngày đã đặt, và đã qua nửa thời gian để gói ngắn ngày không nhắc ngay lúc đăng ký. */
export function expiringNotice(plan: ActivePlan, customer: string, remaining: number, values: Pick<NotificationValues, 'reminderDays'>, now: Date): Omit<Notice, 'footer'> | null {
  const left = plan.endsAt.getTime() - now.getTime()
  if (plan.autoRenew || left <= 0 || left > Math.min(values.reminderDays * dayMs, plan.days * dayMs / 2)) return null
  const time = left < dayMs ? `${Math.max(1, Math.round(left / 3_600_000))} giờ` : `${Math.ceil(left / dayMs)} ngày`
  const unit = plan.kind === 'credits' ? 'Credit' : 'bài'
  return {
    subject: `Gói "${plan.name}" còn ${time}`, title: 'Gói dịch vụ sắp hết hạn',
    lines: [
      `Gói "${plan.name}" của ${customer} hết hạn lúc ${vietnamTime(plan.endsAt)}, còn ${time}.`,
      ...(remaining >= 1 ? [`Gói còn ${vietnamNumber(remaining)} ${unit} chưa dùng. Phần này không chuyển sang gói sau.`] : []),
      'Sau thời điểm trên, website không viết bài mới được cho tới khi có gói mới. Liên hệ công ty để gia hạn.',
    ],
  }
}

/** Sắp hết số bài hoặc số Credit, tính cả Credit mua thêm. Gói chưa dùng gì thì chưa nhắc. */
export function lowNotice(plan: ActivePlan, customer: string, quota: { remaining: number, limit: number, extra: number }, values: Pick<NotificationValues, 'reminderPercent'>): Omit<Notice, 'footer'> | null {
  const credits = plan.kind === 'credits'
  const remaining = quota.remaining + (credits ? quota.extra : 0)
  const threshold = Math.max(quota.limit * values.reminderPercent / 100, credits ? 0 : 1)
  if (quota.remaining >= quota.limit || remaining > threshold) return null
  const unit = credits ? 'Credit' : 'bài'
  const empty = remaining < 1
  return {
    subject: empty ? `Gói "${plan.name}" đã hết ${unit}` : `Gói "${plan.name}" còn ${vietnamNumber(remaining)} ${unit}`,
    title: empty ? `Gói dịch vụ đã hết ${unit}` : `Gói dịch vụ sắp hết ${unit}`,
    lines: [
      empty ? `Gói "${plan.name}" của ${customer} đã dùng hết ${vietnamNumber(quota.limit)} ${unit}.`
        : `Gói "${plan.name}" của ${customer} còn ${vietnamNumber(remaining)} ${unit}${credits && quota.extra >= 1 ? ', đã tính Credit mua thêm' : ` trong tổng số ${vietnamNumber(quota.limit)} ${unit}`}.`,
      plan.autoRenew ? `Gói tự gia hạn lúc ${vietnamTime(plan.endsAt)}, khi đó hạn mức được cấp lại. Cần viết thêm trước lúc đó, liên hệ công ty.`
        : `Hết ${unit} thì website không viết bài mới được. Liên hệ công ty để ${credits ? 'mua thêm Credit hoặc đăng ký gói mới' : 'đăng ký gói mới'}.`,
    ],
  }
}

/** Email nhận nhắc: email liên hệ của khách, không có thì email đã xác minh của tài khoản đăng nhập. */
async function activeCustomers(db: Database, now: Date, after: string) {
  return db.selectFrom('customers as c').leftJoin('users as u', join => join.onRef('u.customer_id', '=', 'c.id').on('u.enabled', '=', 1))
    .select(accessColumnNames.map(name => `c.${name}` as const)).select(['c.name', 'c.email', 'u.id as login', 'u.verified_email'])
    .where('c.key_mode', '=', 'service').where('c.quota_mode', '<>', 'unlimited').where('c.id', '>', after)
    .where(({ exists, selectFrom }) => exists(selectFrom('subscriptions as s').select('s.id').whereRef('s.customer_id', '=', 'c.id').where('s.starts_at', '<=', now).where('s.ends_at', '>', now)))
    .orderBy('c.id').limit(batch).execute()
}

/** Số khách đang dùng gói mà chưa có email nào để nhắc. */
export async function customersWithoutEmail(db: Database, now = new Date()): Promise<number> {
  const row = await db.selectFrom('customers as c').leftJoin('users as u', join => join.onRef('u.customer_id', '=', 'c.id').on('u.enabled', '=', 1)).select(eb => eb.fn.countAll().as('n'))
    .where('c.key_mode', '=', 'service').where('c.quota_mode', '<>', 'unlimited').where('c.email', 'is', null).where('u.verified_email', 'is', null)
    .where(({ exists, selectFrom }) => exists(selectFrom('subscriptions as s').select('s.id').whereRef('s.customer_id', '=', 'c.id').where('s.starts_at', '<=', now).where('s.ends_at', '>', now)))
    .executeTakeFirstOrThrow()
  return Number(row.n)
}

/** Worker gọi định kỳ ở chế độ company. Trả về số thư vừa xếp hàng. */
export async function queueReminders(ctx: NoticeContext, mode: CrmMode, now = new Date()): Promise<number> {
  const { db } = ctx
  if (mode !== 'company') return 0
  const { values } = await readNotificationSettings(db)
  if (!values.reminderEnabled || !await smtpConfigured(db)) return 0
  let queued = 0
  for (let after = ''; ;) {
    const customers = await activeCustomers(db, now, after)
    if (!customers.length) return queued
    after = customers.at(-1)!.id
    const ids = customers.map(row => row.id)
    const quotas = await customerQuotas(db, mode, customers, now)
    // Đã có gói nối tiếp thì hết gói này khách vẫn viết được, không cần nhắc hết hạn.
    const next = new Set((await db.selectFrom('subscriptions as s').select('s.customer_id').where('s.customer_id', 'in', ids).where('s.starts_at', '>', now)
      .where(eb => eb.not(unusedRenewal(now))).execute()).map(row => row.customer_id))
    // Mua thêm Credit rồi lại sắp hết thì nhắc lần nữa.
    const topups = new Map((await db.selectFrom('credit_topups').select(['customer_id', eb => eb.fn.countAll().as('n')]).where('customer_id', 'in', ids).where('credits', '>', '0')
      .groupBy('customer_id').execute()).map(row => [row.customer_id, Number(row.n)]))
    for (const customer of customers) {
      const to = customer.email ?? customer.verified_email
      const { balance } = quotas.get(customer.id)!
      const { plan, total, extra } = balance
      if (!to || !balance.active || !total || !('subscriptionId' in plan)) continue
      const link = customer.login ? { label: 'Xem gói của bạn', url: ctx.publicUrl + routes.plan } : undefined
      const add = async (kind: 'package_expiring' | 'package_low', key: string, notice: Omit<Notice, 'footer'> | null) => {
        if (notice && await queueNotice(db, { dedupeKey: key, kind, customerId: customer.id, to, notice: { ...notice, link, footer }, keepUntil: new Date(plan.endsAt.getTime() + 30 * dayMs) }, now)) queued++
      }
      if (!next.has(customer.id)) await add('package_expiring', `expiring:${plan.subscriptionId}`, expiringNotice(plan, customer.name, total.remaining, values, now))
      await add('package_low', `low:${plan.subscriptionId}:${topups.get(customer.id) ?? 0}`,
        lowNotice(plan, customer.name, { remaining: total.remaining, limit: total.limit, extra: extra.remaining }, values))
    }
  }
}
