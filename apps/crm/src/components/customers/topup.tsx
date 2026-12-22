'use client'

import { useLayoutEffect, useRef, useState } from 'react'
import { Plus } from '@/components/icons'
import { Button, Field, Notice, Textarea, TextInput } from '@/components/ui'
import { topupAction } from '@/app/(app)/khach-hang/actions'
import { creditAmount, credits, number, vnd } from './format'
import { OverlayForm, useFieldErrors } from './forms'
import { topupField, validateTopup } from './validation'
import styles from './forms.module.css'

type Kind = 'add' | 'subtract'
type TopupProps = {
  customerId: string
  /** Giá bán 1 Credit của gói, để gợi ý số tiền. null: khách không dùng gói Theo Credit, chỉ trừ bớt được. */
  price: number | null
  /** Credit mua thêm chưa dùng. */
  remaining: number
}

function TopupDialog({ customerId, price, remaining, request, close }: TopupProps & { request: string, close: () => void }) {
  const [kind, setKind] = useState<Kind>(price === null ? 'subtract' : 'add')
  const input = useRef<HTMLInputElement>(null)
  // Chạy sau khi hộp thoại mở, nếu không trình duyệt đặt con trỏ ở nút Đóng.
  useLayoutEffect(() => input.current?.focus(), [])
  return <OverlayForm title="Credit mua thêm" save={kind === 'add' ? 'Thêm Credit' : 'Trừ bớt Credit'} onClose={close}
    action={topupAction.bind(null, customerId)} prepare={data => validateTopup(data, remaining)} fieldOf={topupField}>
    <input type="hidden" name="request" value={request} />
    {price !== null && remaining > 0 ? <div className={styles.choices} role="radiogroup" aria-label="Thao tác">
      {([['add', 'Thêm Credit', 'Khách vừa mua thêm'], ['subtract', 'Trừ bớt', 'Nhập nhầm hoặc trả lại tiền']] as const).map(([value, label, description]) =>
        <label key={value}>
          <input type="radio" name="kind" className="visually-hidden" value={value} checked={kind === value} onChange={() => setKind(value)} />
          <strong>{label}</strong>{description}
        </label>)}
    </div> : <input type="hidden" name="kind" value={kind} />}
    <TopupFields kind={kind} price={price} remaining={remaining} input={input} />
  </OverlayForm>
}

function TopupFields({ kind, price, remaining, input }: Omit<TopupProps, 'customerId'> & { kind: Kind, input: React.Ref<HTMLInputElement> }) {
  const errors = useFieldErrors()
  const [value, setValue] = useState('')
  // null: chưa sửa tay, số tiền đi theo số Credit × giá bán.
  const [money, setMoney] = useState<string | null>(null)
  const amount = creditAmount(value)
  const suggested = amount && price ? number(Math.round(amount * price)) : ''
  const add = kind === 'add'
  const after = amount ? remaining + (add ? amount : -amount) : null
  return <>
    <div className={styles.pair}>
      <Field label="Số Credit" required error={errors.credits}>
        <TextInput ref={input} name="credits" inputMode="decimal" maxLength={20} value={value} onChange={event => setValue(event.target.value)} />
      </Field>
      <Field label={add ? 'Số tiền khách trả' : 'Tiền trả lại khách'} required error={errors.amount}>
        <TextInput name="amount" inputMode="numeric" maxLength={20} value={money ?? suggested} onChange={event => setMoney(event.target.value)}
          suffix={<span className="muted">₫</span>} />
      </Field>
    </div>
    <p className={styles.planNote}>{price !== null && `Gợi ý theo giá bán ${vnd(price)}/Credit, sửa được. `}{add ? 'Nhập 0 đồng nếu tặng khách.' : 'Nhập 0 đồng nếu không trả lại tiền.'}</p>
    <Field label={add ? 'Ghi chú' : 'Lý do'} required={!add} hint="Chỉ công ty thấy." error={errors.note}>
      <Textarea name="note" rows={2} maxLength={500} placeholder={add ? 'Ví dụ: Chuyển khoản ngày 15/12' : 'Ví dụ: Nhập nhầm số Credit'} />
    </Field>
    <Notice>{after !== null && after >= 0 ? <>Sau khi lưu, khách còn <strong>{credits(after)} Credit</strong> mua thêm.</> : <>Khách đang còn <strong>{credits(remaining)} Credit</strong> mua thêm.</>}
      {add && ' Không hết hạn, chỉ dùng khi hết Credit của gói.'}</Notice>
  </>
}

export function TopupButton(props: TopupProps) {
  // Mỗi lần mở hộp thoại có một mã riêng: bấm lưu lại sau khi mất kết nối không cộng hai lần.
  const [request, setRequest] = useState('')
  if (props.price === null && !props.remaining) return null
  return <>
    <Button size={32} variant="secondary" icon={props.price !== null && <Plus />} onClick={() => setRequest(crypto.randomUUID())}>
      {props.price !== null ? 'Thêm Credit' : 'Trừ bớt'}
    </Button>
    {request && <TopupDialog key={request} {...props} request={request} close={() => setRequest('')} />}
  </>
}
