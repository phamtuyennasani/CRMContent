import type { ReactNode } from 'react'
import styles from './empty-state-icon.module.css'

export function EmptyStateIcon({ children }: { children: ReactNode }) {
  return (
    <span className={styles.icon}>
      <svg className={styles.breeze} viewBox="0 0 156 44" aria-hidden="true" fill="none">
        <g stroke="var(--accent)" strokeLinecap="round" opacity=".3">
          <path d="M6 29C21 29 18 17 47 19M20 33Q29 23 42 25" />
          <path d="M109 26C134 28 133 15 150 15M113 20Q126 21 133 13" />
        </g>
        <g fill="var(--amber)">
          <path d="M27 5q.5 5 5 5-4.5.5-5 5-.5-4.5-5-5 4.5 0 5-5" />
          <path d="M127 28q.5 4 4 4-3.5.5-4 4-.5-3.5-4-4 3.5 0 4-4" />
        </g>
      </svg>
      {children}
    </span>
  )
}
