import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ER_DUP_ENTRY, mysqlErrno, type Database } from '@crm/db'
import { hashPassword } from './crypto.ts'

export const usernameSchema = z.string().trim().toLowerCase()
  .regex(/^[\w.@-]{3,100}$/, 'Tên đăng nhập dài 3–100 ký tự, chỉ gồm chữ không dấu, số và . _ @ -')
export const emailSchema = z.string().trim().toLowerCase().max(254, 'Email quá dài.').pipe(z.email('Email không hợp lệ.'))
export const passwordSchema = z.string()
  .min(12, 'Mật khẩu cần ít nhất 12 ký tự.')
  .max(256, 'Mật khẩu tối đa 256 ký tự.')
export const displayNameSchema = z.string().trim().min(1, 'Nhập tên hiển thị.').max(120, 'Tên hiển thị tối đa 120 ký tự.')

export class AccountError extends Error {
  override name = 'AccountError'
  readonly code: 'account_exists' | 'invalid_input'
  constructor(code: AccountError['code'], message: string) { super(message); this.code = code }
}

export interface NewAdmin {
  username: string
  email: string
  password: string
  displayName?: string
}

export function parseNewAdmin(input: NewAdmin): Required<NewAdmin> {
  const result = z.object({ username: usernameSchema, email: emailSchema, password: passwordSchema, displayName: displayNameSchema.optional() })
    .safeParse(input)
  if (!result.success) throw new AccountError('invalid_input', result.error.issues.map(issue => issue.message).join(' '))
  return { ...result.data, displayName: result.data.displayName ?? result.data.username }
}

/** Email của quản trị được coi là đã xác minh, vì chính người cài đặt nhập vào. */
export async function createAdmin(db: Database, input: NewAdmin): Promise<string> {
  const admin = parseNewAdmin(input)
  const id = randomUUID()
  try {
    await db.insertInto('users').values({
      id, role: 'admin', customer_id: null, username: admin.username, display_name: admin.displayName,
      email: admin.email, email_verified_at: new Date(), email_revision: 1,
      password_hash: await hashPassword(admin.password), enabled: 1,
    }).execute()
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new AccountError('account_exists', 'Tên đăng nhập hoặc email đã được sử dụng.')
    throw error
  }
  return id
}

export async function hasAdmin(db: Database): Promise<boolean> {
  return Boolean(await db.selectFrom('users').select('id').where('role', '=', 'admin').where('enabled', '=', 1).executeTakeFirst())
}
