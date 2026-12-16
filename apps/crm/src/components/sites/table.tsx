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
    {items.length ? <Table role="table" aria-label="Website" className={`${common.table} ${styles.table}`}>
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader">Website</th>
        {showCustomer && <th scope="col" role="columnheader">Khách hàng</th>}
        <th scope="col" role="columnheader">Kết nối</th>
        <th scope="col" role="columnheader">Bài đã viết</th>
        <th scope="col" role="columnheader">Kết nối gần nhất</th>
        <th scope="col" role="columnheader"><span className="visually-hidden">Thao tác</span></th>
      </tr></thead>
      <tbody role="rowgroup">{items.map(site => {
        const href = `${routes.websites}/${site.id}`
        return <tr role="row" key={site.id}>
          <td role="cell" className={common.lead}><Link href={href}>{site.name}</Link><small>{site.domain}</small></td>
          {showCustomer && <td role="cell"><span className={common.mobile} aria-hidden>Khách hàng</span><Link className={styles.customer} href={`${routes.customers}/${site.customerId}`}>{site.customerName}</Link></td>}
          <td role="cell"><span className={common.mobile} aria-hidden>Kết nối</span><div className={styles.progress}>
            <span aria-label={`${site.done}/4 bước`} role="img">
              {[1, 2, 3, 4].map(n => <i key={n} data-on={n <= site.done} />)}
            </span>
            {!site.done ? <Badge status="attention">Chưa kết nối</Badge>
              : site.done === 4 ? <StatusBadge status="success">4/4 bước</StatusBadge>
                : !site.webhook && site.done >= 2 ? <Badge status="attention">Thiếu webhook</Badge>
                  : <Badge>{site.done}/4 bước</Badge>}
          </div></td>
          <td role="cell"><span className={common.mobile} aria-hidden>Bài đã viết</span>{number(site.articles)}</td>
          <td role="cell"><span className={common.mobile} aria-hidden>Kết nối gần nhất</span><span className={styles.last}>{site.error && (!site.lastUsedAt || site.error > site.lastUsedAt)
            ? <span className={common.error} title={dateTime(site.error)}>Lỗi giao {time(site.error)}</span>
            : site.lastUsedAt ? dateTime(site.lastUsedAt) : 'Chưa có'}</span></td>
          <td role="cell" className={common.action}><ButtonLink size={32} variant="secondary" href={href}
            aria-label={`${site.done ? 'Mở' : 'Kết nối'} ${site.name}`}>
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
