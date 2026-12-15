import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronRight, ChevronRight16 } from '@/components/icons'
import { Button, ButtonLink } from './button'

type Item = { label: ReactNode, href: string }
export type Crumb = { label: ReactNode, href?: string }

export function Tabs({ items, current, label }: { items: Item[], current: string, label: string }) {
  return (
    <nav aria-label={label} className="tabs">
      {items.map(item => (
        <Link key={item.href} href={item.href} aria-current={current === item.href ? 'page' : undefined}>
          {item.label}
        </Link>
      ))}
    </nav>
  )
}

export function Breadcrumb({ items }: { items: Crumb[] }) {
  return (
    <nav aria-label="Đường dẫn" className="breadcrumb">
      {items.map(({ href, label }, index) => (
        <span key={index}>
          {index > 0 && <ChevronRight />}
          {index === items.length - 1 ? <strong aria-current="page">{label}</strong>
            : href ? <Link href={href}>{label}</Link> : label}
        </span>
      ))}
    </nav>
  )
}

export function Topbar({ items, actions }: { items: Crumb[], actions?: ReactNode }) {
  return (
    <header className="topbar">
      <Breadcrumb items={items} />
      {actions && <div className="ui-actions">{actions}</div>}
    </header>
  )
}

export function Pagination({ summary, previous, next }: {
  summary?: ReactNode
  previous?: string | null
  next?: string | null
}) {
  return (
    <nav className="pagination" aria-label="Phân trang">
      <span>{summary}</span>
      <div className="ui-actions">
        {previous ? <ButtonLink variant="secondary" href={previous}>Trang trước</ButtonLink>
          : <Button variant="secondary" disabled>Trang trước</Button>}
        {next ? <ButtonLink variant="secondary" href={next}>Trang sau <ChevronRight16 /></ButtonLink>
          : <Button variant="secondary" disabled>Trang sau</Button>}
      </div>
    </nav>
  )
}
