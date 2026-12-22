import { planLabel } from '@crm/core'
import { Plan } from '@/components/icons'
import { EmptyState, PageHeader, Table } from '@/components/ui'
import { number, packageQuota, vnd } from '@/components/customers/format'
import { PackageEditor } from '@/components/customers/package-form'
import { ListBar } from '@/components/customers/records'
import { packageList } from '@/server/packages'
import { featureMetadata } from '@/server/session'
import common from '@/components/customers/records.module.css'
import styles from './packages.module.css'

export const generateMetadata = featureMetadata('packages')

export default async function Page() {
  const { items, options } = await packageList()
  return <>
    <ListBar title="Gói dịch vụ" />
    <div className={common.list}>
      <PageHeader title="Gói dịch vụ" description="Đăng ký gói cho khách ở trang khách hàng. Thời hạn tính từ lúc đăng ký."
        actions={<PackageEditor options={options} />} />
      {items.length ? <Table role="table" aria-label="Gói dịch vụ" className={`${common.table} ${styles.packages}`}>
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader">Gói</th>
          <th scope="col" role="columnheader">Thời hạn</th>
          <th scope="col" role="columnheader">Hạn mức</th>
          <th scope="col" role="columnheader" className="num">Giá gói</th>
          <th scope="col" role="columnheader">Khách đang dùng</th>
          <th scope="col" role="columnheader"><span className="visually-hidden">Thao tác</span></th>
        </tr></thead>
        <tbody role="rowgroup">{items.map(item => {
          const { content } = item
          const details = [
            content.kind === 'credits' && `${vnd(content.creditValueVnd)}/Credit`,
            content.dailyLimit !== null && `Tối đa ${number(content.dailyLimit)} ${content.kind === 'credits' ? 'Credit' : 'bài'}/ngày`,
            content.maxLength !== null && `Bài tối đa ${number(content.maxLength)} từ`,
          ].filter(Boolean).join(' · ')
          return <tr role="row" key={item.id}>
            <td role="cell" className={common.lead}><strong>{content.name}</strong><small>{planLabel[content.kind]}</small></td>
            <td role="cell"><span className={common.mobile} aria-hidden>Thời hạn</span>{number(content.days)} ngày</td>
            <td role="cell"><span className={common.mobile} aria-hidden>Hạn mức</span><div>{packageQuota(content)}{details && <small>{details}</small>}</div></td>
            <td role="cell" className="num"><span className={common.mobile} aria-hidden>Giá gói</span>{content.priceVnd === null ? <small>Chưa đặt giá</small> : content.priceVnd === 0 ? 'Miễn phí' : vnd(content.priceVnd)}</td>
            <td role="cell"><span className={common.mobile} aria-hidden>Khách đang dùng</span>{number(item.customers)}</td>
            <td role="cell" className={common.action}><PackageEditor item={item} options={options} /></td>
          </tr>
        })}</tbody>
      </Table> : <EmptyState icon={<Plan />} title="Chưa có gói dịch vụ"
        description="Tạo gói với số ngày sử dụng và số Credit hoặc số bài, rồi đăng ký cho khách hàng." />}
    </div>
  </>
}
