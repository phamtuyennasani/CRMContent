import { withTransaction, type Database } from '@crm/db'
import { z } from 'zod'
import { emailSchema } from '../accounts.ts'
import type { PasswordConfirmed } from '../auth.ts'
import { UserError } from '../errors.ts'
import { assertAdmin, lockSection, writeSection } from './store.ts'

/** Cài đặt → Thông báo: cảnh báo hệ thống cho quản trị và email nhắc khách về gói (chế độ company). Gửi qua SMTP đã cấu hình. */

export const reminderLimits = { reminderDays: { min: 1, max: 30 }, reminderPercent: { min: 1, max: 50 } } as const

export interface NotificationValues {
  /** Gửi email khi worker dừng, website không mở được hoặc nhà cung cấp AI lỗi liên tục. */
  alertEnabled: boolean
  /** Email nhận cảnh báo. Rỗng: mọi quản trị đang hoạt động có email đã xác minh. */
  alertEmail: string
  /** Gửi email nhắc khách khi gói sắp hết hạn hoặc sắp hết số bài, số Credit. */
  reminderEnabled: boolean
  /** Nhắc trước khi hết hạn chừng này ngày. */
  reminderDays: number
  /** Nhắc khi còn từ chừng này phần trăm trở xuống. */
  reminderPercent: number
}

export const defaultNotifications: NotificationValues = { alertEnabled: true, alertEmail: '', reminderEnabled: true, reminderDays: 3, reminderPercent: 10 }

const whole = (label: string, { min, max }: { min: number, max: number }) => {
  const message = `${label} là số nguyên từ ${min} đến ${max}.`
  return z.union([z.number(), z.string().trim().regex(/^\d+$/, message).transform(Number)], message).pipe(z.number().int(message).min(min, message).max(max, message))
}

const schema = z.object({
  alertEnabled: z.boolean(),
  alertEmail: z.union([z.literal(''), emailSchema]),
  reminderEnabled: z.boolean(),
  reminderDays: whole('Số ngày nhắc trước', reminderLimits.reminderDays),
  reminderPercent: whole('Phần trăm còn lại', reminderLimits.reminderPercent),
})

export interface NotificationView { values: NotificationValues, revision: number, updatedAt: Date | null }

export async function readNotificationSettings(db: Database): Promise<NotificationView> {
  const row = await db.selectFrom('settings').select(['revision', 'settings', 'updated_at']).where('section', '=', 'notifications').executeTakeFirst()
  // Dữ liệu đã lưu không đọc được thì dùng mặc định, để cảnh báo không bị tắt ngầm.
  const parsed = schema.safeParse(row?.settings)
  return { values: parsed.success ? parsed.data : defaultNotifications, revision: row?.revision ?? 0, updatedAt: row?.updated_at ?? null }
}

export interface NotificationInput {
  revision: number
  values: Omit<NotificationValues, 'reminderDays' | 'reminderPercent'> & { reminderDays: number | string, reminderPercent: number | string }
}

export async function saveNotificationSettings(db: Database, confirmed: PasswordConfirmed, input: NotificationInput): Promise<void> {
  assertAdmin(confirmed)
  const parsed = schema.safeParse(input.values)
  if (!parsed.success) throw new UserError('invalid_input', parsed.error.issues[0]?.message ?? 'Kiểm tra lại cài đặt thông báo.')
  await withTransaction(db, async tx => {
    const row = await lockSection(tx, 'notifications', input.revision)
    await writeSection(tx, 'notifications', row, { settings: parsed.data })
  })
}

/** Người nhận cảnh báo hệ thống theo cài đặt. Rỗng: chưa có ai nhận. */
export async function alertRecipients(db: Database, values: Pick<NotificationValues, 'alertEmail'>): Promise<string[]> {
  if (values.alertEmail) return [values.alertEmail]
  const rows = await db.selectFrom('users').select('verified_email').where('role', '=', 'admin').where('enabled', '=', 1)
    .where('verified_email', 'is not', null).orderBy('created_at').orderBy('id').limit(20).execute()
  return rows.map(row => row.verified_email!)
}
