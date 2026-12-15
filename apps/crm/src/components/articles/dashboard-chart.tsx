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
  const ticks = Array.from({ length: Math.min(5, bars.length) }, (_, i) => bars[Math.floor(i * (bars.length - 1) / Math.min(4, bars.length - 1 || 1))]!)
  return <div className={styles.chart} data-cost={cost}>
    <div className={styles.axis}>{[ceiling, ceiling / 2, 0].map(tick => <span key={tick}>{number(tick)}</span>)}</div>
    <div className={styles.plot}>
      {bars.map(bar => {
        const label = dateLabel(bar.day) + (bar.day === bar.end ? '' : ' – ' + dateLabel(bar.end)) + ' · ' + number(Math.round(bar.value)) + (cost ? ' ₫' : ' bài')
        return <div key={bar.day} role="img" aria-label={label} title={label} style={{ height: (bar.value / ceiling * 100) + '%' }} />
      })}
    </div>
    <div className={styles.axis}>{ticks.map(t => <span key={t.day}>{dateLabel(t.day).slice(0, 5)}</span>)}</div>
  </div>
}
