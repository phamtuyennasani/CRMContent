import type { Database, Tx } from '@crm/db'
import { formatDecimal, parseDecimal } from '../ai/decimal.ts'

/** Chi phí thật (VND, chưa làm tròn) của các lần gọi AI bằng key hệ thống. null: còn lần gọi chưa tính được. */
export async function jobCostVnd(db: Database | Tx, jobId: string, chargeKey = 'article'): Promise<string | null> {
  const rows = await db.selectFrom('ai_calls').select(['cost_source', 'pricing_snapshot'])
    .where('job_id', '=', jobId).where('charge_key', '=', chargeKey).where('key_mode', '=', 'service').execute()
  let total = 0n
  for (const row of rows) {
    if (row.cost_source !== 'provider') return null
    const snapshot = row.pricing_snapshot as { vndExact?: string } | null
    if (snapshot?.vndExact) total += parseDecimal(snapshot.vndExact, 12, 30) ?? 0n
  }
  return formatDecimal(total, 12)
}
