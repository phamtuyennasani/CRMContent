'use client'

import { useState } from 'react'
import type { PaymentKind, SubscriptionItem } from '@crm/core'
import { paymentAction } from '@/app/(app)/khach-hang/actions'
import { Button, DatePicker, Field, Notice, Textarea, TextInput } from '@/components/ui'
import { number, vnd } from './format'
import { OverlayForm, useFieldErrors } from './forms'
import { paymentField, validatePayment } from './validation'
import styles from './forms.module.css'

type PaymentProps = {
  customerId: string
  item: Pick<SubscriptionItem, 'id' | 'name' | 'priceVnd' | 'paidVnd' | 'refundedVnd'>
  /** "YYYY-MM-DD" theo giờ Việt Nam. */
  today: string
}

const amountOf = (text: string) => /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/.test(text.trim()) ? Number(text.trim().replaceAll('.', '')) : null

const kinds = [
  ['receive', 'Nhận tiền', 'Khách trả thêm, hoặc sửa giá'],
  ['refund', 'Hoàn tiền', 'Trả lại khách, khách không nợ lại'],
  ['correction', 'Sửa nhập nhầm', 'Bớt số đã ghi, khách vẫn phải trả'],
] as const

function MoneyInput({ value, onChange, name, ...props }: { name: string, value: string, onChange: (value: string) => void }) {
  return <TextInput {...props} name={name} inputMode="numeric" maxLength={20} value={value} suffix={<span className="muted">₫</span>}
    onChange={event => onChange(event.target.value)}
    onBlur={() => {
      const amount = amountOf(value)
      if (amount !== null) onChange(number(amount))
    }} />
}

function PaymentFields({ item, today, kind }: Omit<PaymentProps, 'customerId'> & { kind: PaymentKind }) {
  const errors = useFieldErrors()
  const { priceVnd, paidVnd, refundedVnd } = item
  const held = paidVnd - refundedVnd
  const receive = kind === 'receive'
  const [price, setPrice] = useState(priceVnd === null ? '' : number(priceVnd))
  // null: chưa sửa tay, số tiền nhận là phần còn phải trả.
  const [money, setMoney] = useState<string | null>(null)
  const [paidOn, setPaidOn] = useState(today)
  const owed = amountOf(price)
  const amount = money ?? (receive ? owed === null ? '' : number(Math.max(0, owed - paidVnd)) : '')
  const value = amountOf(amount)
  const [year, month, day] = today.split('-').map(Number) as [number, number, number]
  const due = receive ? owed : priceVnd
  const rest = value === null || due === null ? null : due - paidVnd - (receive ? value : kind === 'correction' ? -value : 0)
  return <>
    {receive ? <div className={styles.pair}>
      <Field label="Giá phải trả" required error={errors.price} hint="Của riêng chu kỳ này và các chu kỳ tự gia hạn sau.">
        <MoneyInput name="price" value={price} onChange={setPrice} />
      </Field>
      <Field label="Số tiền nhận" required error={errors.amount} hint={paidVnd > 0 ? `Đã nhận ${vnd(paidVnd)}.` : undefined}>
        <MoneyInput name="amount" value={amount} onChange={setMoney} />
      </Field>
    </div> : <Field label={kind === 'refund' ? 'Số tiền hoàn' : 'Số tiền ghi thừa'} required error={errors.amount} hint={`Đang giữ ${vnd(held)} của khách.`}>
      <MoneyInput name="amount" value={amount} onChange={setMoney} />
    </Field>}
    <Field label={receive ? 'Ngày nhận tiền' : kind === 'refund' ? 'Ngày hoàn tiền' : 'Tính vào ngày'} required error={errors.paidOn} hint="Báo cáo Doanh thu tính theo ngày này.">
      <DatePicker name="paidOn" value={paidOn} onChange={setPaidOn} max={new Date(year, month - 1, day)} />
    </Field>
    <Field label={receive ? 'Ghi chú' : 'Lý do'} required={!receive} hint="Chỉ công ty thấy." error={errors.note}>
      <Textarea name="note" rows={2} maxLength={500} placeholder={receive ? 'Ví dụ: Chuyển khoản, mã giao dịch' : kind === 'refund' ? 'Ví dụ: Khách dừng gói, hoàn phần chưa dùng' : 'Ví dụ: Nhập thừa một số 0'} />
    </Field>
    {kind === 'refund' ? value !== null && value > 0 && value <= held && <Notice>Sau khi lưu, công ty còn giữ <strong>{vnd(held - value)}</strong> của khách cho gói {item.name}. Khách không nợ lại.</Notice>
      : rest !== null && rest >= 0 && (receive || value! <= held) && <Notice>{rest > 0 ? <>Sau khi lưu, khách còn nợ <strong>{vnd(rest)}</strong> cho gói {item.name}.</> : <>Sau khi lưu, gói {item.name} <strong>đã trả đủ</strong>.</>}</Notice>}
  </>
}

function PaymentDialog({ customerId, item, today, request, close }: PaymentProps & { request: string, close: () => void }) {
  const [kind, setKind] = useState<PaymentKind>('receive')
  const held = item.paidVnd - item.refundedVnd
  return <OverlayForm title="Thanh toán gói" save={kind === 'receive' ? 'Ghi nhận' : kind === 'refund' ? 'Ghi hoàn tiền' : 'Lưu sửa'} onClose={close}
    action={paymentAction.bind(null, customerId, item.id)} prepare={data => validatePayment(data, item.paidVnd, held)} fieldOf={paymentField}>
    <input type="hidden" name="request" value={request} />
    {held > 0 ? <div className={styles.choices} role="radiogroup" aria-label="Thao tác">
      {kinds.map(([value, label, description]) =>
        <label key={value}>
          <input type="radio" name="kind" className="visually-hidden" value={value} checked={kind === value} onChange={() => setKind(value)} />
          <strong>{label}</strong>{description}
        </label>)}
    </div> : <input type="hidden" name="kind" value="receive" />}
    <PaymentFields key={kind} item={item} today={today} kind={kind} />
  </OverlayForm>
}

export function PaymentButton(props: PaymentProps) {
  // Mỗi lần mở hộp thoại có một mã riêng: bấm lưu lại sau khi mất kết nối không ghi hai lần.
  const [request, setRequest] = useState('')
  return <>
    <Button size={32} variant="secondary" aria-label={`Thanh toán gói ${props.item.name}`} onClick={() => setRequest(crypto.randomUUID())}>Thanh toán</Button>
    {request && <PaymentDialog key={request} {...props} request={request} close={() => setRequest('')} />}
  </>
}
