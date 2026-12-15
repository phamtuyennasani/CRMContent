import { randomUUID } from 'node:crypto'
import { withTransaction, type Database } from '@crm/db'
import { digest } from '../crypto.ts'
import { notFound, requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'

/**
 * "Cho widget dùng key đã lưu trong CRM" (khách cá nhân, chế độ company).
 * Widget chỉ nhận một mã quyền theo website và tên model; key, Base URL và id kết nối ở lại máy chủ.
 * Thay hoặc xóa key, đổi token, khóa ký hay tên miền đều làm mất quyền.
 */

export interface WidgetKeyState {
  /** Khách có tài khoản đăng nhập đang bật và ít nhất một key viết bài. */
  available: boolean
  connections: { id: string, name: string, model: string }[]
  /** Key đang cho widget dùng, hoặc null. */
  connectionId: string | null
  /** Gửi lại khi lưu, để chắc người dùng xác nhận đúng trạng thái đang thấy. */
  revision: string
}

async function load(db: Database, customerId: string, siteId: string) {
  const site = await db.selectFrom('sites').select(['id', 'customer_id', 'domain', 'token_hash', 'signing_public_key'])
    .where('id', '=', siteId).where('customer_id', '=', customerId).executeTakeFirst()
  if (!site) throw notFound('website')
  const login = await db.selectFrom('users').select('enabled').where('customer_id', '=', customerId).executeTakeFirst()
  const connections = await db.selectFrom('customer_ai_connections').select(['id', 'name', 'model'])
    .where('customer_id', '=', customerId).where('purpose', '=', 'text').orderBy('created_at').orderBy('id').execute()
  const grant = await db.selectFrom('site_widget_keys').select(['id', 'connection_id']).where('site_id', '=', siteId).executeTakeFirst()
  const revision = digest(JSON.stringify([site.id, site.customer_id, site.domain, site.token_hash, site.signing_public_key,
    grant?.id ?? null, grant?.connection_id ?? null, connections.map(connection => connection.id)]))
  return { site, available: login?.enabled === 1 && connections.length > 0, connections, grant, revision }
}

export async function widgetKeyState(db: Database, mode: CrmMode, customerId: string, siteId: string): Promise<WidgetKeyState> {
  requireCompany(mode, 'Cho widget dùng key riêng')
  const state = await load(db, customerId, siteId)
  return {
    available: state.available, connections: state.connections,
    connectionId: state.available ? state.grant?.connection_id ?? null : null, revision: state.revision,
  }
}

/** Bật (connectionId) hoặc tắt (null). Phí AI khi widget dùng key này tính vào key của khách. */
export async function setWidgetKey(db: Database, mode: CrmMode, customerId: string, siteId: string, connectionId: string | null, expectedRevision: string): Promise<void> {
  requireCompany(mode, 'Cho widget dùng key riêng')
  await withTransaction(db, async tx => {
    // Khóa website để hai lần lưu cùng lúc không tạo hai quyền.
    const locked = await tx.selectFrom('sites').select('id').where('id', '=', siteId).where('customer_id', '=', customerId).forUpdate().executeTakeFirst()
    if (!locked) throw notFound('website')
    const state = await load(tx as unknown as Database, customerId, siteId)
    if (state.revision !== expectedRevision) throw new UserError('conflict', 'Website hoặc API key vừa thay đổi. Tải lại trang rồi xác nhận lại.')
    await tx.deleteFrom('site_widget_keys').where('site_id', '=', siteId).execute()
    if (connectionId === null) return
    if (!state.available) throw new UserError('not_available', 'Cần tài khoản đăng nhập đang bật và ít nhất một API key viết bài.')
    if (!state.connections.some(connection => connection.id === connectionId)) throw notFound('API key')
    await tx.insertInto('site_widget_keys').values({ site_id: siteId, id: randomUUID(), connection_id: connectionId }).execute()
  })
}

/** Cho API widget: kết nối được phép theo mã quyền, nếu quyền còn hiệu lực. */
export async function widgetGrant(db: Database, siteId: string, grantId: string): Promise<{ connectionId: string } | null> {
  const row = await db.selectFrom('site_widget_keys as k').innerJoin('sites as s', 's.id', 'k.site_id')
    .innerJoin('users as u', 'u.customer_id', 's.customer_id')
    .select('k.connection_id').where('k.site_id', '=', siteId).where('k.id', '=', grantId).where('u.enabled', '=', 1).executeTakeFirst()
  return row ? { connectionId: row.connection_id } : null
}
