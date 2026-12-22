import { ER_DUP_ENTRY, mysqlErrno, type Tx } from '@crm/db'
import type { PasswordConfirmed } from '../auth.ts'
import { UserError } from '../errors.ts'

/** Mỗi mục cài đặt là một dòng trong bảng settings, có revision để hai người không ghi đè nhau. */

export type Section = 'runtime' | 'smtp' | 'keywords' | 'notifications'

export const settingsConflict = () =>
  new UserError('conflict', 'Cài đặt vừa được thay đổi ở phiên khác. Tải lại để xem giá trị mới rồi lưu lại.')

export function assertAdmin(confirmed: PasswordConfirmed) {
  if (confirmed.role !== 'admin') throw new UserError('not_allowed', 'Chỉ quản trị mới đổi được cài đặt.')
}

export interface SectionRow {
  revision: number
  settings: unknown
  secret_encrypted: string | null
  policy_at: Date | null
  updated_at: Date
}

/** Khóa dòng cài đặt trong transaction và kiểm tra revision trang đang sửa. Chưa có dòng nào thì revision là 0. */
export async function lockSection(tx: Tx, section: Section, expectedRevision: number): Promise<SectionRow | undefined> {
  const row = await tx.selectFrom('settings').select(['revision', 'settings', 'secret_encrypted', 'policy_at', 'updated_at'])
    .where('section', '=', section).forUpdate().executeTakeFirst()
  if ((row?.revision ?? 0) !== expectedRevision) throw settingsConflict()
  return row
}

/** Ghi sau lockSection. Hai phiên cùng tạo dòng đầu tiên: phiên sau nhận lỗi trùng và báo xung đột. */
export async function writeSection(tx: Tx, section: Section, previous: SectionRow | undefined,
  values: { settings: unknown, secret?: string | null, policyAt?: Date | null }): Promise<number> {
  const data = {
    settings: JSON.stringify(values.settings),
    ...(values.secret !== undefined ? { secret_encrypted: values.secret } : {}),
    ...(values.policyAt !== undefined ? { policy_at: values.policyAt } : {}),
  }
  if (!previous) {
    try {
      await tx.insertInto('settings').values({ section, revision: 1, ...data }).execute()
    } catch (error) {
      if (mysqlErrno(error) === ER_DUP_ENTRY) throw settingsConflict()
      throw error
    }
    return 1
  }
  await tx.updateTable('settings').set({ ...data, revision: previous.revision + 1 }).where('section', '=', section).execute()
  return previous.revision + 1
}
