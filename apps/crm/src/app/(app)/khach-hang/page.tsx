import Link from 'next/link'
import { planLabel, routes } from '@crm/core'
import { Users } from '@/components/icons'
import { ButtonLink, EmptyState, Meter, PageHeader, StatusBadge, Table } from '@/components/ui'
import { CustomerEditor, CustomerMenu } from '@/components/customers/editor'
import { Filter } from '@/components/customers/filter'
import { balance, number, pageNumber, param, queryUrl, unit, type Query } from '@/components/customers/format'
import { ListBar, Pages } from '@/components/customers/records'
import { CustomerAvatar } from '@/components/customers/summary'
import { customerList, customerOptions } from '@/server/customers'
import { featureMetadata } from '@/server/session'
import common from '@/components/customers/records.module.css'
import styles from './customers.module.css'

export const generateMetadata = featureMetadata('customers')

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams
  const q = param(query.q).trim().slice(0, 160)
  const goi = Object.hasOwn(planLabel, param(query.goi)) ? param(query.goi) : ''
  const page = pageNumber(query)
  const [list, options] = await Promise.all([customerList(q, goi, page), customerOptions()])
  return <>
    <ListBar title="Khách hàng" />
    <div className={common.list}>
      <PageHeader title="Khách hàng" description={`${number(list.customers)} khách hàng · ${number(list.sites)} website`}
        actions={<CustomerEditor options={options} />} />
      <Filter placeholder="Tìm theo tên, email, điện thoại" search={q} name="goi" value={goi} label="Tất cả gói"
        options={Object.entries(planLabel).map(([id, name]) => ({ id, name }))} />
      {list.items.length ? <Table role="table" aria-label="Khách hàng" className={`${common.table} ${styles.customers}`}>
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">Khách hàng</th>
          <th scope="col" role="columnheader">Gói</th>
          <th scope="col" role="columnheader">Còn lại tháng này</th>
          <th scope="col" role="columnheader">Website</th>
          <th scope="col" role="columnheader">Bài đã viết</th>
          <th scope="col" role="columnheader">Đăng nhập</th>
          <th scope="col" role="columnheader"><span className="visually-hidden">Thao tác</span></th>
        </tr></thead>
        <tbody role="rowgroup">{list.items.map(item => {
          const path = `${routes.customers}/${item.id}`
          const contact = [item.email, item.phone].filter(Boolean).join(' · ')
          return <tr role="row" key={item.id}>
            <td role="cell" className={common.lead}><Link href={path} className={styles.identity}>
              <CustomerAvatar name={item.name} />
              <span>{item.name}{contact && <small title={contact}>{contact}</small>}</span>
            </Link></td>
            <td role="cell"><span className={common.mobile} aria-hidden>Gói</span><div><span className={styles.planName}>{planLabel[item.plan]}</span>
              {item.limit != null && <small>{number(item.limit)} {unit(item.plan)}/tháng</small>}</div>
            </td>
            <td role="cell"><span className={common.mobile} aria-hidden>Còn lại tháng này</span>{item.monthRemaining == null ? <small>{item.plan === 'own' ? 'Không theo dõi' : 'Không trừ hạn mức'}</small>
              : <div className={styles.remaining} data-empty={!item.monthRemaining}>
                <Meter used={(item.limit ?? 0) - item.monthRemaining} total={item.limit ?? 0} label="Tháng này" compact />
                {item.monthRemaining ? `${balance(item.monthRemaining, 'down')} ${unit(item.plan)}` : 'Hết hạn mức tháng'}
              </div>}
            </td>
            <td role="cell"><span className={common.mobile} aria-hidden>Website</span>{number(item.sites)}</td>
            <td role="cell"><span className={common.mobile} aria-hidden>Bài đã viết</span>{number(item.articles)}</td>
            <td role="cell"><span className={common.mobile} aria-hidden>Đăng nhập</span>{item.login === 'enabled' ? <StatusBadge status="success">Cho phép</StatusBadge>
              : item.login === 'disabled' ? <StatusBadge status="attention">Đã khóa</StatusBadge>
                : <StatusBadge status="neutral">Chưa có tài khoản</StatusBadge>}</td>
            <td role="cell" className={common.action}><CustomerMenu id={item.id} name={item.name} hasSites={item.sites > 0} /></td>
          </tr>
        })}</tbody>
      </Table> : q || goi || page > 1 ? <EmptyState variant="filtered" title="Không tìm thấy khách hàng"
        actions={<ButtonLink variant="secondary" href={routes.customers}>Xóa bộ lọc</ButtonLink>} />
        : <EmptyState icon={<Users />} title="Chưa có khách hàng" description="Thêm khách hàng để quản lý website và hạn mức viết bài." />}
      <Pages page={page} more={list.more} href={trang => queryUrl(routes.customers, { q, goi, trang })} />
    </div>
  </>
}
