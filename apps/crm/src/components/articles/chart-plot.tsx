'use client'

import { useState } from 'react'
import styles from './dashboard.module.css'

type Point = { value: number, display: string, day: string, label: string }

export function ChartPlot({ points, labels, ceiling, cost }: {
  points: Point[], labels: string[], ceiling: number, cost: boolean
}) {
  const [chosen, setChosen] = useState<number | null>(null)
  const last = points.length - 1
  const peak = points.reduce((max, p, i) => p.value >= points[max]!.value ? i : max, 0)
  const active = Math.min(chosen ?? peak, last)
  const current = points[active]!
  const position = (i: number) => (i + 0.5) * 100 / points.length
  const y = (p: Point) => 100 - 100 * p.value / ceiling
  const line = points.map((p, i) => position(i) + ',' + y(p)).join(' ')
  const ticks = new Set(Array.from({ length: Math.min(5, points.length) }, (_, i) => Math.round(i * last / Math.min(4, last || 1))))
  return <div className={styles.chart} data-cost={cost}>
    <div className={styles.readout} aria-hidden="true">
      <span>{current.label}</span><strong>{current.display}</strong>
    </div>
    <div className={styles.axis}>{labels.map(tick => <span key={tick}>{tick}</span>)}</div>
    <div className={styles.plot}>
      {cost && last > 0 ? <>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <polygon points={`${position(0)},100 ${line} ${position(last)},100`} fill="currentColor" opacity=".08" />
          <polyline points={line} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        </svg>
        <span className={styles.cursor} style={{ left: position(active) + '%', top: y(current) + '%' }} />
      </> : points.map((p, i) =>
        <div className={styles.bar} key={i} data-active={active === i} style={{ height: (100 - y(p)) + '%' }} />
      )}
      <input type="range" min={0} max={last} value={active} aria-label={cost ? 'Chi phí AI theo thời gian' : 'Sản lượng theo thời gian'}
        aria-valuetext={current.label + ', ' + current.display}
        onChange={e => setChosen(e.currentTarget.valueAsNumber)}
        onPointerMove={e => {
          if (e.pointerType !== 'mouse') return
          const box = e.currentTarget.getBoundingClientRect()
          setChosen(Math.max(0, Math.min(last, Math.floor((e.clientX - box.left) * points.length / box.width))))
        }} />
    </div>
    <div className={styles.days}>
      {[...ticks].map(i => <span key={i} style={{ left: position(i) + '%' }}>{points[i]!.day}</span>)}
    </div>
  </div>
}
