import type { Payment } from '@crm/core'
import { Table } from '@/components/ui'
import { day, vnd } from './format'
import common from './records.module.css'
import styles from './payment.module.css'

const labels: Record<Payment['kind'], string> = { receive: 'Nhận tiền', refund: 'Hoàn tiền', correction: 'Sửa nhập nhầm' }

/** Các lần nhận, hoàn tiền và sửa gần đây, dưới bảng gói đã đăng ký. */
export function PaymentHistory({ items }: { items: Payment[] }) {
  if (!items.length) return null
  return <section className={styles.history} aria-labelledby="thanh-toan">
    <h2 id="thanh-toan">Lịch sử thanh toán</h2>
    <Table role="table" aria-labelledby="thanh-toan" className={common.table}>
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader">Ngày</th>
        <th scope="col" role="columnheader">Gói</th>
        <th scope="col" role="columnheader" className="num">Số tiền</th>
        <th scope="col" role="columnheader">Ghi chú</th>
        <th scope="col" role="columnheader">Người nhập</th>
      </tr></thead>
      <tbody role="rowgroup">{items.map(item => <tr role="row" key={item.id}>
        <td role="cell" className={common.lead}><strong>{labels[item.kind]}</strong><small>{day(item.paidOn)}</small></td>
        <td role="cell"><span className={common.mobile} aria-hidden>Gói</span>{item.packageName}</td>
        <td role="cell" className="num"><span className={common.mobile} aria-hidden>Số tiền</span>{vnd(item.amountVnd)}</td>
        <td role="cell"><span className={common.mobile} aria-hidden>Ghi chú</span>{item.note ?? '—'}</td>
        <td role="cell"><span className={common.mobile} aria-hidden>Người nhập</span>{item.createdBy ?? '—'}</td>
      </tr>)}</tbody>
    </Table>
  </section>
}
