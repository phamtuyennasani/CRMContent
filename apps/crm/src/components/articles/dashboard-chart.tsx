import { ChartPlot } from './chart-plot'
import { dateLabel, dayMs, number, shiftDay } from './format'
import type { DashboardData } from '@/server/dashboard'
import styles from './dashboard.module.css'

// Trục tung chỉ có 0, nửa và đỉnh: chọn nửa trục là số tròn (1, 2, 5, 10, 20, 25, 50, 100…) đủ chứa giá trị lớn nhất.
function niceCeiling(max: number) {
  for (let power = 1; ; power *= 10) {
    const half = [power, 2 * power, 2.5 * power, 5 * power].find(step => Number.isInteger(step) && step * 2 >= max)
    if (half) return half * 2
  }
}

export function DashboardChart({ data, cost = false, cumulative = false }: {
  data: DashboardData, cost?: boolean, cumulative?: boolean
}) {
  const { days, from } = data.range
  const step = Math.ceil(days / 60)
  const bars = Array.from({ length: Math.ceil(days / step) }, (_, i) => ({
    day: shiftDay(from, i * step), end: shiftDay(from, Math.min(days - 1, (i + 1) * step - 1)), value: 0,
  }))
  for (const item of cost ? data.costs : data.output) {
    const bucket = bars[Math.floor((Date.parse(item.day) - Date.parse(from)) / dayMs / step)]
    if (bucket) bucket.value += Number('amount' in item ? item.amount : item.n)
  }
  let sum = 0
  if (cumulative) for (const bar of bars) { sum += bar.value; bar.value = sum }
  const ceiling = niceCeiling(Math.max(2, ...bars.map(b => b.value)))
  const points = bars.map(bar => ({
    day: dateLabel(bar.day).slice(0, 5),
    label: dateLabel(bar.day) + (bar.day === bar.end ? '' : ' – ' + dateLabel(bar.end)),
    value: bar.value, display: number(Math.round(bar.value)) + (cost ? ' ₫' : ' bài'),
  }))
  if (!points.some(p => p.value)) {
    return <p className={styles.chartEmpty}>{cost ? 'Chưa ghi nhận chi phí trong kỳ' : 'Chưa có bài hoàn thành trong kỳ'}</p>
  }
  return <ChartPlot key={from + days + String(cumulative)} points={points} ceiling={ceiling} cost={cost}
    labels={[ceiling, ceiling / 2, 0].map(number)} />
}
