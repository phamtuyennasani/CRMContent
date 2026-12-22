import { randomUUID } from 'node:crypto'
import { sql, type Database } from '@crm/db'

/**
 * Giữ quyền chạy một việc định kỳ trong một khoảng thời gian, để nhiều worker
 * không cùng làm một việc. Trả về null nếu tiến trình khác đang giữ.
 */
export async function acquireLease(db: Database, name: string, leaseMs: number, now = new Date()): Promise<string | null> {
  await db.insertInto('maintenance_locks').orIgnore().values({ name, lease_token: null, lease_expires_at: null, next_run_at: now }).execute()
  const token = randomUUID()
  const result = await db.updateTable('maintenance_locks')
    .set({ lease_token: token, lease_expires_at: new Date(now.getTime() + leaseMs) })
    .where('name', '=', name)
    .where(eb => eb.or([eb('lease_expires_at', 'is', null), eb('lease_expires_at', '<=', now)]))
    .executeTakeFirst()
  return result.numUpdatedRows ? token : null
}

export async function releaseLease(db: Database, name: string, token: string) {
  await db.updateTable('maintenance_locks').set({ lease_token: null, lease_expires_at: null })
    .where('name', '=', name).where('lease_token', '=', token).execute()
}

/** Bảng có expires_at không tự xóa như TTL của MongoDB. Xóa theo lô để không khóa bảng lâu. */
export async function deleteExpired(db: Database, now = new Date(), batch = 1000): Promise<Record<string, number>> {
  const counts: Record<string, number> = {}
  const tables = ['sessions', 'trusted_devices', 'otp_challenges', 'action_tokens', 'attempt_counters', 'site_request_nonces', 'worker_heartbeats', 'notifications'] as const
  for (const table of tables) {
    let total = 0
    for (;;) {
      const result = await db.deleteFrom(table).where('expires_at', '<=', now).limit(batch).executeTakeFirst()
      const deleted = Number(result.numDeletedRows)
      total += deleted
      if (deleted < batch) break
    }
    counts[table] = total
  }
  // Sự kiện chỉ phục vụ cập nhật tức thời, không phải lịch sử bài hay chi phí.
  const cutoff = new Date(now.getTime() - 24 * 60 * 60_000)
  counts.realtime_events = 0
  for (let i = 0; i < 10; i++) {
    const result = await db.deleteFrom('realtime_events').where('created_at', '<', cutoff).orderBy('created_at').limit(batch).executeTakeFirst()
    counts.realtime_events += Number(result.numDeletedRows)
    if (Number(result.numDeletedRows) < batch) break
  }
  // Phiên bỏ không quá thời gian chờ cũng không còn dùng được.
  const idle = await db.deleteFrom('sessions')
    .where(sql<boolean>`last_active_at <= ${now} - INTERVAL idle_timeout_sec SECOND`).limit(batch).executeTakeFirst()
  counts.sessions = (counts.sessions ?? 0) + Number(idle.numDeletedRows)
  return counts
}
