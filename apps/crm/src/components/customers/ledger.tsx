'use client'

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Check16, Clock, Exclamation, Minus, X } from '@/components/icons'
import { Badge, Button, Card, EmptyState, Field, Notice, Table, TextInput } from '@/components/ui'
import { reconcileAction } from '@/app/(app)/khach-hang/actions'
import type { LedgerRow } from '@/server/customers'
import { day, number, unit, vnd } from './format'
import { Feedback, useMutation } from './forms'
import common from './records.module.css'
import styles from './ledger.module.css'

// Từ độ rộng này trở lên, bảng đối soát nằm cạnh bảng lịch sử (đúng thiết kế); hẹp hơn thì nổi lên bên phải, có lớp mờ phía sau.
const wideQuery = '(min-width: 1370px)'
const subscribeWide = (notify: () => void) => {
  const query = window.matchMedia(wideQuery)
  query.addEventListener('change', notify)
  window.addEventListener('resize', notify)
  return () => {
    query.removeEventListener('change', notify)
    window.removeEventListener('resize', notify)
  }
}

function Status({ row }: { row: LedgerRow }) {
  if (row.status === 'pending') return <Badge status="attention" icon={<Exclamation />}>Chờ đối soát</Badge>
  if (row.status === 'reserved') return <Badge status="wait" icon={<Clock />}>Đang giữ</Badge>
  return <Badge icon={<Minus />}>{row.status === 'used' ? 'Đã dùng' : 'Đã hoàn'}</Badge>
}

function preview(value: string, row: LedgerRow) {
  if (!row.rate || !/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,8})?$/.test(value)) return 'Nhập số tiền bằng đồng, dùng dấu phẩy cho phần thập phân.'
  const [whole, decimals = ''] = value.replaceAll('.', '').split(',')
  const scaled = BigInt(whole + decimals.padEnd(8, '0'))
  const divisor = BigInt(row.rate) * 1000000n
  const charge = scaled === 0n ? 0 : Math.max(1, Number((scaled + divisor / 2n) / divisor)) / 100
  const difference = Number(row.amount) - charge
  if (difference < 0) return `Sẽ trừ ${number(charge)} Credit, vượt khoản giữ ${number(-difference)} Credit.`
  return `Sẽ trừ ${number(charge)} Credit, hoàn lại ${number(difference)} Credit vào hạn mức.`
}

function Reconcile({ row, customerId, close }: { row: LedgerRow, customerId: string, close: () => void }) {
  const [amount, setAmount] = useState('')
  const { submit, result, pending } = useMutation(reconcileAction.bind(null, customerId, row.id), close)
  // Esc đóng bảng, trừ khi đang chốt hoặc đang có hộp thoại khác mở (Esc lúc đó thuộc về hộp thoại).
  useEffect(() => {
    if (pending) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('dialog[open]')) close()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [pending, close])
  const reason = row.pendingReason === 'missing_usage'
    ? 'nhà cung cấp không trả số token đã dùng, hệ thống chưa tính được chi phí thật.'
    : 'chi phí AI báo vượt khoản Credit đang giữ.'
  return <>
    <div className={styles.scrim} aria-hidden="true" onClick={() => pending || close()} />
    <Card className={styles.panel} id="doi-soat" aria-label="Đối soát Credit">
      <header>
        <div><small>{row.keyword ?? 'Bài đã xóa'}</small><h2>Đối soát Credit</h2></div>
        <Button size={32} icon={<X />} aria-label="Đóng" variant="ghost" onClick={close} disabled={pending} />
      </header>
      <Notice tone="warning" icon={null}>
        <strong>Lý do:</strong> {reason}
      </Notice>
      <dl>
        <div><dt>Khoản đang giữ</dt><dd>{number(row.amount)} Credit</dd></div>
        <div><dt>Số AI báo</dt><dd>{row.reportedVnd == null ? 'Không có' : vnd(row.reportedVnd)}</dd></div>
        <div><dt>Lần gọi AI</dt><dd>{[`${number(row.count)} lần`, ...row.models].join(' · ')}</dd></div>
      </dl>
      <form onSubmit={submit}>
        <Field label="Tổng chi phí AI (đồng)" hint={<span aria-live="polite">{preview(amount, row)}</span>}>
          <TextInput required name="amount" maxLength={30} inputMode="decimal" value={amount}
            onChange={e => setAmount(e.target.value)} suffix={<span className="muted">₫</span>} />
        </Field>
        <p className={common.error}>Chỉ chốt được một lần. Kiểm tra số tiền trên trang nhà cung cấp trước khi chốt.</p>
        <Feedback result={result} />
        <div className="ui-actions">
          <Button icon={<X />} variant="secondary" onClick={close} disabled={pending}>Hủy</Button>
          <Button icon={<Check16 />} type="submit" loading={pending}>Chốt chi phí</Button>
        </div>
      </form>
    </Card>
  </>
}

