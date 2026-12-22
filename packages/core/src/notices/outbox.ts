import { randomUUID } from 'node:crypto'
import type { Database, Tx } from '@crm/db'
import { UserError } from '../errors.ts'
import { MailError, smtpMailer, type Notice, type NoticeMailer } from '../mail.ts'
import { alertRecipients, readNotificationSettings } from '../settings/notifications.ts'
import { loadSmtp } from '../settings/smtp.ts'

/**
 * Hàng đợi email thông báo. Ghi vào bảng notifications trước rồi mới gửi, nên máy chủ email lỗi thì gửi lại được,
 * và dedupe_key giữ cho mỗi việc chỉ báo một lần dù nhiều tiến trình cùng kiểm tra.
 */

export interface NoticeContext {
  db: Database
  encryptionKey: Buffer
  /** Gốc của PUBLIC_URL, để tạo liên kết về CRM. */
  publicUrl: string
  /** Thay được trong test. */
  mailer?: NoticeMailer
}

export type NoticeKind = 'package_expiring' | 'package_low' | 'system_alert' | 'system_recovered'
export const noticeLabel: Record<NoticeKind, string> = {
  package_expiring: 'Nhắc gói sắp hết hạn', package_low: 'Nhắc sắp hết hạn mức', system_alert: 'Cảnh báo hệ thống', system_recovered: 'Báo đã khắc phục',
}

export interface QueuedNotice {
  dedupeKey: string
  kind: NoticeKind
  customerId?: string
  to: string
  notice: Notice
  /** Dòng này giữ tới lúc nào để không báo lại. */
  keepUntil: Date
}

const minute = 60_000
const maxAttempts = 5
/** Để lâu hơn thì nội dung không còn đúng: không gửi nữa. */
const maxAge = 24 * 60 * minute

/** Trả về true nếu việc này chưa từng được báo. */
export async function queueNotice(db: Database | Tx, item: QueuedNotice, now = new Date()): Promise<boolean> {
  const result = await db.insertInto('notifications').orIgnore().values({
    id: randomUUID(), dedupe_key: item.dedupeKey, kind: item.kind, customer_id: item.customerId ?? null, recipient: item.to,
    content: JSON.stringify(item.notice), next_attempt_at: now, created_at: now, expires_at: item.keepUntil,
  }).executeTakeFirst()
  return Number(result.numInsertedOrUpdatedRows ?? 0) > 0
}

/**
 * Gửi các email tới lượt, lần lượt từng thư. CRM và worker đều gọi, để worker dừng thì CRM vẫn báo được và ngược lại.
 * Mỗi thư được giữ chỗ bằng cách dời lần thử sau trước khi gửi; tiến trình chết giữa chừng thì thư được gửi lại sau.
 */
export async function sendNotices(ctx: NoticeContext, now = new Date(), limit = 20): Promise<{ sent: number, failed: number }> {
  const { db } = ctx
  const outcome = { sent: 0, failed: 0 }
  const rows = await db.selectFrom('notifications').select(['id', 'recipient', 'content', 'attempt_count', 'next_attempt_at', 'created_at'])
    .where('status', '=', 'pending').where('next_attempt_at', '<=', now).orderBy('next_attempt_at').limit(limit).execute()
  if (!rows.length) return outcome
  let smtp
  let blocked: string | undefined
  try {
    smtp = await loadSmtp(db, ctx.encryptionKey)
    if (!smtp) blocked = 'Chưa cấu hình SMTP.'
  } catch (error) {
    if (!(error instanceof MailError)) throw error
    blocked = error.message
  }
  for (const row of rows) {
    const attempt = row.attempt_count + 1
    const claimed = await db.updateTable('notifications').set({ attempt_count: attempt, next_attempt_at: new Date(now.getTime() + attempt * 10 * minute) })
      .where('id', '=', row.id).where('status', '=', 'pending').where('attempt_count', '=', row.attempt_count).executeTakeFirst()
    if (!claimed.numUpdatedRows) continue
    let problem = blocked
    const expired = row.created_at.getTime() < now.getTime() - maxAge
    if (expired) problem ??= 'Quá 24 giờ chưa gửi được.'
    else if (smtp) {
      try {
        await (ctx.mailer ?? smtpMailer).sendNotice(smtp, { ...(row.content as unknown as Notice), to: row.recipient })
        problem = undefined
      } catch (error) { problem = error instanceof MailError ? error.message : 'Không gửi được email.' }
    }
    if (problem === undefined) {
      outcome.sent++
      await db.updateTable('notifications').set({ status: 'sent', sent_at: new Date(), error_message: null }).where('id', '=', row.id).execute()
    } else {
      const failed = expired || attempt >= maxAttempts
      if (failed) outcome.failed++
      await db.updateTable('notifications').set({ error_message: problem.slice(0, 500), ...(failed ? { status: 'failed' as const } : {}) }).where('id', '=', row.id).execute()
    }
  }
  return outcome
}

/** Nút "Gửi thử": gửi ngay tới người nhận cảnh báo đang lưu, không qua hàng đợi. Trả về các địa chỉ đã gửi. */
export async function sendTestNotice(ctx: NoticeContext): Promise<string[]> {
  const { db } = ctx
  const { values } = await readNotificationSettings(db)
  const recipients = await alertRecipients(db, values)
  if (!recipients.length) throw new UserError('not_available', 'Chưa có email nhận cảnh báo. Nhập email hoặc xác minh email của tài khoản quản trị.')
  try {
    const smtp = await loadSmtp(db, ctx.encryptionKey)
    if (!smtp) throw new UserError('not_available', 'Lưu cấu hình SMTP trước khi gửi thử.')
    for (const to of recipients) {
      await (ctx.mailer ?? smtpMailer).sendNotice(smtp, {
        to, subject: 'Email thử từ Bàn biên tập', title: 'Email thông báo đã hoạt động',
        lines: ['Đây là thư thử gửi từ Cài đặt → Thông báo. Cảnh báo hệ thống sẽ được gửi tới địa chỉ này.'],
        footer: alertFooter,
      })
    }
  } catch (error) {
    if (error instanceof MailError) throw new UserError('not_available', error.message)
    throw error
  }
  return recipients
}

export const alertFooter = 'Bạn nhận thư này vì địa chỉ này được đặt để nhận cảnh báo hệ thống của CRM. Đổi ở Cài đặt → Thông báo.'

export interface SentNotice { id: string, kind: NoticeKind, recipient: string, subject: string, status: 'pending' | 'sent' | 'failed', error: string | null, createdAt: Date, sentAt: Date | null }

/** Các thông báo gần đây cho trang Cài đặt → Thông báo. */
export async function recentNotices(db: Database, limit = 20): Promise<SentNotice[]> {
  const rows = await db.selectFrom('notifications').select(['id', 'kind', 'recipient', 'content', 'status', 'error_message', 'created_at', 'sent_at'])
    .orderBy('created_at', 'desc').orderBy('id').limit(limit).execute()
  return rows.map(row => ({
    id: row.id, kind: row.kind as NoticeKind, recipient: row.recipient, subject: (row.content as unknown as Notice).subject, status: row.status,
    error: row.error_message, createdAt: row.created_at, sentAt: row.sent_at,
  }))
}
