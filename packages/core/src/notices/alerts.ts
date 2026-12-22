import { withTransaction, type Database } from '@crm/db'
import { digest } from '../crypto.ts'
import { alertRecipients, readNotificationSettings } from '../settings/notifications.ts'
import { smtpConfigured } from '../settings/smtp.ts'
import { vietnamTime } from './format.ts'
import { alertFooter, queueNotice, type NoticeContext } from './outbox.ts'

/**
 * Phát hiện sự cố và báo quản trị qua email. Mỗi loại sự cố là một dòng trong system_alerts: báo lúc bắt đầu, nhắc lại mỗi ngày
 * khi chưa khắc phục, và báo khi đã hết. Worker không tự báo được việc nó dừng nên CRM kiểm tra worker, còn worker kiểm tra website.
 * Cả máy chủ hoặc database ngừng chạy thì không bên nào báo được: cần dịch vụ theo dõi bên ngoài gọi /healthz.
 */

const minute = 60_000
const day = 24 * 60 * minute
export const workerMissingMs = 5 * minute
export const websiteFailures = 3
/** Khóa AI bị từ chối thì chờ thêm cũng không tự hết, nên báo sớm hơn. */
const keyErrors = ['invalid_key', 'unauthorized']
const aiFailures = { key: 2, other: 5 }

export interface SystemAlert { name: string, title: string, detail: string, openedAt: Date }

export async function openAlerts(db: Database): Promise<SystemAlert[]> {
  const rows = await db.selectFrom('system_alerts').select(['name', 'title', 'detail', 'opened_at']).where('status', '=', 'open').orderBy('opened_at').execute()
  return rows.map(row => ({ name: row.name, title: row.title, detail: row.detail, openedAt: row.opened_at }))
}

async function recipientsFor(db: Database): Promise<string[]> {
  const { values } = await readNotificationSettings(db)
  return values.alertEnabled && await smtpConfigured(db) ? alertRecipients(db, values) : []
}

const dedupe = (name: string, at: Date, step: string, to: string) => `alert:${name}:${at.getTime()}:${step}:${digest(to.toLowerCase()).slice(0, 16)}`

/** Ghi nhận sự cố đang diễn ra. Gọi lại nhiều lần không gửi trùng: chỉ báo lúc bắt đầu và mỗi 24 giờ. */
export async function raiseAlert(ctx: NoticeContext, alert: { name: string, title: string, detail: string, /** Lúc sự cố bắt đầu, sớm hơn lúc phát hiện. */ since?: Date | undefined }, now = new Date()): Promise<void> {
  const recipients = await recipientsFor(ctx.db)
  await withTransaction(ctx.db, async tx => {
    // Tạo sẵn dòng ở trạng thái đã đóng để khóa được cả khi sự cố xảy ra lần đầu.
    await tx.insertInto('system_alerts').orIgnore().values({ name: alert.name, status: 'closed', title: alert.title, detail: alert.detail, opened_at: now }).execute()
    const row = await tx.selectFrom('system_alerts').select(['status', 'opened_at', 'notified_at']).where('name', '=', alert.name).forUpdate().executeTakeFirstOrThrow()
    const started = row.status === 'open' ? row.opened_at : alert.since ?? now
    const last = row.status === 'open' ? row.notified_at : null
    const due = recipients.length > 0 && (!last || last.getTime() <= now.getTime() - day)
    await tx.updateTable('system_alerts').set({
      status: 'open', title: alert.title, detail: alert.detail.slice(0, 1000), opened_at: started, notified_at: due ? now : last, closed_at: null,
    }).where('name', '=', alert.name).execute()
    if (!due) return
    for (const to of recipients) {
      await queueNotice(tx, {
        dedupeKey: dedupe(alert.name, started, String(now.getTime()), to), kind: 'system_alert', to, keepUntil: new Date(now.getTime() + 90 * day),
        notice: {
          subject: `${last ? 'Chưa khắc phục: ' : 'Cảnh báo: '}${alert.title}`, title: alert.title,
          lines: [alert.detail, `Bắt đầu lúc ${vietnamTime(started)}. CRM gửi thêm một thư khi đã khắc phục, và nhắc lại mỗi ngày nếu chưa.`],
          link: { label: 'Mở CRM', url: ctx.publicUrl }, footer: alertFooter,
        },
      }, now)
    }
  })
}

