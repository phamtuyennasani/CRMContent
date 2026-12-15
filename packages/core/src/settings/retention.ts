import { randomUUID } from 'node:crypto'
import { sql, withTransaction, type Database, type Tx } from '@crm/db'
import { parseRuntime, retentionLock, runtimeSettings, type Retention } from './runtime.ts'

/**
 * Dọn dữ liệu theo Cài đặt → Lưu trữ dữ liệu. Xóa bài đã kết thúc quá số ngày lưu, và lịch sử giao
 * (lượt giao đã xong cùng các lần gửi) quá số ngày lưu. Hạn mức, Credit và chi phí AI không bị ảnh hưởng.
 *
 * Không xóa bài còn bản dịch, bài đang được viết lại, bài còn lệnh gửi chưa xong, hay bài có Credit chờ đối soát.
 * Mỗi lần xóa kiểm tra lại thời gian lưu trong cùng transaction: người dùng vừa tắt hoặc kéo dài thì dừng ngay.
 */

export interface CleanupResult {
  articles: number
  deliveries: number
}

const dayMs = 86_400_000
const leaseMs = 10 * 60_000
/** Mỗi lượt dọn tối đa chừng này dòng mỗi loại, để không giữ worker quá lâu. */
const maxPerRun = 1000
const batch = 100

/** Lượt dọn theo lịch. null: tắt, chưa tới giờ, hoặc tiến trình khác đang dọn. */
export async function runScheduledRetention(db: Database, now = new Date()): Promise<CleanupResult | null> {
  const settings = await runtimeSettings(db)
  if (!settings.articleRetentionDays && !settings.deliveryRetentionDays) return null
  const interval = settings.cleanupIntervalMinutes * 60_000
  // Chưa có lịch (bật bằng cách khác ngoài màn Cài đặt): chờ một chu kỳ rồi mới dọn.
  await db.insertInto('maintenance_locks').ignore()
    .values({ name: retentionLock, lease_token: null, lease_expires_at: null, next_run_at: new Date(now.getTime() + interval) }).execute()
  const token = randomUUID()
  const claimed = await db.updateTable('maintenance_locks').set({ lease_token: token, lease_expires_at: new Date(now.getTime() + leaseMs) })
    .where('name', '=', retentionLock).where('next_run_at', '<=', now)
    .where(eb => eb.or([eb('lease_expires_at', 'is', null), eb('lease_expires_at', '<=', now)])).executeTakeFirst()
  if (!Number(claimed.numUpdatedRows)) return null
  const release = (next: Date) => db.updateTable('maintenance_locks')
    // Đổi thời gian lưu giữa lúc dọn đã dời lịch ra sau: giữ lịch muộn hơn.
    .set({ lease_token: null, lease_expires_at: null, next_run_at: sql<Date>`GREATEST(next_run_at, ${next})` })
    .where('name', '=', retentionLock).where('lease_token', '=', token).execute()
  try {
    const result = await deleteOldData(db, settings, now)
    await release(new Date(now.getTime() + interval))
    return result
  } catch (error) {
    await release(new Date(now.getTime() + 60_000)).catch(() => undefined)
    throw error
  }
}

/** Thời gian lưu trong database còn giống lúc bắt đầu dọn. Khóa chia sẻ để lệnh lưu cài đặt chờ lần xóa này xong. */
async function samePolicy(tx: Tx, policy: Pick<Retention, 'articleRetentionDays' | 'deliveryRetentionDays'>): Promise<boolean> {
  const row = await tx.selectFrom('settings').select('settings').where('section', '=', 'runtime').forShare().executeTakeFirst()
  const current = parseRuntime(row?.settings)
  return current.articleRetentionDays === policy.articleRetentionDays && current.deliveryRetentionDays === policy.deliveryRetentionDays
}

