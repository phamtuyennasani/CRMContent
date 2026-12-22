import type { CreditTopup } from '@crm/core'
import { EmptyState, Table } from '@/components/ui'
import { credits, dateTime, vnd } from './format'
import common from './records.module.css'

const signed = (value: number, text: string) => value > 0 ? `+${text}` : text

/** Lịch sử mua thêm cho công ty: có ghi chú nội bộ và người nhập. */
export function TopupHistory({ items }: { items: CreditTopup[] }) {
  if (!items.length) return <EmptyState title="Khách chưa mua thêm Credit" description="Sau khi nhận tiền của khách, bấm Thêm Credit để cộng vào số dư." />
  return <Table role="table" aria-label="Lịch sử Credit mua thêm" className={common.table}>
    <thead role="rowgroup"><tr role="row">
      <th scope="col" role="columnheader">Thời gian</th>
      <th scope="col" role="columnheader" className="num">Credit</th>
      <th scope="col" role="columnheader" className="num">Số tiền</th>
      <th scope="col" role="columnheader">Ghi chú</th>
      <th scope="col" role="columnheader">Người nhập</th>
    </tr></thead>
    <tbody role="rowgroup">{items.map(item => <tr role="row" key={item.id}>
      <td role="cell" className={common.lead}><strong>{item.credits > 0 ? 'Mua thêm' : 'Trừ bớt'}</strong><small>{dateTime(item.createdAt)}</small></td>
      <td role="cell" className="num"><span className={common.mobile} aria-hidden>Credit</span>{signed(item.credits, credits(item.credits))}</td>
      <td role="cell" className="num"><span className={common.mobile} aria-hidden>Số tiền</span>{vnd(item.amountVnd)}</td>
      <td role="cell"><span className={common.mobile} aria-hidden>Ghi chú</span>{item.note ?? '—'}</td>
      <td role="cell"><span className={common.mobile} aria-hidden>Người nhập</span>{item.createdBy ?? '—'}</td>
    </tr>)}</tbody>
  </Table>
}

export { signed }
