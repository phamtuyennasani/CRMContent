import { sql } from 'kysely'
import type { Database } from './client.ts'

/** Tên file migration mới nhất. Test kiểm tra hằng số này khớp với thư mục migrations. */
export const latestMigration = '0022_payments_notifications'

/**
 * Database chưa đủ migration cho bản code này. Database mới hơn code thì vẫn chạy: đó là lúc deploy lỗi
 * và máy chủ quay về bản cũ sau khi migration của bản mới đã chạy. Vì vậy migration phải giữ được bản liền trước.
 */
export const schemaBehind = (version: string | null) => version === null || version < latestMigration

/** Phiên bản schema đang có trong database, hoặc null nếu chưa cài. */
export async function schemaVersion(db: Database): Promise<string | null> {
  try {
    const result = await sql<{ version: string | null }>`SELECT MAX(version) AS version FROM schema_migrations`.execute(db)
    return result.rows[0]?.version ?? null
  } catch (error) {
    if ((error as { errno?: number }).errno === 1146) return null
    throw error
  }
}
