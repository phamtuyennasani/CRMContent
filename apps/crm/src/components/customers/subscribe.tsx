'use client'

import Link from 'next/link'
import { useState, useTransition, type ComponentProps } from 'react'
import type { ServicePackage } from '@crm/core'
import { routes } from '@crm/core/mode'
import { autoRenewAction, stopSubscriptionAction, subscribeAction } from '@/app/(app)/khach-hang/actions'
import { Alert16, Plus } from '@/components/icons'
import { Button, Checkbox, Field, Notice, Select, Switch } from '@/components/ui'
import { credits, dateTime, number, packageQuota, unit, vnd } from './format'
import { Confirm, IntegerInput, OverlayForm, useFieldErrors, type FieldErrors } from './forms'
import { validatePrice } from './validation'
import styles from './forms.module.css'

const dayMs = 86_400_000

type PackageSelectProps = { packages: ServicePackage[], empty: string } & Pick<ComponentProps<typeof Select>, 'value' | 'onChange' | 'id' | 'required' | 'aria-invalid' | 'aria-describedby'>

export function PackageSelect({ packages, empty, onChange, ...props }: PackageSelectProps) {
  return <Select {...props} name="package" onChange={event => {
    // Select không phát sự kiện input, nên tự báo để form xóa lỗi của ô này.
    event.target.form?.querySelector('[name=package]')?.dispatchEvent(new Event('input', { bubbles: true }))
    onChange?.(event)
  }}>
    <option value="">{empty}</option>
    {packages.map(({ id, content }) => <option key={id} value={id}>{content.name} · {packageQuota(content)} · {number(content.days)} ngày{content.priceVnd ? ` · ${vnd(content.priceVnd)}` : ''}</option>)}
  </Select>
}

export interface OpenSubscription {
  id: string
  name: string
  kind: 'articles' | 'credits'
  /** Phần của gói chưa dùng. */
  remaining: number
  startsAt: Date
  endsAt: Date
  /** Hết hạn thì tự sang chu kỳ mới. Chỉ có hiệu lực với gói cuối cùng. */
  autoRenew: boolean
  /** Chu kỳ do tự gia hạn tạo trước cho bài đã hẹn. */
  renewed: boolean
}

/** Công tắc tự gia hạn trong form đăng ký. */
export function RenewSwitch({ checked, onChange }: { checked: boolean, onChange: (checked: boolean) => void }) {
  return <Switch name="renew" className={styles.toggle} checked={checked} onChange={event => onChange(event.target.checked)}
    description={checked ? 'Hết hạn thì bắt đầu ngay chu kỳ mới, cấp lại đủ hạn mức của gói.' : 'Hết hạn thì khách không viết được nữa, cho tới khi bạn đăng ký lại.'}>
    Tự gia hạn
  </Switch>
}

/** Tiền của lần đăng ký. Đặt key theo gói để giá đổi theo gói đang chọn. */
export function PriceFields({ price, renew, error }: { price: number | null, renew: boolean, error: string | undefined }) {
  const [paid, setPaid] = useState(false)
  return <>
    <Field label="Khách phải trả" error={error} hint={renew ? 'Các chu kỳ tự gia hạn sau cũng tính giá này.' : 'Sửa nếu bạn bán khác giá của gói.'}>
      <IntegerInput name="price" value={price} suffix="₫" />
    </Field>
    <Checkbox name="paid" checked={paid} onChange={event => setPaid(event.target.checked)}
      description="Ghi nhận đã nhận đủ tiền hôm nay. Chưa trả thì ghi nhận sau ở mục Gói đã đăng ký.">Khách đã trả đủ tiền</Checkbox>
  </>
}

type SubscribeProps = {
  customerId: string
  packages: ServicePackage[]
  /** Gói đang dùng và các gói chờ, theo thứ tự thời gian. */
  open: OpenSubscription[]
  /** Khách đang dùng key riêng hoặc không giới hạn: đăng ký gói sẽ chuyển sang dùng theo gói. */
  other?: string
}

function validateSubscribe(data: FormData): FieldErrors {
  const errors: FieldErrors = {}
  if (!data.get('package')) errors.package = 'Chọn gói.'
  if (data.has('open') && !data.get('start')) errors.start = 'Chọn thời điểm bắt đầu.'
  return { ...errors, ...validatePrice(data) }
}

const subscribeField = (message: string) => /^Chọn gói/.test(message) ? 'package' : /thời điểm bắt đầu/.test(message) ? 'start' : /giá phải trả/i.test(message) ? 'price' : undefined

