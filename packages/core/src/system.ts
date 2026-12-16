import { randomUUID } from 'node:crypto'
import { withTransaction, type Database, type Tx } from '@crm/db'
import { seal, unseal } from './crypto.ts'
import type { CrmMode } from './mode.ts'

const encryptionCheckName = 'encryption_check'
const encryptionCheckValue = 'crm-content:encryption-check:v1'
const modeName = 'crm_mode'
const ownerName = 'owner_customer_id'

export class SystemError extends Error {
  override name = 'SystemError'
  readonly code: 'encryption_key_mismatch' | 'encryption_context_missing' | 'mode_change_refused' | 'mode_missing' | 'mode_mismatch'
  constructor(code: SystemError['code'], message: string) {
    super(message)
    this.code = code
  }
}

/**
 * Lưu một giá trị đã mã hóa để biết ENCRYPTION_KEY có đúng với database không.
 * Chỉ lệnh cài đặt và CRM được tạo giá trị này; worker chỉ kiểm tra.
 */
export async function ensureEncryptionContext(db: Database, key: Buffer, options: { initialize: boolean }) {
  if (options.initialize) {
    await db.insertInto('system_meta').orIgnore()
      .values({ name: encryptionCheckName, content: seal(encryptionCheckValue, key) }).execute()
  }
  const row = await db.selectFrom('system_meta').select('content').where('name', '=', encryptionCheckName).executeTakeFirst()
  if (!row) {
    throw new SystemError('encryption_context_missing', 'Database chưa được cài đặt. Chạy "pnpm crm setup" trước khi chạy worker.')
  }
  let value: string | undefined
  try { value = unseal(row.content, key) } catch { /* Sai khóa. */ }
  if (value !== encryptionCheckValue) {
    throw new SystemError('encryption_key_mismatch', 'ENCRYPTION_KEY không khớp với database. Khôi phục đúng khóa đã dùng khi cài đặt; không tạo khóa mới, vì mọi API key đã lưu sẽ không đọc được.')
  }
}

export interface ModeChange {
  previous: CrmMode | null
  current: CrmMode
}

/**
 * Ghi chế độ đang chạy và kiểm tra việc đổi chế độ. Chế độ single cần đúng một
 * khách hàng ẩn: tạo mới nếu chưa có, từ chối nếu database đang có nhiều khách.
 */
export async function applyMode(db: Database, mode: CrmMode): Promise<ModeChange> {
  return withTransaction(db, async tx => {
    // Lấy khóa ghi ngay cả khi dòng đã tồn tại. Giữ nguyên content để đọc đúng chế độ trước đó.
    await tx.insertInto('system_meta').values({ name: modeName, content: '' }).onDuplicateKeyUpdate({ name: modeName }).execute()
    const row = await tx.selectFrom('system_meta').select('content').where('name', '=', modeName).forUpdate().executeTakeFirstOrThrow()
    const previous = row.content === 'single' || row.content === 'company' ? row.content : null

    if (mode === 'single') {
      const customers = await tx.selectFrom('customers').select('id').limit(2).execute()
      const logins = await tx.selectFrom('users').select('id').where('role', '=', 'customer').limit(1).execute()
      if (customers.length > 1 || logins.length) {
        throw new SystemError('mode_change_refused', customers.length > 1
          ? 'Không chuyển được sang CRM_MODE=single vì database có nhiều hơn một khách hàng. Giữ CRM_MODE=company, hoặc xóa bớt khách hàng trước.'
          : 'Không chuyển được sang CRM_MODE=single vì còn tài khoản đăng nhập của khách hàng. Xóa các tài khoản đó trước.')
      }
      let ownerId = customers[0]?.id
      if (!ownerId) {
        ownerId = randomUUID()
        await tx.insertInto('customers').values({
          id: ownerId, name: 'Chủ website', key_mode: 'service', quota_mode: 'unlimited', allow_images: 1,
        }).execute()
      }
      await tx.insertInto('system_meta').values({ name: ownerName, content: ownerId })
        .onDuplicateKeyUpdate({ content: ownerId }).execute()
    } else {
      await tx.deleteFrom('system_meta').where('name', '=', ownerName).execute()
    }

    if (previous !== mode) await tx.updateTable('system_meta').set({ content: mode }).where('name', '=', modeName).execute()
    return { previous, current: mode }
  })
}

/** Chế độ đang ghi trong database (worker đã kiểm khớp với env khi khởi động). */
export async function crmMode(db: Database | Tx): Promise<CrmMode> {
  const row = await db.selectFrom('system_meta').select('content').where('name', '=', modeName).executeTakeFirst()
  return row?.content === 'company' ? 'company' : 'single'
}

/** Worker phải chạy cùng chế độ với CRM. */
export async function assertMode(db: Database, mode: CrmMode) {
  const row = await db.selectFrom('system_meta').select('content').where('name', '=', modeName).executeTakeFirst()
  if (!row?.content) throw new SystemError('mode_missing', 'Database chưa ghi chế độ chạy. Chạy "pnpm crm setup" hoặc khởi động CRM trước.')
  if (row.content !== mode) {
    throw new SystemError('mode_mismatch', `Worker đang đặt CRM_MODE=${mode} nhưng CRM đang chạy CRM_MODE=${row.content}. Sửa env của worker cho giống CRM rồi chạy lại.`)
  }
}

/** Khách hàng ẩn của chế độ single. */
export async function ownerCustomerId(db: Database): Promise<string | null> {
  const row = await db.selectFrom('system_meta').select('content').where('name', '=', ownerName).executeTakeFirst()
  return row?.content ?? null
}
