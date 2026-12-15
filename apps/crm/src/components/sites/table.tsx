import Link from 'next/link'
import { routes } from '@crm/core'
import { Globe26 } from '@/components/icons'
import { Badge, ButtonLink, EmptyState, StatusBadge, Table } from '@/components/ui'
import { dateTime, number, time } from '@/components/customers/format'
import { CursorLinks } from '@/components/customers/records'
import { siteList } from '@/server/sites'
import common from '@/components/customers/records.module.css'
import styles from '@/app/(app)/website/sites.module.css'

type Props = { path: string, cursor: string, customerId: string, q?: string, showCustomer?: boolean }

export async function SiteTable({ path, cursor, customerId, q = '', showCustomer }: Props) {
  const { items, next } = await siteList(customerId, q, cursor)
  const filtered = q || (showCustomer && customerId) || cursor
  return <>
    {items.length ? <Table className={`${common.table} ${styles.table}`}>
      <thead><tr>
        <th>Website</th>{showCustomer && <th>Khách hàng</th>}<th>Kết nối</th><th>Bài đã viết</th><th>Kết nối gần nhất</th>
        <th><span className="visually-hidden">Thao tác</span></th>
      </tr></thead>
      <tbody>{items.map(site => {
        const href = `${routes.websites}/${site.id}`
        return <tr key={site.id}>
          <td><Link href={href}>{site.name}</Link><small>{site.domain}</small></td>
          {showCustomer && <td><Link className={styles.customer} href={`${routes.customers}/${site.customerId}`}>{site.customerName}</Link></td>}
          <td><div className={styles.progress}>
            <span aria-label={`${site.done}/4 bước`} role="img">
              {[1, 2, 3, 4].map(n => <i key={n} data-on={n <= site.done} />)}
            </span>
            {!site.done ? <Badge status="attention">! Chưa kết nối</Badge>
              : site.done === 4 ? <StatusBadge status="success">4/4 bước</StatusBadge>
                : !site.webhook && site.done >= 2 ? <Badge status="attention">! Thiếu webhook</Badge>
                  : <Badge>{site.done}/4 bước</Badge>}
          </div></td>
          <td>{number(site.articles)}</td>
          <td><span className={styles.last}>{site.error && (!site.lastUsedAt || site.error > site.lastUsedAt)
            ? <span className={common.error} title={dateTime(site.error)}>Lỗi giao {time(site.error)}</span>
            : site.lastUsedAt ? dateTime(site.lastUsedAt) : 'Chưa có'}</span></td>
          <td className="num"><ButtonLink size={32} variant={site.done ? 'secondary' : 'primary'} href={href}>
            {site.done ? 'Mở' : 'Kết nối'}
          </ButtonLink></td>
        </tr>
      })}</tbody>
    </Table> : filtered ? <EmptyState title="Không tìm thấy website" variant="filtered"
      actions={<ButtonLink variant="secondary" href={showCustomer || q ? routes.websites : path}>Xóa bộ lọc</ButtonLink>} />
      : <EmptyState title="Chưa có website" icon={<Globe26 />} description="Thêm website để kết nối và nhận bài từ CRM." />}
    <CursorLinks base={path} cursor={cursor} next={next} />
  </>
}
