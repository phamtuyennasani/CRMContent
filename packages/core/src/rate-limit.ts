import { sql, type Database } from '@crm/db'
import { digest } from './crypto.ts'

export interface Limit {
  action: string
  subject: string
  max: number
  windowSeconds: number
}

/** Đếm số lần thử trong cửa sổ thời gian cố định. Trả về số giây cần chờ nếu đã vượt giới hạn. */
export async function consume(db: Database, limit: Limit, now = new Date()): Promise<number> {
  const windowMs = limit.windowSeconds * 1000
  const index = Math.floor(now.getTime() / windowMs)
  const id = `${limit.action}:${digest(limit.subject)}:${index}`
  const expiresAt = new Date((index + 1) * windowMs)
  await db.insertInto('attempt_counters').values({ id, hits: 1, expires_at: expiresAt })
    .onDuplicateKeyUpdate({ hits: sql<number>`hits + 1` }).execute()
  const row = await db.selectFrom('attempt_counters').select('hits').where('id', '=', id).executeTakeFirst()
  return (row?.hits ?? 0) > limit.max ? Math.max(1, Math.ceil((expiresAt.getTime() - now.getTime()) / 1000)) : 0
}
