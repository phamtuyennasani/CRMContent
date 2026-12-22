import 'server-only'
import { financeReport, vietnamDay } from '@crm/core'
import { runtime } from './runtime'
import { requirePage } from './session'

const shift = (month: string, by: number) => {
  const [year, value] = month.split('-').map(Number) as [number, number]
  return new Date(Date.UTC(year, value - 1 + by, 1)).toISOString().slice(0, 7)
}

/** month: "YYYY-MM", sai dạng hoặc ở tương lai thì lấy tháng này. */
export async function financeData(month: string) {
  const { env } = await requirePage('finance')
  const { db } = await runtime()
  const current = vietnamDay(new Date()).slice(0, 7)
  const selected = /^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month) && month <= current ? month : current
  const report = await financeReport(db, env.mode, selected)
  return { ...report, current, previous: shift(selected, -1), next: selected < current ? shift(selected, 1) : null }
}
