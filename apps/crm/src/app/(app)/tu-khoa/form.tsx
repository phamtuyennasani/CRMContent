'use client'

import Link from 'next/link'
import { useRef, useState, useTransition, type FormEvent } from 'react'
import type { KeywordInput, KeywordKind, KeywordSettings } from '@crm/core'
import { Search17 } from '@/components/icons'
import { number } from '@/components/articles/format'
import { Button, ButtonLink, Checkbox, Field, Notice, Select, Switch, Textarea, TextInput } from '@/components/ui'
import { analyze } from './actions'
import styles from './keywords.module.css'
import { useAppRouter } from '@/components/shell/navigation'

type Props = {
  sites: { id: string, domain: string, customer_id: string, customer: string }[]
  hasCustomer: boolean
  models: { code: string, name: string, priced: boolean }[]
  markets: Record<string, { name: string }>
  languages: Record<string, { name: string }>
  kinds: Record<KeywordKind, string>
  settings: KeywordSettings
  selected: string
}

export function AnalysisForm({ sites, hasCustomer, models, markets, languages, kinds, settings, selected }: Props) {
  const router = useAppRouter()
  const [pending, start] = useTransition()
  const [customer, setCustomer] = useState('')
  const [seed, setSeed] = useState('')
  const [business, setBusiness] = useState('')
  const [audience, setAudience] = useState('')
  const [ai, setAi] = useState(false)
  const [error, setError] = useState('')
  const [reused, setReused] = useState('')
  const request = useRef<{ payload: string, id: string } | null>(null)
  const customers = new Map(sites.map(s => [s.customer_id, s.customer]))
  const choices = sites.filter(s => !customer || s.customer_id === customer)
  const available = models.filter(m => m.priced)
  const useAi = ai && available.length > 0

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (pending) return
    const data = new FormData(e.currentTarget)
    const types = data.getAll('kinds') as KeywordKind[]
    setReused('')
    if (!types.length) return setError('Chọn ít nhất một dạng gợi ý.')
    const fields = {
      seed, business, audience, siteId: String(data.get('site')), kinds: types,
      country: data.get('country') as KeywordInput['country'], locale: data.get('locale') as KeywordInput['locale'],
      ...(useAi ? { model: String(data.get('model')) } : {}),
    }
    const payload = JSON.stringify(fields)
    if (request.current?.payload !== payload) request.current = { payload, id: crypto.randomUUID() }
    const requestId = request.current.id
    setError('')
    start(async () => {
      try {
        const result = await analyze({ ...fields, requestId })
        if ('error' in result) return setError(result.error)
        request.current = null
        if (result.reused) setReused(result.id)
        router.push('/tu-khoa?id=' + result.id + '#ket-qua')
      } catch {
        setError('Chưa nhận được phản hồi. Kiểm tra kết nối và thử lại với cùng thông tin để tránh tạo lượt trùng.')
      }
    })
  }

  if (!settings.enabled) return <Notice tone="warning">Phân tích từ khóa đang tắt. <Link href="/cai-dat/tu-khoa">Mở cài đặt</Link></Notice>
  if (!sites.length) return <div className="stack">
    <p className={styles.muted}>{hasCustomer ? 'Thêm website cho khách hàng để lưu kết quả và dùng từ khóa khi viết bài.'
      : 'Tạo khách hàng đầu tiên, sau đó thêm website cho khách để bắt đầu phân tích.'}</p>
    {!hasCustomer && <ButtonLink href="/khach-hang">Thêm khách hàng</ButtonLink>}
    <ButtonLink variant={hasCustomer ? 'primary' : 'secondary'} href="/website">Thêm website</ButtonLink>
  </div>

  return <form className="stack" onSubmit={submit}>
    <div className={styles.pair}>
      <Field label="Khách hàng">
        <Select value={customer} onChange={e => setCustomer(e.target.value)}>
          <option value="">Tất cả</option>
          {Array.from(customers, ([id, name]) => <option key={id} value={id}>{name}</option>)}
        </Select>
      </Field>
      <Field label="Website" required>
        <Select key={customer} name="site" defaultValue={choices.length === 1 ? choices[0]?.id : ''}>
          <option disabled value="">Chọn website</option>
          {choices.map(s => <option key={s.id} value={s.id}>{s.domain}</option>)}
        </Select>
      </Field>
    </div>
    <Field label="Chủ đề hoặc sản phẩm" required counter={seed.length + '/80'}>
      <TextInput maxLength={80} value={seed} onChange={e => setSeed(e.target.value)} placeholder="Ví dụ, bàn làm việc" />
    </Field>
    <div className={styles.pair}>
      <Field label="Thị trường"><Select name="country" defaultValue="VN">
        {Object.entries(markets).map(([code, m]) => <option key={code} value={code}>{m.name}</option>)}
      </Select></Field>
      <Field label="Ngôn ngữ"><Select name="locale" defaultValue="vi">
        {Object.entries(languages).map(([code, l]) => <option key={code} value={code}>{l.name}</option>)}
      </Select></Field>
    </div>
    <fieldset className={styles.suggestions}>
      <legend>Dạng gợi ý</legend>
      {Object.entries(kinds).map(([id, label]) => <Checkbox key={id} name="kinds" value={id}
        defaultChecked={id !== 'prepositions'}>{label}</Checkbox>)}
    </fieldset>
    <Field label="Sản phẩm, dịch vụ thực tế" counter={business.length + '/1.500'}>
      <Textarea maxLength={1500} value={business} onChange={e => setBusiness(e.target.value)} />
    </Field>
    <Field label="Khách hàng mục tiêu" counter={audience.length + '/300'}>
      <TextInput maxLength={300} value={audience} onChange={e => setAudience(e.target.value)} />
    </Field>
    <div className={styles.ai}>
      <Switch checked={useAi} disabled={!available.length} onChange={e => setAi(e.target.checked)}
        description={'Trần phí AI dự tính ' + number(settings.maxAiCostVnd) + ' ₫ mỗi lượt'}>Nhờ AI chọn và nhóm chủ đề</Switch>
      {useAi && <Select aria-label="Model chọn và nhóm chủ đề" name="model" required>
        {available.map(m => <option key={m.code} value={m.code}>{m.name}</option>)}
      </Select>}
      {!models.length && <Link className={styles.link} href="/nha-cung-cap-api">Bật model viết bài để dùng AI</Link>}
      {models.length > available.length && <Link className={styles.link} href="/bang-gia?tab=von">Nhập giá vốn để dùng model chưa có giá</Link>}
    </div>
    {error && <Notice tone="error">{error}</Notice>}
    {reused && reused === selected && <Notice>Đã mở lại lượt phân tích trùng khớp. Không trừ thêm lượt.</Notice>}
    <Button icon={<Search17 />} type="submit" loading={pending} disabled={!seed.trim()} size={48}>Phân tích từ khóa</Button>
  </form>
}
