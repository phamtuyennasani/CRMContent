import Link from 'next/link'
import { profitOf, routes } from '@crm/core'
import { ChevronLeft16, ChevronRight16, Coin18 } from '@/components/icons'
import { ButtonLink, EmptyState, Notice, PageHeader, StatTile, Table } from '@/components/ui'
import { number, param, queryUrl, vnd, type Query } from '@/components/customers/format'
import { ListBar } from '@/components/customers/records'
import { financeData } from '@/server/finance'
import { featureMetadata } from '@/server/session'
import common from '@/components/customers/records.module.css'
import styles from './finance.module.css'

export const generateMetadata = featureMetadata('finance')

const monthLabel = (month: string) => `Tháng ${Number(month.slice(5))}/${month.slice(0, 4)}`

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const { month, rows, total, current, previous, next } = await financeData(param((await searchParams).thang))
  const href = (thang: string) => queryUrl(routes.finance, { thang: thang === current ? '' : thang })
  const profit = profitOf(total)
  return <>
    <ListBar title="Doanh thu" />
    <div className={common.list}>
      <PageHeader title="Doanh thu" description="Tiền thực nhận trong tháng trừ chi phí AI. Chưa tính phí máy chủ và các chi phí khác."
        actions={<nav className={styles.months} aria-label="Chọn tháng">
          <ButtonLink variant="secondary" icon={<ChevronLeft16 />} aria-label={monthLabel(previous)} href={href(previous)} />
          <strong aria-live="polite">{monthLabel(month)}</strong>
          {next && <ButtonLink variant="secondary" icon={<ChevronRight16 />} aria-label={monthLabel(next)} href={href(next)} />}
        </nav>} />
      <div className={styles.tiles}>
        <StatTile label="Tiền gói" value={vnd(total.packages)} description="Theo ngày nhận tiền" />
        <StatTile label="Credit mua thêm" value={vnd(total.topups)} description="Theo ngày thêm Credit" />
        <StatTile label="Chi phí AI" value={vnd(total.cost)} description="Gồm cả bài lỗi và bài đã xóa" />
        <StatTile highlighted label="Lãi gộp" value={<span data-negative={profit < 0 || undefined}>{vnd(profit)}</span>} description="Tiền nhận trừ chi phí AI" />
        <StatTile label="Khách còn nợ" value={vnd(total.debt)} description="Tính tới hôm nay" />
      </div>
      {total.unpriced > 0 && <div className={styles.notice}><Notice tone="warning">
        {number(total.unpriced)} lần gọi AI trong tháng chưa có chi phí, nên lãi thực tế thấp hơn số trên. Kiểm tra model chưa có giá ở <Link href={routes.pricing + '?tab=von'}>Giá vốn AI</Link>.
      </Notice></div>}
      {rows.length ? <Table role="table" aria-label={`Doanh thu ${monthLabel(month)}`} className={`${common.table} ${styles.finance}`}>
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">Khách hàng</th>
          <th scope="col" role="columnheader" className="num">Tiền gói</th>
          <th scope="col" role="columnheader" className="num">Credit mua thêm</th>
          <th scope="col" role="columnheader" className="num">Chi phí AI</th>
          <th scope="col" role="columnheader" className="num">Lãi gộp</th>
          <th scope="col" role="columnheader" className="num">Còn nợ</th>
        </tr></thead>
        <tbody role="rowgroup">{rows.map(row => {
          const amount = profitOf(row)
          return <tr role="row" key={row.customerId ?? 'deleted'}>
            <td role="cell" className={common.lead}>{row.customerId ? <Link href={`${routes.customers}/${row.customerId}?tab=goi`}>{row.name}</Link> : <strong>{row.name}</strong>}</td>
            <td role="cell" className="num"><span className={common.mobile} aria-hidden>Tiền gói</span>{vnd(row.packages)}</td>
            <td role="cell" className="num"><span className={common.mobile} aria-hidden>Credit mua thêm</span>{vnd(row.topups)}</td>
            <td role="cell" className="num"><span className={common.mobile} aria-hidden>Chi phí AI</span><div>{vnd(row.cost)}{row.unpriced > 0 && <small>thiếu {number(row.unpriced)} lần gọi</small>}</div></td>
            <td role="cell" className="num"><span className={common.mobile} aria-hidden>Lãi gộp</span><strong data-negative={amount < 0 || undefined}>{vnd(amount)}</strong></td>
            <td role="cell" className="num"><span className={common.mobile} aria-hidden>Còn nợ</span>{row.debt ? vnd(row.debt) : '—'}</td>
          </tr>
        })}</tbody>
      </Table> : <EmptyState icon={<Coin18 />} title={`${monthLabel(month)} chưa có doanh thu và chi phí`}
        description="Đặt giá cho gói, rồi ghi nhận tiền ở trang khách hàng, mục Gói đã đăng ký." />}
    </div>
  </>
}