/** Sự cố đã hết. quiet: đóng mà không gửi thư, khi không có gì chứng tỏ đã khắc phục. */
export async function clearAlert(ctx: NoticeContext, name: string, now = new Date(), quiet = false): Promise<void> {
  // Gần như lúc nào cũng không có sự cố, nên chỉ mở transaction khi cần.
  const open = await ctx.db.selectFrom('system_alerts').select('name').where('name', '=', name).where('status', '=', 'open').executeTakeFirst()
  if (!open) return
  const recipients = await recipientsFor(ctx.db)
  await withTransaction(ctx.db, async tx => {
    const row = await tx.selectFrom('system_alerts').selectAll().where('name', '=', name).forUpdate().executeTakeFirst()
    if (row?.status !== 'open') return
    await tx.updateTable('system_alerts').set({ status: 'closed', closed_at: now }).where('name', '=', name).execute()
    if (quiet || !row.notified_at) return
    for (const to of recipients) {
      await queueNotice(tx, {
        dedupeKey: dedupe(name, row.opened_at, 'closed', to), kind: 'system_recovered', to, keepUntil: new Date(now.getTime() + 90 * day),
        notice: {
          subject: `Đã khắc phục: ${row.title}`, title: 'Đã hoạt động lại', lines: [`Sự cố "${row.title}" bắt đầu lúc ${vietnamTime(row.opened_at)} đã hết lúc ${vietnamTime(now)}.`],
          footer: alertFooter,
        },
      }, now)
    }
  })
}

/** Worker còn hoạt động không: nhịp gần nhất chưa hết hạn. */
export async function workerAlive(db: Database, now = new Date()): Promise<boolean> {
  return Boolean(await db.selectFrom('worker_heartbeats').select('id').where('expires_at', '>', now).where('accepting_work', '=', 1).limit(1).executeTakeFirst())
}

/** Trạng thái giữ trong bộ nhớ của tiến trình đang kiểm tra. */
export interface Watch { missingSince?: Date | undefined, failures?: number, failingSince?: Date | undefined }

/** CRM gọi mỗi phút. Chờ vài phút mới báo để khởi động lại hoặc cập nhật phiên bản không gửi thư. */
export async function checkWorker(ctx: NoticeContext, watch: Watch, now = new Date()): Promise<void> {
  if (await workerAlive(ctx.db, now)) {
    watch.missingSince = undefined
    return clearAlert(ctx, 'worker', now)
  }
  watch.missingSince ??= now
  if (now.getTime() - watch.missingSince.getTime() < workerMissingMs) return
  const waiting = Number((await ctx.db.selectFrom('jobs').select(eb => eb.fn.countAll().as('n')).where('status', '=', 'queued').executeTakeFirstOrThrow()).n)
  // Worker bị tắt đột ngột để lại nhịp cuối cùng. Dừng bình thường thì không, lấy lúc bắt đầu không thấy worker.
  const { last } = await ctx.db.selectFrom('worker_heartbeats').select(eb => eb.fn.max('heartbeat_at').as('last')).executeTakeFirstOrThrow()
  await raiseAlert(ctx, {
    name: 'worker', title: 'Worker đã dừng', since: last ?? watch.missingSince,
    detail: `Không có worker nào hoạt động, nên bài mới không được viết và không được giao về website.${waiting ? ` Đang có ${waiting.toLocaleString('vi-VN')} bài chờ viết.` : ''} Khởi động lại dịch vụ worker trên máy chủ và xem nhật ký của dịch vụ.`,
  }, now)
}

