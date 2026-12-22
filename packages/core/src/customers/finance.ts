import { sql, type Database } from '@crm/db'
import { requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { customerDebts } from './payments.ts'
import { dateValue, periodsOf, startOfVietnamDay, vietnamDay } from './period.ts'

/** Doanh thu và lãi gộp theo tháng, theo tiền thực nhận: tiền gói theo ngày nhận, Credit mua thêm theo ngày cộng, trừ chi phí AI trong tháng. */

export interface FinanceRow {
  /** null: khách đã xóa, chỉ còn chi phí AI. */
  customerId: string | null
  name: string
  packages: number
  topups: number
  /** Chi phí AI bằng key của công ty (đồng). */
  cost: number
  /** Số lần gọi AI chưa tính được chi phí, thường do model chưa có giá vốn. Lớn hơn 0 thì lãi thực tế thấp hơn số hiện ra. */
  unpriced: number
  /** Còn phải trả tới hiện tại, không theo tháng. */
  debt: number
}

export interface FinanceReport {
  /** "YYYY-MM". */
  month: string
  rows: FinanceRow[]
  total: Omit<FinanceRow, 'customerId' | 'name'>
}

export const profitOf = (row: Pick<FinanceRow, 'packages' | 'topups' | 'cost'>) => row.packages + row.topups - row.cost

export async function financeReport(db: Database, mode: CrmMode, month: string = vietnamDay(new Date()).slice(0, 7), now = new Date()): Promise<FinanceReport> {
  requireCompany(mode, 'Báo cáo doanh thu')
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(month)) throw new UserError('invalid_input', 'Tháng không hợp lệ.')
  const begin = startOfVietnamDay(`${month}-01`)
  const { nextMonthStart, monthResetsAt: end } = periodsOf(begin)
  const [customers, packages, topups, costs, debts] = await Promise.all([
    db.selectFrom('customers').select(['id', 'name']).execute(),
    db.selectFrom('subscription_payments').select(['customer_id', eb => eb.fn.sum<string>('amount_vnd').as('total')])
      .where('paid_on', '>=', dateValue(`${month}-01`)).where('paid_on', '<', dateValue(nextMonthStart)).groupBy('customer_id').execute(),
    db.selectFrom('credit_topups').select(['customer_id', eb => eb.fn.sum<string>('amount_vnd').as('total')])
      .where('created_at', '>=', begin).where('created_at', '<', end).groupBy('customer_id').execute(),
    // Bài đã xóa vẫn giữ các lần gọi AI, nên chi phí của tháng không đổi khi dọn bài cũ.
    db.selectFrom('ai_calls').select(['customer_id', sql<string>`COALESCE(SUM(CAST(JSON_UNQUOTE(JSON_EXTRACT(pricing_snapshot, '$.vndExact')) AS DECIMAL(36, 12))), 0)`.as('total'),
      sql<number>`COUNT(IF(cost_source <=> 'provider', NULL, 1))`.as('unpriced')])
      .where('key_mode', '=', 'service').where('status', '<>', 'running').where('requested_at', '>=', begin).where('requested_at', '<', end).groupBy('customer_id').execute(),
    customerDebts(db, {}, now),
  ])
  const names = new Map(customers.map(row => [row.id, row.name]))
  const rows = new Map<string | null, FinanceRow>()
  const rowOf = (id: string | null) => {
    const customerId = id !== null && names.has(id) ? id : null
    const found = rows.get(customerId)
    if (found) return found
    const row = { customerId, name: customerId ? names.get(customerId)! : 'Khách đã xóa', packages: 0, topups: 0, cost: 0, unpriced: 0, debt: 0 }
    rows.set(customerId, row)
    return row
  }
  for (const row of packages) rowOf(row.customer_id).packages += Number(row.total)
  for (const row of topups) rowOf(row.customer_id).topups += Number(row.total)
  for (const row of costs) {
    const item = rowOf(row.customer_id)
    item.cost += Number(row.total)
    item.unpriced += Number(row.unpriced)
  }
  for (const [id, debt] of debts) rowOf(id).debt += debt.amount
  const total = { packages: 0, topups: 0, cost: 0, unpriced: 0, debt: 0 }
  const list = [...rows.values()].filter(row => row.packages || row.topups || row.cost || row.unpriced || row.debt)
  for (const row of list) for (const key of Object.keys(total) as (keyof typeof total)[]) total[key] += row[key]
  list.sort((a, b) => b.packages + b.topups - a.packages - a.topups || b.debt - a.debt || b.cost - a.cost || a.name.localeCompare(b.name, 'vi'))
  return { month, rows: list, total }
}
