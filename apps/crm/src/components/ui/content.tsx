import type { ComponentProps, ReactNode } from 'react'
import { Alert22, ArticlePlus, Filter22 } from '@/components/icons'
import { EmptyStateIcon } from './empty-state-icon'
import { HeadingArt, type HeadingScene } from './heading-art'
import styles from './heading-art.module.css'

export type HeadingProps = {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
}

export function PageHeader({ title, description, actions, scene = 'network' }: HeadingProps & { scene?: HeadingScene }) {
  return (
    <header className="page-header">
      <div className={styles.heading}>
        <h1>{title}</h1>
        {description && <div className="page-description">{description}</div>}
        {description && <HeadingArt scene={scene} />}
      </div>
      {actions && <div className="ui-actions">{actions}</div>}
    </header>
  )
}

type CardProps = Omit<ComponentProps<'section'>, 'title'> & Partial<HeadingProps>

export function Card({ title, description, actions, children, className = '', ...props }: CardProps) {
  return (
    <section {...props} className={`card ${className}`}>
      {(title || description || actions) && (
        <header className="card-header">
          <div>
            {title && <h2>{title}</h2>}
            {description && <div className="card-description">{description}</div>}
          </div>
          {actions && <div className="ui-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  )
}

export function Table({ className = '', ...props }: ComponentProps<'table'>) {
  return <div className="table-scroll"><table {...props} className={`ui-table ${className}`} /></div>
}

export function StatTile({ label, value, description, highlighted }: {
  label: ReactNode
  value: ReactNode
  description?: ReactNode
  highlighted?: boolean
}) {
  return (
    <div className={highlighted ? 'stat-tile highlighted' : 'stat-tile'}>
      {label}
      <strong>{typeof value === 'number' ? value.toLocaleString('vi-VN') : value}</strong>
      {description && <small>{description}</small>}
    </div>
  )
}

const emptyIcons = { empty: <ArticlePlus />, filtered: <Filter22 />, error: <Alert22 /> }

export function EmptyState({ title, description, actions, variant = 'empty', icon = emptyIcons[variant] }: HeadingProps & {
  variant?: keyof typeof emptyIcons
  icon?: ReactNode
}) {
  return (
    <div className={`empty-state empty-${variant}`}>
      {icon && (variant === 'error' ? <span>{icon}</span> : <EmptyStateIcon>{icon}</EmptyStateIcon>)}
      <h2>{title}</h2>
      {description && <div>{description}</div>}
      {actions && <div className="ui-actions">{actions}</div>}
    </div>
  )
}