function SubscribeFields({ packages, open, other, request }: Omit<SubscribeProps, 'customerId'> & { request: string }) {
  const errors = useFieldErrors()
  const [now] = useState(() => new Date())
  const [selected, setSelected] = useState('')
  const [start, setStart] = useState('')
  const last = open.at(-1)
  const [renew, setRenew] = useState(!!last?.autoRenew)
  const queued = !!last && last.startsAt > now
  const content = packages.find(item => item.id === selected)?.content
  const from = !last ? now : start === 'now' ? now : start === 'after' ? last.endsAt : null
  const current = open.find(item => item.startsAt <= now)
  return <>
    <input type="hidden" name="request" value={request} />
    <Field label="Gói" required error={errors.package}>
      <PackageSelect packages={packages} empty="Chọn gói" value={selected} onChange={event => setSelected(event.target.value)} />
    </Field>
    {last && <fieldset className={styles.plans}>
      <input type="hidden" name="open" value="1" />
      <legend>Bắt đầu</legend>
      <div className={styles.choices}>
        <label>
          <input type="radio" name="start" className="visually-hidden" value="after" checked={start === 'after'} onChange={() => setStart('after')} aria-invalid={!!errors.start} />
          <strong>Nối tiếp</strong>Khi gói {last.name} hết hạn, {dateTime(last.endsAt)}
        </label>
        <label data-disabled={queued || undefined}>
          <input type="radio" name="start" className="visually-hidden" value="now" disabled={queued} checked={start === 'now'} onChange={() => setStart('now')} />
          <strong>Ngay bây giờ</strong>{!queued ? 'Gói đang dùng dừng lại' : last.renewed ? 'Hủy các bài hẹn sau ngày hết hạn trước' : 'Hủy gói chờ trước để bắt đầu ngay'}
        </label>
      </div>
      {errors.start && <span role="alert" className="field-error"><Alert16 />{errors.start}</span>}
    </fieldset>}
    {start === 'now' && current && current.remaining > 0 && <Notice tone="warning">
      Gói {current.name} còn {credits(current.remaining)} {unit(current.kind)} chưa dùng, phần này không chuyển sang gói mới. Bài đã nhận vẫn viết bình thường.
    </Notice>}
    {start === 'after' && last?.autoRenew && <Notice>Gói {last.name} không tự gia hạn nữa, gói mới thay cho chu kỳ tiếp theo.</Notice>}
    <RenewSwitch checked={renew} onChange={setRenew} />
    {content && <PriceFields key={selected} price={content.priceVnd} renew={renew} error={errors.price} />}
    {other && <Notice tone="warning">Khách đang ở chế độ {other}. Đăng ký xong, khách chuyển sang dùng theo gói.</Notice>}
    {content && from && <Notice>
      Khách được <strong>{packageQuota(content)}</strong>, dùng từ {dateTime(from)} đến <strong>{dateTime(new Date(from.getTime() + content.days * dayMs))}</strong>.
      {renew && <> Sau đó cứ {number(content.days)} ngày lại tự gia hạn một lần, cho tới khi bạn tắt. Chu kỳ mới được tính là chưa trả tiền cho tới khi bạn ghi nhận.</>}
    </Notice>}
  </>
}

export function SubscribeButton(props: SubscribeProps) {
  // Mỗi lần mở hộp thoại có một mã riêng: bấm lưu lại sau khi mất kết nối không đăng ký hai lần.
  const [request, setRequest] = useState('')
  const { customerId, packages, open } = props
  const label = open.length ? 'Gia hạn / đổi gói' : 'Đăng ký gói'
  return <>
    <Button variant={open.length ? 'secondary' : 'primary'} icon={<Plus />} onClick={() => setRequest(crypto.randomUUID())}>{label}</Button>
    {request && <OverlayForm key={request} title={label} save="Đăng ký" onClose={() => setRequest('')} action={subscribeAction.bind(null, customerId)}
      prepare={validateSubscribe} fieldOf={subscribeField}>
      {packages.length ? <SubscribeFields {...props} request={request} />
        : <Notice tone="warning">Chưa có gói nào. Tạo gói ở <Link href={routes.packages}>Gói dịch vụ</Link> trước.</Notice>}
    </OverlayForm>}
  </>
}

/** Dừng gói đang dùng hoặc hủy gói chờ. */
export function StopSubscription({ customerId, item, upcoming }: { customerId: string, item: { id: string, name: string }, upcoming: boolean }) {
  const label = upcoming ? 'Hủy gói chờ' : 'Dừng gói'
  return <Confirm title={`${label}?`} label={label} action={stopSubscriptionAction.bind(null, customerId, item.id)}>
    {upcoming ? <>Gói {item.name} bị bỏ khỏi lịch, khách không được dùng gói này.</>
      : <>Gói {item.name} hết hiệu lực ngay, phần chưa dùng không được giữ lại. Bài đã nhận vẫn viết bình thường.</>}
  </Confirm>
}

/** Bật, tắt tự gia hạn cho gói cuối cùng của khách. open: gói đang dùng và các gói chờ theo thứ tự thời gian, có ít nhất một gói. */
export function AutoRenew({ customerId, open, now }: { customerId: string, open: OpenSubscription[], now: Date }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const { id, autoRenew } = open.at(-1)!
  // Chu kỳ tạo trước cho bài hẹn cũng là do tự gia hạn: ngày cần báo là ngày hết hạn của gói đứng trước các chu kỳ đó.
  const item = open.findLast(item => !item.renewed || item.startsAt <= now) ?? open[0]!
  const named = item.startsAt > now
  return <>
    <Switch checked={autoRenew} disabled={pending} aria-label={`Tự gia hạn gói ${item.name}`} onChange={() => start(async () => {
      setError((await autoRenewAction(customerId, id, !autoRenew)).error ?? '')
    })} description={<>{named && <>{item.name}<br /></>}{autoRenew ? 'Chu kỳ mới từ' : 'Ngừng dùng từ'} {dateTime(item.endsAt)}</>}>
      {autoRenew ? 'Đang bật' : 'Đang tắt'}
    </Switch>
    {error && <span role="alert" className="field-error"><Alert16 />{error}</span>}
  </>
}