export function Ledger({ items, customerId }: { items: LedgerRow[], customerId: string }) {
  // `auto`: bảng tự mở khi vào trang (theo thiết kế). Ở màn hẹp bảng nổi nên không tự mở, chỉ mở khi bấm "Đối soát".
  const [selection, setSelection] = useState<{ id: string | undefined, auto: boolean }>({
    id: items.find(row => row.status === 'pending')?.id, auto: true,
  })
  const wide = useSyncExternalStore(subscribeWide, () => window.matchMedia(wideQuery).matches, () => true)
  const active = items.find(row => row.id === selection.id && row.status === 'pending')
  const trigger = useRef<HTMLElement | null>(null)
  const close = useCallback(() => {
    setSelection({ id: undefined, auto: false })
    // Trả con trỏ về nút "Đối soát" vừa mở bảng (nếu dòng đó còn).
    const button = trigger.current
    requestAnimationFrame(() => button?.isConnected && button.focus())
  }, [])
  if (!items.length) return <EmptyState title="Chưa có lịch sử hạn mức" description="Các khoản đã dùng, đang giữ và đã hoàn sẽ xuất hiện tại đây." />
  return <div className={styles.ledger} data-open={!!active} data-auto={selection.auto}>
    <Table role="table" aria-label="Lịch sử hạn mức" className={`${common.table} ${styles.table}`}>
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader">Bài</th>
        <th scope="col" role="columnheader">Ngày tính</th>
        <th scope="col" role="columnheader" className="num">Số lượng</th>
        <th scope="col" role="columnheader" className="num">Chi phí thật</th>
        <th scope="col" role="columnheader">Trạng thái</th>
      </tr></thead>
      <tbody role="rowgroup">{items.map(row => <tr role="row" key={row.id} data-current={row.id === active?.id}>
        <td role="cell" className={common.lead}><strong>{row.keyword ?? 'Bài đã xóa'}</strong><small>{row.domain}{row.chargeKey === 'images' ? ' · Ảnh của bài' : row.chargeKey !== 'article' && ' · Tạo lại ảnh'}</small></td>
        <td role="cell"><span className={common.mobile} aria-hidden>Ngày tính</span>{day(row.day)}</td>
        <td role="cell" className="num" title={unit(row.unit)}><span className={common.mobile} aria-hidden>Số lượng</span>{number(row.amount)}{row.unit === 'articles' ? ' bài' : row.unit === 'images' && ' ảnh'}</td>
        <td role="cell" className="num"><span className={common.mobile} aria-hidden>Chi phí thật</span>{row.actualVnd != null ? vnd(row.actualVnd) :
          row.pendingReason === 'missing_usage' ? <small>Thiếu dữ liệu</small> : '—'}</td>
        <td role="cell"><span className={common.mobile} aria-hidden>Trạng thái</span><div className={styles.state}><Status row={row} />
          {row.status === 'pending' && <Button size={32} variant="secondary"
            aria-expanded={row.id === active?.id && (wide || !selection.auto)} aria-controls="doi-soat" onClick={event => {
              trigger.current = event.currentTarget
              setSelection({ id: row.id, auto: false })
              requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#doi-soat input')?.focus())
            }}>Đối soát</Button>}
        </div></td>
      </tr>)}</tbody>
    </Table>
    {active && <Reconcile key={active.id} row={active} customerId={customerId} close={close} />}
  </div>
}