export async function deleteOldData(db: Database, policy: Pick<Retention, 'articleRetentionDays' | 'deliveryRetentionDays'>, now = new Date()): Promise<CleanupResult> {
  const result: CleanupResult = { articles: 0, deliveries: 0 }
  if (policy.articleRetentionDays > 0) {
    const cutoff = new Date(now.getTime() - policy.articleRetentionDays * dayMs)
    let examined = 0
    outer: while (examined < maxPerRun) {
      // Bài bị chặn được đánh dấu đã xem, để lần sau xét bài khác trước và hàng đợi không bị kẹt.
      const candidates = await db.selectFrom('jobs').select('id').where('status', 'in', ['ready', 'failed', 'canceled']).where('completed_at', '<', cutoff)
        .where(eb => eb.or([eb('retention_checked_at', 'is', null), eb('retention_checked_at', '<', now)]))
        .orderBy('retention_checked_at').orderBy('completed_at').orderBy('id').limit(batch).execute()
      if (!candidates.length) break
      for (const { id } of candidates) {
        examined += 1
        const outcome = await withTransaction(db, async tx => {
          const job = await tx.selectFrom('jobs').select(['id', 'group_id', 'customer_id']).where('id', '=', id)
            .where('status', 'in', ['ready', 'failed', 'canceled']).where('completed_at', '<', cutoff).forUpdate().executeTakeFirst()
          if (!job) return 'skipped' as const
          if (!await samePolicy(tx, policy)) return 'stop' as const
          const [translation, rewriting, sending, pendingCredit] = await Promise.all([
            tx.selectFrom('jobs').select('id').where('translation_of_job_id', '=', id).executeTakeFirst(),
            tx.selectFrom('jobs').select('id').where('source_job_id', '=', id).where('status', 'in', ['scheduled', 'queued', 'writing']).executeTakeFirst(),
            tx.selectFrom('deliveries').select('id').where('job_id', '=', id).where('status', 'in', ['pending', 'sending']).executeTakeFirst(),
            tx.selectFrom('quota_reservations').select('id').where('job_id', '=', id).where('pending_reason', 'is not', null).executeTakeFirst(),
          ])
          if (translation || rewriting || sending || pendingCredit) {
            await tx.updateTable('jobs').set({ retention_checked_at: now }).where('id', '=', id).execute()
            return 'skipped' as const
          }
          await tx.deleteFrom('jobs').where('id', '=', id).execute()
          const left = await tx.selectFrom('jobs').select('id').where('group_id', '=', job.group_id).executeTakeFirst()
          if (!left) await tx.deleteFrom('article_groups').where('id', '=', job.group_id).execute()
          await tx.insertInto('realtime_events').values({ customer_id: job.customer_id, topic: 'job', entity_id: id }).execute()
          return 'deleted' as const
        })
        if (outcome === 'stop') return result
        if (outcome === 'deleted') result.articles += 1
        if (examined >= maxPerRun) break outer
      }
      if (candidates.length < batch) break
    }
  }

  if (policy.deliveryRetentionDays > 0) {
    const cutoff = new Date(now.getTime() - policy.deliveryRetentionDays * dayMs)
    let examined = 0
    while (examined < maxPerRun) {
      const candidates = await db.selectFrom('deliveries').select('id').where('status', 'in', ['delivered', 'failed']).where('updated_at', '<', cutoff)
        .orderBy('updated_at').orderBy('id').limit(batch).execute()
      if (!candidates.length) break
      for (const { id } of candidates) {
        examined += 1
        const outcome = await withTransaction(db, async tx => {
          const delivery = await tx.selectFrom('deliveries as d').innerJoin('jobs as j', 'j.id', 'd.job_id').select(['d.id', 'j.customer_id'])
            .where('d.id', '=', id).where('d.status', 'in', ['delivered', 'failed']).where('d.updated_at', '<', cutoff).forUpdate().executeTakeFirst()
          if (!delivery) return 'skipped' as const
          if (!await samePolicy(tx, policy)) return 'stop' as const
          await tx.deleteFrom('deliveries').where('id', '=', id).execute()
          await tx.insertInto('realtime_events').values({ customer_id: delivery.customer_id, topic: 'delivery', entity_id: id }).execute()
          return 'deleted' as const
        })
        if (outcome === 'stop') return result
        if (outcome === 'deleted') result.deliveries += 1
      }
      if (candidates.length < batch) break
    }
  }
  return result
}
