import { withTransaction, type Database } from '@crm/db'
import { z } from 'zod'
import { emailSchema } from '../accounts.ts'
import type { PasswordConfirmed } from '../auth.ts'
import { seal, unseal } from '../crypto.ts'
import { UserError } from '../errors.ts'
import { MailError, smtpMailer, type Mailer, type SmtpConfig } from '../mail.ts'
import { assertAdmin, lockSection, settingsConflict, writeSection } from './store.ts'

/**
 * Cài đặt → Email / SMTP: máy chủ gửi mã đăng nhập (OTP). Mật khẩu SMTP mã hóa bằng ENCRYPTION_KEY,
 * không bao giờ trả về giao diện. Đã lưu SMTP thì đăng nhập trên thiết bị mới phải nhập mã gửi qua email.
 */

export type SmtpValues = Omit<SmtpConfig, 'password'>

export interface SmtpView {
  /** null: chưa cấu hình. */
  values: SmtpValues | null
  passwordSet: boolean
  revision: number
  updatedAt: Date | null
}

const noControl = (value: string) => !/[\u0000-\u001f\u007f]/.test(value)

const valuesSchema = z.object({
  host: z.string().trim().toLowerCase().min(1, 'Nhập máy chủ SMTP.').max(253, 'Tên máy chủ SMTP quá dài.')
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$|^\d{1,3}(?:\.\d{1,3}){3}$/, 'Máy chủ SMTP là tên miền hoặc địa chỉ IPv4, ví dụ smtp.gmail.com.'),
  port: z.union([z.number(), z.string().trim().regex(/^\d+$/, 'Cổng SMTP là số.').transform(Number)])
    .pipe(z.number().int('Cổng SMTP là số nguyên.').min(1, 'Cổng SMTP từ 1 đến 65535.').max(65535, 'Cổng SMTP từ 1 đến 65535.')),
  security: z.enum(['ssl', 'starttls'], 'Chọn kiểu bảo mật SSL/TLS hoặc STARTTLS.'),
  fromEmail: emailSchema,
  username: z.string().trim().max(254, 'Tên đăng nhập SMTP quá dài.').refine(noControl, 'Tên đăng nhập SMTP có ký tự không hợp lệ.'),
})

/** Dữ liệu đã lưu không đọc được thì coi như chưa cấu hình trên giao diện, để quản trị lưu lại. */
function storedValues(raw: unknown): SmtpValues | null {
  const parsed = valuesSchema.safeParse(raw)
  return parsed.success ? parsed.data : null
}

export async function readSmtpSettings(db: Database): Promise<SmtpView> {
  const row = await db.selectFrom('settings').select(['revision', 'settings', 'secret_encrypted', 'updated_at']).where('section', '=', 'smtp').executeTakeFirst()
  return {
    values: row ? storedValues(row.settings) : null, passwordSet: Boolean(row?.secret_encrypted),
    revision: row?.revision ?? 0, updatedAt: row?.updated_at ?? null,
  }
}

/** Đã lưu SMTP chưa. Có thì đăng nhập bắt buộc OTP (với tài khoản có email đã xác minh). */
export async function smtpConfigured(db: Database): Promise<boolean> {
  return Boolean(await db.selectFrom('settings').select('section').where('section', '=', 'smtp').executeTakeFirst())
}

/**
 * Cấu hình để gửi thư, hoặc null khi chưa lưu SMTP. Đã lưu mà không đọc được (sai khóa, dữ liệu hỏng)
 * thì báo lỗi, không coi là chưa cấu hình: như vậy OTP không bị tắt ngầm.
 */
export async function loadSmtp(db: Database, encryptionKey: Buffer): Promise<SmtpConfig | null> {
  const row = await db.selectFrom('settings').select(['settings', 'secret_encrypted']).where('section', '=', 'smtp').executeTakeFirst()
  if (!row) return null
  const values = storedValues(row.settings)
  let password: string | null = null
  try { password = row.secret_encrypted ? unseal(row.secret_encrypted, encryptionKey) : null } catch { /* Báo lỗi bên dưới. */ }
  if (!values || (row.secret_encrypted && password === null)) {
    throw new MailError('mail_unavailable', 'Cấu hình SMTP đã lưu không đọc được. Quản trị cần lưu lại ở Cài đặt → Email / SMTP.')
  }
  return { ...values, password }
}

export interface SmtpInput {
  revision: number
  values: Omit<SmtpValues, 'port'> & { port: number | string, password?: string }
}

/**
 * Bỏ trống mật khẩu thì giữ mật khẩu cũ, nhưng chỉ khi máy chủ, cổng và tên đăng nhập không đổi,
 * để mật khẩu cũ không bị gửi tới một máy chủ khác.
 */
export async function saveSmtpSettings(db: Database, encryptionKey: Buffer, confirmed: PasswordConfirmed, input: SmtpInput): Promise<SmtpView> {
  assertAdmin(confirmed)
  const parsed = valuesSchema.safeParse(input.values)
  if (!parsed.success) throw new UserError('invalid_input', parsed.error.issues[0]?.message ?? 'Kiểm tra lại cấu hình SMTP.')
  const values = parsed.data
  const password = input.values.password ?? ''
  if (password.length > 1024 || !noControl(password)) throw new UserError('invalid_input', 'Mật khẩu SMTP không hợp lệ.')
  await withTransaction(db, async tx => {
    const row = await lockSection(tx, 'smtp', input.revision)
    const previous = row ? storedValues(row.settings) : null
    let secret: string | null = null
    if (values.username) {
      if (password) secret = seal(password, encryptionKey)
      else if (row?.secret_encrypted && previous && previous.host === values.host && previous.port === values.port && previous.username === values.username) {
        secret = row.secret_encrypted
      } else throw new UserError('invalid_input', 'Nhập mật khẩu SMTP. Đổi máy chủ, cổng hoặc tên đăng nhập thì phải nhập lại mật khẩu.')
    }
    await writeSection(tx, 'smtp', row, { settings: values, secret })
  })
  return readSmtpSettings(db)
}

/** "Kiểm tra kết nối": kết nối, mã hóa và đăng nhập bằng cấu hình đã lưu, không gửi thư. */
export async function testSmtpSettings(db: Database, encryptionKey: Buffer, input: { revision: number }, mailer: Mailer = smtpMailer): Promise<void> {
  const view = await readSmtpSettings(db)
  if (view.revision !== input.revision) throw settingsConflict()
  let config: SmtpConfig | null
  try { config = await loadSmtp(db, encryptionKey) } catch (error) {
    if (error instanceof MailError) throw new UserError('not_available', error.message)
    throw error
  }
  if (!config) throw new UserError('not_available', 'Lưu cấu hình SMTP trước khi kiểm tra.')
  try { await mailer.verify(config) } catch (error) {
    if (error instanceof MailError) throw new UserError('not_available', error.message)
    throw error
  }
}

/** Lệnh "pnpm crm smtp-off": bỏ cấu hình SMTP khi máy chủ email hỏng và không ai đăng nhập được. */
export async function clearSmtpSettings(db: Database): Promise<boolean> {
  const result = await db.deleteFrom('settings').where('section', '=', 'smtp').executeTakeFirst()
  return Number(result.numDeletedRows) > 0
}
