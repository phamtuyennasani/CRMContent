'use server'

import { redirect } from 'next/navigation'
import { customerBalance } from '@crm/core'
import { canUse } from '@crm/core/mode'
import type { Database } from '@crm/db'
import { credit } from '@/components/articles/format'
import { date, dateTime, daysLeft, ending } from '@/components/customers/format'
import { runtime } from './runtime'
import { getSession } from './session'

export interface ShellData {
  workspace: string
  articleErrors: number
  deliveryErrors: number
  status?: { title: string, detail: string, live?: boolean }
}

async function failedJobs(db: Database, customerId?: string) {
  // Viết lại tạo bản ghi mới. Chỉ đếm lỗi chưa được thử lại.
  let query = db.selectFrom('jobs as j')
    .select(eb => eb.fn.countAll().as('n'))
    .where('j.status', '=', 'failed')
    .where(eb => eb.not(eb.exists(
      eb.selectFrom('jobs as retry').select('retry.id')
        .whereRef('retry.retry_of_job_id', '=', 'j.id')
        .whereRef('retry.customer_id', '=', 'j.customer_id')
        .where('retry.status', '!=', 'canceled')
    )))
  if (customerId) query = query.where('j.customer_id', '=', customerId)
  return Number((await query.executeTakeFirstOrThrow()).n)
}

async function customerStatus(db: Database, customerId: string, now: Date) {
  const { plan, total, unit, active, extra } = await customerBalance(db, customerId, now)
  if (plan.kind === 'none') return { title: 'Chưa có gói', detail: 'Liên hệ công ty để đăng ký' }
  if (!active && plan.kind !== 'own') return plan.startsAt && plan.startsAt > now ? { title: 'Gói chưa bắt đầu', detail: `Bắt đầu ${dateTime(plan.startsAt)}` }
    : { title: 'Gói đã hết hạn', detail: 'Liên hệ công ty để gia hạn' }
  if (!total) return {
    title: plan.kind === 'own' ? 'Dùng API key riêng' : 'Không giới hạn',
    detail: 'Không trừ lượt viết bài',
  }
  const bought = unit === 'credits' && extra.remaining > 0 ? `+ ${credit(extra.remaining, 'down')} mua thêm` : ''
  return {
    title: `Còn ${credit(total.remaining, 'down')} ${unit === 'credits' ? 'Credit' : 'bài'}`,
    detail: `${bought || `Còn ${daysLeft(total.resetsAt, now)} ngày`} · ${ending(plan)} ${date(total.resetsAt).slice(0, 5)}`,
  }
}

export async function readShell(): Promise<ShellData> {
  const { db, env } = await runtime()
  const session = await getSession()
  if (!session) redirect('/login')
  const now = new Date()
  if (session.role === 'customer') {
    const id = session.customerId
    if (!id) return { workspace: session.displayName, articleErrors: 0, deliveryErrors: 0 }
    const [customer, articleErrors, status] = await Promise.all([
      db.selectFrom('customers').select('name').where('id', '=', id).executeTakeFirstOrThrow(),
      failedJobs(db, id),
      customerStatus(db, id, now),
    ])
    return { workspace: customer.name, articleErrors, deliveryErrors: 0, status }
  }

  const workspace = env.publicUrl.host
  if (!canUse(env.mode, session.role, 'workers')) {
    return { workspace, articleErrors: await failedJobs(db), deliveryErrors: 0 }
  }
  // Việc quá hạn thuê đang chờ phục hồi, không còn chạy.
  const [articleErrors, failed, writers, senders] = await Promise.all([
    failedJobs(db),
    db.selectFrom('deliveries as d').innerJoin('jobs as j', 'j.id', 'd.job_id')
      .select(eb => eb.fn.countAll().as('n'))
      .where('d.status', '=', 'failed').where('d.event', '=', 'article.ready')
      .where('j.status', '=', 'ready').where('j.publication_canceled_at', 'is', null)
      .executeTakeFirstOrThrow(),
    db.selectFrom('jobs').select(eb => eb.fn.countAll().as('n'))
      .where('status', '=', 'writing').where('lease_expires_at', '>', now).executeTakeFirstOrThrow(),
    db.selectFrom('deliveries').select(eb => eb.fn.countAll().as('n'))
      .where('status', '=', 'sending').where('lease_expires_at', '>', now).executeTakeFirstOrThrow(),
  ])
  return {
    workspace, articleErrors, deliveryErrors: Number(failed.n),
    status: {
      live: Number(writers.n) + Number(senders.n) > 0,
      title: 'Tiến độ xuất bản',
      detail: `Đang viết ${Number(writers.n).toLocaleString('vi-VN')} · Đang giao ${Number(senders.n).toLocaleString('vi-VN')}`,
    },
  }
}
