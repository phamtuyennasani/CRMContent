'use client'

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { routes } from '@crm/core/mode'
import { Calculator, Save, Search17, Tag, X } from '@/components/icons'
import { Badge, Button, ButtonLink, Dialog, EmptyState, Field, Notice, PageHeader, Select, Table, TextInput } from '@/components/ui'
import { creditPrice, decimal, number } from '@/components/providers/format'
import { useOperation } from '@/components/providers/use-operation'
import { useAppRouter } from '@/components/shell/navigation'
import type { CreditPricingData } from '@/server/providers'
import { saveCreditPrice } from './actions'
import common from '@/components/customers/records.module.css'
import styles from './pricing.module.css'

type Model = CreditPricingData['models'][number]
/** Số token của một bài thường gặp, chỉ để làm ví dụ khi nhập giá. */
const exampleTokens = 40_000

function PriceDialog({ model, holdTokens, close, saved }: { model: Model, holdTokens: number, close: () => void, saved: (message: string) => void }) {
  const { pending, error, run } = useOperation()
  const [value, setValue] = useState(model.creditPrice ? number(Number(model.creditPrice)) : '')
  const input = useRef<HTMLInputElement>(null)
  // Chạy sau khi hộp thoại mở, nếu không trình duyệt đặt con trỏ ở nút Đóng.
  useLayoutEffect(() => input.current?.select(), [])
  const image = model.purpose === 'image'
  const price = value.trim() ? Number(decimal(value)) : NaN
  const credits = (amount: number) => <strong>{amount.toLocaleString('vi-VN', { maximumFractionDigits: 2 })} Credit</strong>
  const save = (next: string | null) => run(() => saveCreditPrice(model.code, next),
    () => saved(next === null ? `Đã bỏ giá Credit của ${model.name}.` : `Đã lưu giá Credit của ${model.name}.`))
  return <Dialog open width={460} title={`Giá Credit · ${model.name}`} onClose={close} dismissible={!pending} actions={<>
    {model.creditPrice && <Button variant="ghost" disabled={pending} onClick={() => save(null)}>Bỏ giá</Button>}
    <Button icon={<X />} variant="secondary" disabled={pending} onClick={close}>Hủy</Button>
    <Button icon={<Save />} type="submit" form="credit-price" loading={pending}>Lưu giá</Button>
  </>}>
    <form id="credit-price" className="stack" onSubmit={event => { event.preventDefault(); save(decimal(value)) }}>
      <Field label={image ? 'Số Credit cho 1 ảnh' : 'Số Credit cho 1 triệu token'} hint={image ? undefined : 'Tính trên tổng token vào và ra của mọi lần gọi AI để viết bài.'}>
        <TextInput required ref={input} inputMode="decimal" value={value} placeholder="0" maxLength={20}
          suffix={<span className={styles.suffix}>{image ? 'Credit / ảnh' : 'Credit / 1M token'}</span>}
          onChange={event => setValue(event.target.value)} />
      </Field>
      <div className={styles.estimate} role="status"><Calculator />
        <span>{!(price > 0) ? 'Nhập giá để xem ví dụ.'
          : image ? <>Bài có 3 ảnh bị trừ {credits(price * 3)} cho phần ảnh.</>
          : <>Bài dùng {number(exampleTokens)} token bị trừ {credits(price * exampleTokens / 1_000_000)}.
            <small>Bài 1.200 từ được giữ trước {Math.max(1, Math.ceil(price * holdTokens / 1_000_000)).toLocaleString('vi-VN')} Credit, viết xong hoàn phần dư.</small></>}</span>
      </div>
      <p className={styles.applies}>Áp dụng cho bài tạo từ lúc lưu. Bài đã nhận vẫn tính theo giá lúc nhận.</p>
      {error && <Notice tone="error">{error}</Notice>}
    </form>
  </Dialog>
}

