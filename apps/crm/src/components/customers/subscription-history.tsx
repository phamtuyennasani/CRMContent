import type { SubscriptionItem } from '@crm/core'
import { EmptyState, StatusBadge, Table, type Status } from '@/components/ui'
import { balance, dateTime, number, packageQuota, unit } from './format'
import { StopSubscription } from './subscribe'
import common from './records.module.css'

const states: Record<SubscriptionItem['state'], [Status, string]> = {
  active: ['success', 'Đang dùng'], upcoming: ['wait', 'Chờ bắt đầu'], expired: ['neutral', 'Đã hết hạn'], stopped: ['neutral', 'Đã dừng'],
}

/** Các lượt đăng ký gói của khách, mới nhất trước. Chỉ gói cuối cùng còn hiệu lực dừng hoặc hủy được. */
export function SubscriptionHistory({ items, customerId, first }: { items: SubscriptionItem[], customerId: string, first: boolean }) {
  if (!items.length) return <EmptyState title="Khách chưa đăng ký gói nào" description="Bấm Đăng ký gói để cấp Credit hoặc số bài cho khách." />
  return <Table role="table" aria-label="Gói đã đăng ký" className={common.table}>
    <thead role="rowgroup"><tr role="row">
      <th scope="col" role="columnheader">Gói</th>
      <th scope="col" role="columnheader">Thời gian</th>
      <th scope="col" role="columnheader">Đã dùng</th>
      <th scope="col" role="columnheader">Trạng thái</th>
      <th scope="col" role="columnheader">Người đăng ký</th>
      <th scope="col" role="columnheader"><span className="visually-hidden">Thao tác</span></th>
    </tr></thead>
    <tbody role="rowgroup">{items.map((item, index) => {
      const [status, label] = states[item.state]
      const open = item.state === 'active' || item.state === 'upcoming'
      // Chu kỳ tạo trước cho bài đã hẹn tự mất khi hủy các bài đó, không hủy tay.
      const upcomingRenewal = item.renewed && item.state === 'upcoming'
      return <tr role="row" key={item.id}>
        <td role="cell" className={common.lead}><strong>{item.name}</strong><small>{packageQuota(item)} · {number(item.days)} ngày</small></td>
        <td role="cell"><span className={common.mobile} aria-hidden>Thời gian</span><div>{dateTime(item.startsAt)}<small>đến {dateTime(item.endsAt)}</small></div></td>
        <td role="cell"><span className={common.mobile} aria-hidden>Đã dùng</span><div>{balance(item.used, 'up')} {unit(item.kind)}
          {item.reserved > 0 && <small>đang giữ {balance(item.reserved, 'up')}</small>}
          {item.imagesUsed > 0 && <small>{number(item.imagesUsed)} ảnh</small>}</div></td>
        <td role="cell"><span className={common.mobile} aria-hidden>Trạng thái</span><div><StatusBadge status={status}>{label}</StatusBadge>
          {open && first && index === 0 && item.autoRenew && <small>Tự gia hạn</small>}</div></td>
        <td role="cell"><span className={common.mobile} aria-hidden>Người đăng ký</span>{item.renewed ? 'Tự gia hạn' : item.createdBy ?? '—'}</td>
        <td role="cell" className={common.action}>{open && first && index === 0 && !upcomingRenewal && <StopSubscription customerId={customerId} item={item} upcoming={item.state === 'upcoming'} />}</td>
      </tr>
    })}</tbody>
  </Table>
}
