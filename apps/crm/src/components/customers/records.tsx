import Link from 'next/link'
import type { ReactNode } from 'react'
import { listJobs, routes } from '@crm/core'
import { ButtonLink, EmptyState, Pagination, Table, Topbar } from '@/components/ui'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'
import { dateTime, number, queryUrl } from './format'
import styles from './records.module.css'

export const writePath = `${routes.articles}/moi`

export function ListBar({ title, home = '/' }: { title: string, home?: string }) {
  return <Topbar items={[{ label: 'Bàn biên tập', href: home }, { label: title }]}
    actions={<ButtonLink variant="secondary" href={writePath}>Viết bài</ButtonLink>} />
}

export function DetailHeader({ path, root, crumb, name, icon, children, actions }: {
  path: string, root: string, crumb: string, name: string, icon: ReactNode, children: ReactNode, actions: ReactNode
}) {
  return <>
    <div className={styles.compact}><Topbar items={[{ label: root, href: path }, { label: crumb }]} /></div>
    <header className={styles.header}>
      {icon}
      <div className={styles.title}><h1>{name}</h1><div className={styles.meta}>{children}</div></div>
      <div className="ui-actions">{actions}</div>
    </header>
  </>
}

export function Pages({ page, more, href }: { page: number, more: boolean, href: (page: number) => string }) {
  if (!more && page === 1) return null
  return <Pagination summary={`Trang ${number(page)}`} previous={page > 1 ? href(page - 1) : null} next={more ? href(page + 1) : null} />
}

export function CursorLinks({ base, cursor, next }: { base: string, cursor: string, next: string | null }) {
  if (!cursor && !next) return null
  return <nav className={styles.pages} aria-label="Phân trang">
    {cursor && <ButtonLink variant="secondary" href={base}>Về đầu danh sách</ButtonLink>}
    {next && <ButtonLink variant="secondary" href={`${base}${base.includes('?') ? '&' : '?'}sau=${encodeURIComponent(next)}`}>Trang sau</ButtonLink>}
  </nav>
}

export async function Articles({ customerId, siteId, path, cursor }: {
  customerId: string, siteId?: string, path: string, cursor: string
}) {
  const { session, env } = await requirePage(siteId ? 'websites' : 'customers')
  const { db } = await runtime()
  const { items, nextCursor } = await listJobs(db, { mode: env.mode, role: session.role, customerId }, {
    ...(siteId ? { siteId } : {}), status: 'ready', cursor,
  })
  return <>
    {items.length ? <Table className={styles.table}>
      <thead><tr><th>Bài viết</th><th>Model</th><th>Hoàn thành</th><th><span className="visually-hidden">Thao tác</span></th></tr></thead>
      <tbody>{items.map(item => <tr key={item.id}>
        <td><Link href={`${routes.articles}/${item.id}`}>{item.keyword}</Link></td>
        <td>{item.modelCode}</td><td>{dateTime(item.completedAt ?? item.createdAt)}</td>
        <td className="num"><ButtonLink size={32} variant="secondary" href={`${routes.articles}/${item.id}`}>Mở</ButtonLink></td>
      </tr>)}</tbody>
    </Table> : <EmptyState title="Chưa có bài viết hoàn thành" />}
    <CursorLinks base={queryUrl(path, { tab: 'bai-viet' })} cursor={cursor} next={nextCursor} />
  </>
}
