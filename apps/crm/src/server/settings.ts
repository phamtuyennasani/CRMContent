import 'server-only'
import { cookies } from 'next/headers'
import {
  AuthError, UserError, digest, listTrustedDevices, readRuntimeSettings, retentionLock, roleLabel, tokenPattern,
} from '@crm/core'
import { sql } from '@crm/db'
import { runtime } from './runtime'
import { deviceCookieName, requirePage } from './session'

export function formError(error: unknown) {
  if (error instanceof AuthError || error instanceof UserError) return { error: error.message, code: error.code }
  throw error
}

export async function settingsDates() {
  await requirePage('settings')
  const { db } = await runtime()
  const rows = await db.selectFrom('settings').select(['section', 'updated_at']).execute()
  return Object.fromEntries(rows.map(row => [row.section, row.updated_at]))
}

export async function runtimeView() {
  const { env } = await requirePage('settings')
  const { db } = await runtime()
  return readRuntimeSettings(db, env.mode)
}

/**
 * Lịch dọn dữ liệu. Core không ghi kết quả từng lần dọn, nên "lần dọn gần nhất" chỉ suy ra từ lịch:
 * mỗi lượt dọn đặt lịch tới = lúc dọn + chu kỳ. Lưu thời gian lưu cũng đặt lịch như vậy (đúng bằng
 * retentionChangedAt) mà chưa dọn lần nào, nên mốc trùng hoặc không có retentionChangedAt thì coi là chưa dọn.
 */
export async function cleanupSchedule(retention: { cleanupIntervalMinutes: number }, changedAt: Date | null) {
  await requirePage('settings')
  const { db } = await runtime()
  const lock = await db.selectFrom('maintenance_locks').select('next_run_at')
    .where('name', '=', retentionLock).executeTakeFirst()
  const next = lock?.next_run_at ?? null
  if (!next || !changedAt) return { next, last: null }
  const last = new Date(next.getTime() - retention.cleanupIntervalMinutes * 60_000)
  return { next, last: last.getTime() - changedAt.getTime() >= 1000 && last.getTime() <= Date.now() ? last : null }
}

export async function accountInfo() {
  const { session, env } = await requirePage('account')
  const { db } = await runtime()
  const device = (await cookies()).get(deviceCookieName(env))?.value
  const [profile, list] = await Promise.all([
    db.selectFrom('users as u').leftJoin('customers as c', 'c.id', 'u.customer_id')
      .select(['u.email_verified_at', 'c.name as workspace']).where('u.id', '=', session.userId).executeTakeFirstOrThrow(),
    listTrustedDevices(db, session, device),
  ])
  // listTrustedDevices không trả ngày bắt đầu tin cậy; lấy thêm cho đúng các thiết bị của chính người dùng.
  const created = list.length
    ? await db.selectFrom('trusted_devices').select(['id', 'created_at']).where('id', 'in', list.map(row => row.id)).execute() : []
  const since = new Map(created.map(row => [row.id, row.created_at]))
  return {
    verified: Boolean(profile.email_verified_at && session.email),
    workspace: profile.workspace ?? env.publicUrl.host,
    devices: list.map(row => ({ ...row, createdAt: since.get(row.id) ?? null })),
  }
}

/** Giống listTrustedDevices, bỏ thiết bị đã hết hạn hoặc thuộc phiên bản mật khẩu, email cũ. */
export async function adminDevices() {
  const { session, env } = await requirePage('settings')
  const { db } = await runtime()
  const cookie = (await cookies()).get(deviceCookieName(env))?.value
  const current = cookie && tokenPattern.test(cookie) ? digest(cookie) : null
  const now = new Date()
  let query = db.selectFrom('trusted_devices as d').innerJoin('users as u', 'u.id', 'd.user_id')
    .leftJoin('customers as c', 'c.id', 'u.customer_id')
    .select(['d.id', 'd.label', 'd.last_used_at', 'd.expires_at', 'd.created_at', 'u.id as owner', 'u.username', 'u.display_name', 'u.role', 'c.name'])
    .where('u.enabled', '=', 1).where('d.expires_at', '>', now)
    .whereRef('d.email_revision', '=', 'u.email_revision')
    .where('d.credential_version', '=', sql<string>`SHA2(u.password_hash, 256)`)
  if (env.mode === 'single') query = query.where('u.role', '=', 'admin')
  const rows = await query.orderBy('d.last_used_at', 'desc').orderBy('d.id').execute()
  return rows.map(row => ({
    id: row.id, label: row.label, lastUsedAt: row.last_used_at, expiresAt: row.expires_at, createdAt: row.created_at,
    current: row.id === current && row.owner === session.userId,
    owner: row.owner, mine: row.owner === session.userId, username: row.username, name: row.display_name,
    detail: [roleLabel(env.mode, row.role), row.name].filter(Boolean).join(' · '),
    expiring: row.expires_at.getTime() <= now.getTime() + 7 * 86_400_000,
  }))
}