/** Worker gọi mỗi phút: mở /healthz qua địa chỉ công khai, nên phát hiện cả lỗi tên miền, chứng chỉ và máy chủ web. */
export async function checkWebsite(ctx: NoticeContext, watch: Watch, now = new Date(), request: typeof fetch = fetch): Promise<void> {
  let problem: string | undefined
  try {
    const response = await request(`${ctx.publicUrl}/healthz`, { signal: AbortSignal.timeout(15_000), redirect: 'manual', headers: { accept: 'application/json', 'user-agent': 'CRMContent-worker' } })
    const body = await response.json().catch(() => null) as { website?: unknown } | null
    if (body?.website !== true) problem = `trả về mã ${response.status}`
  } catch (error) {
    problem = error instanceof Error && error.name === 'TimeoutError' ? 'không trả lời sau 15 giây' : 'không kết nối được'
  }
  if (!problem) {
    watch.failures = 0
    watch.failingSince = undefined
    return clearAlert(ctx, 'website', now)
  }
  watch.failures = (watch.failures ?? 0) + 1
  watch.failingSince ??= now
  if (watch.failures < websiteFailures) return
  await raiseAlert(ctx, {
    name: 'website', title: 'Không mở được trang CRM', since: watch.failingSince,
    detail: `${ctx.publicUrl} ${problem} trong ${watch.failures} lần kiểm tra liên tiếp. Khách không đăng nhập và không viết bài từ website được. Kiểm tra dịch vụ CRM, Nginx, tên miền và chứng chỉ.`,
  }, now)
}

/** Worker gọi mỗi phút. Chỉ xét key của hệ thống; key riêng của khách lỗi là việc của khách. */
export async function checkProviders(ctx: NoticeContext, now = new Date()): Promise<void> {
  const { db } = ctx
  const since = new Date(now.getTime() - day)
  const open = new Set((await openAlerts(db)).map(alert => alert.name))
  const providers = await db.selectFrom('ai_providers').select(['code', 'display_name']).where('enabled', '=', 1).execute()
  // Nhà cung cấp đã xóa hoặc đã tắt thì không còn gì để khắc phục.
  for (const name of open) if (name.startsWith('ai:') && !providers.some(provider => name === `ai:${provider.code}`)) await clearAlert(ctx, name, now, true)
  for (const provider of providers) {
    const name = `ai:${provider.code}`
    const calls = await db.selectFrom('ai_calls').select(['status', 'error_code', 'error_message', 'requested_at'])
      .where('provider_code', '=', provider.code).where('key_mode', '=', 'service').where('status', 'in', ['succeeded', 'failed']).where('requested_at', '>=', since)
      .orderBy('requested_at', 'desc').orderBy('id').limit(aiFailures.other).execute()
    const success = calls.findIndex(call => call.status === 'succeeded')
    const streak = success < 0 ? calls.length : success
    const latest = calls[0]
    if (!latest) {
      // Không còn lần gọi nào trong 24 giờ: không biết đã khắc phục hay chưa.
      if (open.has(name)) await clearAlert(ctx, name, now, true)
    } else if (streak === 0) await clearAlert(ctx, name, now)
    else if (open.has(name) || streak >= (keyErrors.includes(latest.error_code ?? '') ? aiFailures.key : aiFailures.other)) {
      await raiseAlert(ctx, {
        name, title: `Nhà cung cấp AI ${provider.display_name} lỗi liên tục`, since: calls[streak - 1]!.requested_at,
        detail: `${streak >= aiFailures.other ? `Ít nhất ${streak}` : streak} lần gọi gần nhất đều lỗi, lần cuối lúc ${vietnamTime(latest.requested_at)}.${latest.error_message ? ` Lỗi: ${latest.error_message.slice(0, 300)}` : ''} Kiểm tra API key và số dư tài khoản ở Nhà cung cấp API.`,
      }, now)
    }
  }
}
