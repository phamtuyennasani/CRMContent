import type { Database, Tx } from '@crm/db'
import { formatDecimal, parseDecimal } from '../ai/decimal.ts'

/** Chi phí thật (VND, chưa làm tròn) của các lần gọi AI bằng key hệ thống. null: còn lần gọi chưa tính được. */
async function serviceCost(db: Database | Tx, jobId: string, chargeKey?: string): Promise<string | null> {
  let calls = db.selectFrom('ai_calls').select(['cost_source', 'pricing_snapshot'])
    .where('job_id', '=', jobId).where('key_mode', '=', 'service')
  if (chargeKey !== undefined) calls = calls.where('charge_key', '=', chargeKey)
  const rows = await calls.execute()
  let total = 0n
  for (const row of rows) {
    if (row.cost_source !== 'provider') return null
    const snapshot = row.pricing_snapshot as { vndExact?: string } | null
    if (snapshot?.vndExact) total += parseDecimal(snapshot.vndExact, 12, 30) ?? 0n
  }
  return formatDecimal(total, 12)
}

/** Đối soát một khoản giữ, không gộp lần tạo lại ảnh vào tiền viết bài. */
export function jobCostVnd(db: Database | Tx, jobId: string, chargeKey = 'article') {
  return serviceCost(db, jobId, chargeKey)
}

/** Báo cáo cả bài, gồm tất cả lần tạo lại ảnh bằng key hệ thống. */
export function jobReportCostVnd(db: Database | Tx, jobId: string) {
  return serviceCost(db, jobId)
}
