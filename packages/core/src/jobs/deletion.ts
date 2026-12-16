import { sql, type Tx } from '@crm/db'

type Block = 'images' | 'translations' | 'rewrite' | 'delivery' | 'quota'

// Cùng điều kiện cho xem trước, dọn tự động và xóa thủ công. Truy vấn phải đặt bí danh jobs là j.
export const deletionBlock = sql<Block | null>`case
  when exists (select 1 from article_images i where i.job_id = j.id and i.status in ('queued','generating')) then 'images'
  when exists (select 1 from jobs t where t.translation_of_job_id = j.id) then 'translations'
  when exists (select 1 from jobs r where r.source_job_id = j.id and r.status in ('scheduled','queued','writing')) then 'rewrite'
  when exists (select 1 from deliveries d where d.job_id = j.id and d.status in ('pending','sending')) then 'delivery'
  when exists (select 1 from quota_reservations q where q.job_id = j.id and q.status = 'reserved') then 'quota'
  else null end`

/** Gọi sau khi đã khóa dòng bài viết trong cùng giao dịch xóa. */
export async function jobDeletionBlock(tx: Tx, id: string): Promise<Block | null> {
  const row = await tx.selectFrom('jobs as j').select(deletionBlock.as('reason')).where('j.id', '=', id).executeTakeFirstOrThrow()
  return row.reason
}