export function CreditPriceList({ data, initial, tabs }: { data: CreditPricingData, initial: string | null, tabs: ReactNode }) {
  const router = useAppRouter()
  const [query, setQuery] = useState('')
  const [purpose, setPurpose] = useState('')
  const [editing, setEditing] = useState(initial)
  const [message, setMessage] = useState('')
  const model = data.models.find(item => item.code === editing)
  const text = query.trim().toLowerCase()
  const rows = data.models.filter(item => (!purpose || item.purpose === purpose)
    && (!text || [item.name, item.upstreamModel, item.provider].some(value => value.toLowerCase().includes(text))))
  const missing = data.models.filter(item => item.active && !item.creditPrice).length
  const close = () => {
    setEditing(null)
    if (initial !== null) router.replace(routes.pricing, { scroll: false })
  }
  return <div className={styles.page}>
    <PageHeader title="Bảng giá" description="Giá Credit là số Credit khách bị trừ khi dùng model. Khách dùng gói theo Credit chỉ chọn được model đã có giá." />
    <div className={common.tabs}>{tabs}</div>
    {data.models.length > 0 && <div className={common.filter}>
      <TextInput icon={<Search17 />} type="search" aria-label="Tìm model" placeholder="Tìm theo model hoặc nhà cung cấp" value={query}
        onChange={event => setQuery(event.target.value)} />
      <Select aria-label="Lọc loại model" value={purpose} onChange={event => setPurpose(event.target.value)}>
        <option value="">Tất cả loại model</option><option value="text">Viết bài</option><option value="image">Tạo ảnh</option>
      </Select>
    </div>}
    {message && <Notice>{message}</Notice>}
    {!message && missing > 0 && <Notice tone="warning">Còn {number(missing)} model đang bật chưa có giá Credit. Khách dùng gói theo Credit chưa chọn được các model này.</Notice>}
    <Table role="table" aria-label="Giá Credit theo model" className={`${common.table} ${styles.credits}`}>
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader">Model</th>
        <th scope="col" role="columnheader">Nhà cung cấp</th>
        <th scope="col" role="columnheader">Loại</th>
        <th scope="col" role="columnheader" className="num">Giá Credit</th>
        <th scope="col" role="columnheader"><span className="visually-hidden">Thao tác</span></th>
      </tr></thead>
      <tbody role="rowgroup">
        {rows.map(item => <tr role="row" key={item.code}>
          <td role="cell" className={common.lead}><strong>{item.name}</strong>
            {item.upstreamModel !== item.name && <small>{item.upstreamModel}</small>}{!item.active && <small>Đang tắt</small>}</td>
          <td role="cell"><span className={common.mobile} aria-hidden>Nhà cung cấp</span>{item.provider}</td>
          <td role="cell"><span className={common.mobile} aria-hidden>Loại</span>{item.purpose === 'image' ? 'Tạo ảnh' : 'Viết bài'}</td>
          <td role="cell" className="num"><span className={common.mobile} aria-hidden>Giá Credit</span>{item.creditPrice
            ? <span>{creditPrice(item.purpose, item.creditPrice)}</span> : <Badge status="attention">Chưa có giá</Badge>}</td>
          <td role="cell" className={common.action}><Button size={32} variant={item.creditPrice ? 'secondary' : 'primary'}
            aria-label={`${item.creditPrice ? 'Đổi giá' : 'Đặt giá'} ${item.name}`}
            onClick={() => { setMessage(''); setEditing(item.code) }}>{item.creditPrice ? 'Đổi giá' : 'Đặt giá'}</Button></td>
        </tr>)}
        {!rows.length && <tr role="row"><td role="cell" colSpan={5}>
          {data.models.length ? <EmptyState variant="filtered" title="Không tìm thấy model phù hợp" />
            : <EmptyState icon={<Tag />} title="Chưa có model" description="Thêm nhà cung cấp API và chọn model trước khi đặt giá."
              actions={<ButtonLink href={routes.providers}>Nhà cung cấp API</ButtonLink>} />}
        </td></tr>}
      </tbody>
    </Table>
    {model && <PriceDialog key={model.code} model={model} holdTokens={data.holdTokens} close={close}
      saved={text => { setMessage(text); close() }} />}
  </div>
}
