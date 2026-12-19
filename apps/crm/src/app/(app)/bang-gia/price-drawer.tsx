'use client'

import { useState } from 'react'
import type { Currency, PriceListItem, PricingMode } from '@crm/core'
import { routes } from '@crm/core/mode'
import { Calculator, Save, X } from '@/components/icons'
import { Button, ButtonLink, DatePicker, Drawer, Field, Notice, Select, TextInput } from '@/components/ui'
import { decimal, localInput, number } from '@/components/providers/format'
import { useOperation } from '@/components/providers/use-operation'
import drawer from '@/components/providers/drawer.module.css'
import type { PricingData } from '@/server/providers'
import { savePrice } from './actions'
import styles from './pricing.module.css'

type Props = {
  data: PricingData
  initial: string | null
  copy: PriceListItem | null
  provider: string
  close: () => void
  saved: () => void
}

function display(value?: string | null) {
  if (!value) return ''
  const [whole, fraction] = value.split('.')
  return number(Number(whole)) + (fraction ? ',' + fraction : '')
}

export function PriceDrawer({ data, initial, copy, provider, close, saved }: Props) {
  const { pending, error, run } = useOperation()
  const first = data.models.find(model => model.code === (copy?.modelCode ?? initial))
    ?? data.models.find(model => model.providerCode === provider) ?? data.models[0]
  const [source, setSource] = useState(first?.providerCode ?? '')
  const [code, setCode] = useState(first?.code ?? '')
  const [currency, setCurrency] = useState<Currency>(copy?.currency ?? 'VND')
  const [split, setSplit] = useState(copy?.mode !== 'total')
  const [rate, setRate] = useState(display(data.rate))
  const [effectiveAt] = useState(() => localInput(new Date()))
  const [values, setValues] = useState({
    inputPrice: display(copy?.inputPrice), outputPrice: display(copy?.outputPrice),
    totalPrice: display(copy?.totalPrice), imagePrice: display(copy?.imagePrice),
  })
  const models = data.models.filter(item => item.providerCode === source)
  const image = models.find(model => model.code === code)?.purpose === 'image'
  const mode: PricingMode = image ? 'image' : split ? 'split' : 'total'
  const amount = (key: keyof typeof values) => values[key].trim() ? Number(decimal(values[key])) : NaN
  const subtotal = image ? amount('imagePrice') : split
    ? (amount('inputPrice') * 6000 + amount('outputPrice') * 4000) / 1000000 : amount('totalPrice') / 100
  const cost = subtotal * (currency === 'USD' ? Number(decimal(rate)) || NaN : 1)
  function price(key: keyof typeof values, label: string) {
    return <Field label={label}><TextInput required inputMode="decimal" name={key} value={values[key]} placeholder="0"
      suffix={<span className={styles.suffix}>{currency === 'VND' ? '₫' : 'USD'}</span>}
      onChange={event => setValues({ ...values, [key]: event.target.value })}
      onBlur={event => {
        const raw = decimal(event.target.value)
        if (/^\d{1,12}(?:\.\d{1,8})?$/.test(raw)) setValues(old => ({ ...old, [key]: display(raw) }))
      }} /></Field>
  }

  return (
    <div className={drawer.panel + ' ' + styles.panel}>
      <Drawer open width={480} title="Thêm phiên bản giá" onClose={close} dismissible={!pending} actions={<>
        <Button icon={<X />} variant="secondary" disabled={pending} onClick={close}>Hủy</Button>
        <Button icon={<Save />} type="submit" form="new-price" disabled={!code} loading={pending}>Lưu phiên bản giá</Button>
      </>}>
        {!data.models.length ? <div className="stack">
          <Notice>Chọn model ở trang Nhà cung cấp API trước khi thêm giá.</Notice>
          <ButtonLink href={routes.providers}>Nhà cung cấp API</ButtonLink>
        </div> : (
          <form id="new-price" className={'stack ' + styles.form} onSubmit={event => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            run(() => savePrice(form), saved)
          }}>
            <div className={styles.cols}>
              <Field label="Nhà cung cấp"><Select value={source} onChange={event => {
                setSource(event.target.value)
                setCode(data.models.find(model => model.providerCode === event.target.value)?.code ?? '')
              }}>
                {data.providers.map(item => <option value={item.code} key={item.code}
                  disabled={!data.models.some(model => model.providerCode === item.code)}>{item.name}</option>)}
              </Select></Field>
              <Field label="Model"><Select name="model" value={code} onChange={event => setCode(event.target.value)}>
                {models.map(model => <option key={model.code} value={model.code}>{model.upstreamModel}{model.purpose === 'image' && ' · Ảnh'}</option>)}
              </Select></Field>
            </div>
            <input type="hidden" name="mode" value={mode} />
            {!image && <fieldset>
              <legend>Cách tính giá</legend>
              <div className={styles.cols}>
                <label className={styles.option}><input type="radio" className="visually-hidden" name="method" checked={split} onChange={() => setSplit(true)} />
                  <strong>Giá In / Out riêng</strong>Token vào và ra tính khác nhau</label>
                <label className={styles.option}><input type="radio" className="visually-hidden" name="method" checked={!split} onChange={() => setSplit(false)} />
                  <strong>Một giá chung</strong>Cộng In và Out rồi nhân giá</label>
              </div>
            </fieldset>}
            <div className={styles.line}>
              <fieldset>
                <legend>Đơn vị tiền</legend>
                <div className={styles.currency}>
                  {(['VND', 'USD'] as const).map(unit => <label key={unit}>
                    <input type="radio" className="visually-hidden" name="currency" value={unit}
                      checked={currency === unit} onChange={() => setCurrency(unit)} />{unit === 'VND' ? '₫' : 'USD'}
                  </label>)}
                </div>
              </fieldset>
              <Field label="Hiệu lực từ"><DatePicker required time name="effectiveAt" defaultValue={effectiveAt} /></Field>
            </div>
            {!data.rate && <Field label="Tỷ giá USD sang VND" hint="Chưa đặt tỷ giá trong Cài đặt. Nhập số đồng cho 1 USD.">
              <TextInput required name="rate" inputMode="decimal" value={rate} onChange={event => setRate(event.target.value)} />
            </Field>}
            <div className={styles.prices}>
              {image ? price('imagePrice', 'Giá mỗi ảnh') : split ? <>
                {price('inputPrice', 'Giá In · 1M token')}{price('outputPrice', 'Giá Out · 1M token')}
              </> : price('totalPrice', 'Giá chung · 1M token')}
            </div>
            <div className={styles.estimate} role="status"><Calculator />
              <span>{Number.isFinite(cost) && cost >= 0
                ? (image ? 'Một ảnh' : 'Bài dùng 6.000 token In và 4.000 token Out') + ' tốn khoảng ' + number(Math.round(cost)) + ' ₫.'
                  + (image ? ` Khách gói Credit bị trừ ${number(Math.round(cost))} Credit mỗi ảnh khi 1 Credit = 1 ₫.` : '')
                : 'Nhập giá để xem chi phí ước tính.'}
                {currency === 'USD' && rate && <small>1 USD = {rate} ₫</small>}
              </span>
            </div>
            <Field label={<>URL nguồn công bố <span className={styles.suffix}>· tùy chọn</span></>}>
              <TextInput type="url" name="sourceUrl" defaultValue={copy?.sourceUrl ?? ''} placeholder="https://openrouter.ai/models/..." maxLength={2048} />
            </Field>
            {error && <Notice tone="error">{error}</Notice>}
          </form>
        )}
      </Drawer>
    </div>
  )
}
