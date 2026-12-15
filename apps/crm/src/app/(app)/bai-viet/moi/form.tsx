'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, useTransition } from 'react'
import { ArrowRight, Bolt, CalendarClock, Check15, Minus, Plus16, Sparkles } from '@/components/icons'
import { Button, Card, Checkbox, Chip, Field, Meter, Notice, PageHeader, PasswordInput, Select, Switch, Textarea, TextInput, Topbar } from '@/components/ui'
import { credit, date, language, number, stamp, time } from '@/components/articles/format'
import type { Scope, WriterOptions } from '@/server/articles'
import { checkKey, getQuote, submitArticle } from './actions'
import styles from './form.module.css'

type Props = { scope: Scope, initial: WriterOptions, siteId: string, request: string, user: string, keyword: string, locale: string, now: Date, analysis: string }
const tones = ['Thân thiện', 'Chuyên nghiệp', 'Tư vấn', 'Thuyết phục', 'Trang trọng', 'Hài hước']
const formats = ['Hướng dẫn', 'SEO', 'Chuyên gia', 'Kể chuyện', 'Danh sách', 'Tin tức']
const modes = { service: 'Hạn mức của gói', saved: 'Key đã lưu', once: 'Nhập key cho bài này' }
const offline = 'Chưa nhận được xác nhận. Giữ nguyên nội dung và bấm lại, hệ thống sẽ không tạo bài trùng.'

function Balance({ data, admin, at }: { data: WriterOptions, admin: boolean, at: Date }) {
  const balance = data.balance
  if (!balance?.month) return <Notice>Không giới hạn số bài. Dùng model của hệ thống.</Notice>
  const { month, day } = balance
  const unit = balance.unit === 'credits' ? 'Credit' : 'bài'
  const fmt = (n: number, round?: 'down' | 'up') => unit === 'Credit' ? credit(n, round) : number(n)
  return <div className={styles.balance}>
    <div><strong>Hạn mức của gói · {fmt(month.limit)} {unit}/tháng</strong><span>Tính cho ngày {date(at)}</span></div>
    <Meter used={month.used} held={month.reserved} total={month.limit} />
    <div className={styles.legend}>
      <span>Đã dùng {fmt(month.used, 'up')}</span><span>Đang giữ {fmt(month.reserved, 'up')}</span>
      <span>Còn {fmt(month.remaining, 'down')} tháng này{day && ' · ' + fmt(day.remaining, 'down') + ' hôm đó'}</span>
      <span>Cấp lại {date(month.resetsAt)}</span>
    </div>
    {admin && <p>Bài viết giùm trừ vào hạn mức của khách. Không dùng key riêng của khách.</p>}
  </div>
}

export function CreateForm({ scope, initial, siteId, request, user, keyword, locale, now, analysis }: Props) {
  const router = useRouter()
  const single = !initial.balance
  const initialLimit = initial.balance?.plan.kind === 'own' ? null : initial.balance?.plan.maxLength
  const defaultState = {
    site: siteId, customer: initial.customer, request, keyword, locale, scheduled: false, when: '', auto: false,
    timing: 'publish', model: initial.model, length: String(Math.min(1200, initialLimit ?? 2500)), tone: 'Thân thiện', style: 'SEO',
    research: initial.research, images: false, image: '', instructions: '', source: 'service',
  }
  const [draft, setDraft] = useState(defaultState)
  const [linked, setLinked] = useState(Boolean(analysis))
  const attach = linked && draft.site === siteId && draft.keyword.trim() === keyword && draft.locale === locale
  const [loaded, setLoaded] = useState(false)
  const [saved, setSaved] = useState('')
  const [options, setOptions] = useState(initial)
  const [pending, start] = useTransition()
  const [testing, test] = useTransition()
  const [error, setError] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})
  const [touched, setTouched] = useState(false)
  const [quoteError, setQuoteError] = useState('')
  const [baseUrl, setBaseUrl] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [search, setSearch] = useState('')
  const [editingLength, setEditingLength] = useState(false)
  const storage = 'crm:article:' + user + ':' + siteId
  const sites = scope.sites.filter(s => s.customer_id === draft.customer)
  const site = sites.find(s => s.id === draft.site)
  const when = draft.scheduled ? draft.when : ''
  const at = when ? new Date(when + ':00+07:00') : now
  const auto = !!site?.webhook && draft.auto
  const { balance, keys, imageModels } = options
  const plan = balance?.plan
  const sources = [
    ...(plan?.kind === 'own' ? [] : ['service'] as const),
    ...(keys.length ? ['saved'] as const : []),
    ...(!single && (!scope.companyAdmin || plan?.kind === 'own') ? ['once'] as const : []),
  ]
  const source = sources.find(s => s === draft.source) ?? sources[0]!
  const service = source === 'service'
  const credits = service && plan?.kind === 'credits'
  const max = service && plan && plan.kind !== 'own' ? plan.maxLength ?? 2500 : 2500
  const length = Number(draft.length)
  const tier = Math.min(2500, Math.max(600, Math.ceil(length / 100) * 100))
  const model = options.models.find(m => m.code === draft.model) ?? options.models.find(m => m.code === options.model)
  const key = keys.find(k => k.id === draft.model) ?? keys.find(k => k.isDefault) ?? keys[0]
  const selected = service ? model?.code : source === 'saved' ? key?.id : models.includes(draft.model) ? draft.model : models[0]
  const name = service ? model?.label : source === 'saved' ? key?.model : selected
  const image = imageModels.find(m => m.code === draft.image && m.priced) ?? imageModels.find(m => m.priced)
  const canImage = service ? !!image : source === 'saved' && !!options.ownImage
  const images = canImage && draft.images
  const textHold = model?.quote?.credit_holds.find(t => length <= t.through)?.amount
  const hold = credits ? images ? image?.total : textHold : service && plan?.kind === 'articles' ? 1 : null
  const quoteModel = service ? model?.code ?? '' : ''
  const quoteKey = JSON.stringify([draft.customer, when, tier, quoteModel])
  const [quoted, setQuoted] = useState(JSON.stringify([initial.customer, '', 1200, initial.model]))
  const changing = !single && quoteKey !== quoted
  const insufficient = hold && balance?.month && (hold > balance.month.remaining || (balance.day && hold > balance.day.remaining))
  const problem = quoteError || (!site ? 'Chọn website để nhận bài.' : service && balance && !balance.active ? 'Ngày viết nằm ngoài thời hạn gói.'
    : !selected ? service ? 'Chưa có model viết bài phù hợp.' : 'Kết nối API key và chọn model viết bài.'
    : credits && !hold ? 'Model chưa có giá. Hãy chọn model khác.'
    : insufficient ? 'Không đủ hạn mức. Chọn model khác, giảm độ dài hoặc đổi nguồn thanh toán.' : '')

  function clear(...names: string[]) {
    setFields(current => Object.fromEntries(Object.entries(current).filter(([name]) => !names.includes(name))))
  }

  function patch(next: Partial<typeof draft>) {
    setDraft(current => ({ ...current, ...next }))
    setTouched(true)
    setError('')
    clear(...Object.keys(next), ...('scheduled' in next ? ['when'] : []), ...('source' in next ? ['baseUrl', 'apiKey'] : []))
  }

  function fieldError(pattern: RegExp) {
    return pattern.test(error) ? error : undefined
  }

  useEffect(() => {
    try {
      const content = sessionStorage.getItem(storage)
      if (content && !keyword) {
        const previous = JSON.parse(content)
        if (scope.sites.some(s => s.id === previous.site && s.customer_id === previous.customer)) setDraft(previous)
      }
    } catch { setSaved('') }
    setLoaded(true)
  }, [storage, keyword, scope.sites])

  // Chỉ lưu và báo "tự lưu" sau khi người dùng đã thay đổi gì đó.
  useEffect(() => {
    if (!loaded || !touched) return
    try {
      sessionStorage.setItem(storage, JSON.stringify(draft))
      setSaved(time(new Date()))
    } catch { setSaved('') }
  }, [draft, loaded, touched, storage])

  useEffect(() => {
    if (!changing) return
    let active = true
    setQuoteError('')
    const timer = window.setTimeout(async () => {
      try {
        const response = await getQuote(draft.customer, when, tier, quoteModel)
        if (!active) return
        if (response.options) {
          const next = response.options
          const plan = next.balance?.plan
          if (next.customer !== options.customer && plan && plan.kind !== 'own' && plan.maxLength) {
            const limit = plan.maxLength
            setDraft(old => ({ ...old, length: String(Math.min(Number(old.length), limit)) }))
          }
          setOptions(next)
        }
        else setQuoteError(response.error ?? 'Chưa tính được hạn mức.')
      } catch { if (active) setQuoteError('Chưa tính được hạn mức. Kiểm tra kết nối và thử lại.') }
      if (active) setQuoted(quoteKey)
    }, 180)
    return () => { active = false; window.clearTimeout(timer) }
  }, [changing, draft.customer, when, tier, quoteModel, quoteKey, options.customer])

  function submit(element: HTMLFormElement) {
    const found: Record<string, string> = {}
    if (draft.scheduled && !draft.when) found.when = 'Chọn ngày giờ hẹn.'
    if (!site) found.site = 'Chọn website.'
    if (source === 'once') {
      if (!baseUrl.trim()) found.baseUrl = 'Nhập Base URL.'
      if (!apiKey) found.apiKey = 'Nhập API key.'
    }
    if (!draft.keyword.trim()) found.keyword = 'Nhập từ khóa.'
    if (!selected) found.model = 'Chọn model viết bài.'
    if (!(length >= 600 && length <= max)) found.length = `Độ dài phải từ 600 đến ${number(max)} từ.`
    setFields(found)
    const first = ['when', 'site', 'baseUrl', 'apiKey', 'keyword', 'model', 'length'].find(name => found[name])
    if (first) {
      setError('')
      ;(element.elements.namedItem(first) as HTMLElement | null)?.focus()
      return
    }
    const form = new FormData(element)
    form.set('length', draft.length)
    setError('')
    start(async () => {
      try {
        const result = await submitArticle(form)
        if (result.id) {
          try { sessionStorage.removeItem(storage) } catch { /* Trình duyệt không cho lưu nháp. */ }
          router.replace('/bai-viet/' + result.id)
        } else setError(result.error ?? offline)
      } catch { setError(offline) }
    })
  }
  const button = draft.scheduled ? 'Lên lịch' : 'Viết ngay'
  const title = (n: number, label: string) => <><span>{n}</span>{label}</>
  const summary = [
    ['Website', site?.domain], ['Thời điểm', when ? stamp(at) : button], ['Gửi bài', auto ? 'Tự gửi về website' : 'Giữ trong CRM'],
    ['Model viết bài', service && model?.provider ? name + ' · ' + model.provider : name],
    ...(images ? [['Model tạo ảnh', service ? image?.label + ' · ' + image?.provider : options.ownImage]] : []),
    ['Độ dài · ảnh', `${number(length)} từ · ${images ? '3 ảnh' : 'không ảnh'}`],
  ]
  return <>
    <div className={styles.top}><Topbar items={[{ label: 'Bài viết', href: '/bai-viet' }, { label: 'Viết bài mới' }]}
      actions={saved && <span><Check15 />Bản nháp tự lưu lúc {saved} · lỡ rời trang không mất nội dung</span>} /></div>
    <PageHeader title="Viết bài mới" description="AI tìm tư liệu, lập dàn ý, viết bài và chấm SEO. Thường xong trong 3–5 phút." />
    <form className={styles.form} noValidate onSubmit={e => { e.preventDefault(); submit(e.currentTarget) }}>
      <input type="hidden" name="request" value={draft.request} />
      <input type="hidden" name="customer" value={draft.customer} />
      <input type="hidden" name="source" value={source} />
      <input type="hidden" name="plan" value={plan?.kind ?? ''} />
      {credits && <><input type="hidden" name="rate" value={plan.creditValueVnd} /><input type="hidden" name="hold" value={hold ?? ''} /></>}
      <div className={styles.steps}>
        <Card title={title(1, 'Thời điểm và gửi bài')}>
          <div className={styles.pair}>
            {[false, true].map(scheduled => <label className={styles.choice} key={String(scheduled)}>
              <input className="visually-hidden" type="radio" name="mode" value={scheduled ? 'scheduled' : 'now'}
                checked={draft.scheduled === scheduled} onChange={() => patch({ scheduled, auto: scheduled && !!site?.webhook })} />
              <span>{scheduled ? <CalendarClock /> : <Bolt />}</span>
              <div>{scheduled ? 'Lên lịch' : 'Viết ngay'}<small>{scheduled ? 'Hẹn ngày giờ đăng bài' : 'Bắt đầu viết khi bạn bấm nút'}</small></div>
            </label>)}
          </div>
          {draft.scheduled && <div className={styles.schedule}>
            <input type="hidden" name="scheduled" value="1" />
            <Field label="Ngày giờ hẹn (giờ Việt Nam)" required error={fields.when ?? fieldError(/giờ hẹn|hẹn giờ|ngày viết/i)}>
              <TextInput type="datetime-local" name="when" value={draft.when} onChange={e => patch({ when: e.target.value })} />
            </Field>
            {auto && !scope.companyAdmin && !single && <Field label="Thời điểm viết">
              <Select name="timing" value={draft.timing} onChange={e => patch({ timing: e.target.value })}>
                <option value="publish">Viết trước 15 phút, đăng đúng giờ hẹn</option>
                <option value="start">Đến giờ mới viết, xong thì gửi</option>
              </Select></Field>}
          </div>}
          <div className={styles.auto}>
            <Switch checked={auto} name="auto" disabled={!site?.webhook} onChange={e => patch({ auto: e.target.checked })}
              description={!site?.webhook ? <>Website chưa có webhook. {site && <Link href={'/website/' + site.id + '#webhook'}>Cấu hình webhook</Link>}</>
                : !auto ? 'Bài giữ trong CRM. Bấm Gửi bài khi bạn muốn đăng.'
                : draft.scheduled && draft.timing === 'publish' && !scope.companyAdmin && !single ? `Bài sẽ được gửi về ${site.domain} lúc ${when ? stamp(at) : 'đã hẹn'}.`
                : `${draft.scheduled ? 'Đến giờ hẹn mới viết. ' : ''}Viết xong gửi ngay về ${site.domain}.`}>
              Tự gửi về website khi viết xong
            </Switch>
          </div>
        </Card>
        <Card title={title(2, single ? 'Nơi nhận' : 'Nơi nhận và nguồn thanh toán')}>
          <div className={styles.targets}>
            {scope.companyAdmin && <Field label="Khách hàng">
              <Select value={draft.customer} onChange={e => {
                const customer = e.target.value
                patch({ customer, site: scope.sites.find(s => s.customer_id === customer)?.id ?? '', model: '', source: 'service', images: false, auto: false })
                setApiKey(''); setModels([]); setSearch('')
              }}>
                {scope.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select></Field>}
            <Field label="Website" error={fields.site ?? fieldError(/website|webhook/i)}><Select name="site" value={draft.site} required onChange={e => patch({ site: e.target.value, auto: false })}>
              {!sites.length && <option value="">Chưa có website</option>}
              {sites.map(s => <option key={s.id} value={s.id}>{s.domain}</option>)}
            </Select></Field>
          </div>
          {!sites.length && <Link href="/website">Thêm website đầu tiên</Link>}
          {sources.length > 1 && <div className={styles.sources}>
            {sources.map(s => <Chip key={s} selected={source === s} onClick={() => { patch({ source: s, model: '', images: false }); setSearch('') }}>{modes[s]}</Chip>)}
          </div>}
          {!single && service && (changing ? <p role="status">Đang tính hạn mức…</p> : <Balance data={options} admin={scope.companyAdmin} at={at} />)}
          {source === 'once' && <div className={styles.credentials}>
            <Field label="Base URL (HTTPS)" required error={fields.baseUrl}><TextInput type="url" name="baseUrl" value={baseUrl} autoComplete="off"
              onChange={e => { setBaseUrl(e.target.value); setModels([]); clear('baseUrl') }} /></Field>
            <Field label="API key cho bài này" required error={fields.apiKey ?? fieldError(/key|api|kết nối/i)}><PasswordInput name="apiKey" value={apiKey} autoComplete="off"
              onChange={e => { setApiKey(e.target.value); setModels([]); clear('apiKey') }} /></Field>
            <Button loading={testing} disabled={!baseUrl || !apiKey} onClick={() => test(async () => {
              try {
                const result = await checkKey(baseUrl, apiKey)
                setModels(result.models ?? []); setError(result.error ?? '')
              } catch { setError('Không kết nối được nhà cung cấp.') }
            })}>Lấy danh sách model</Button>
            <p>Key không được lưu trong bản nháp. Chỉ dùng để viết bài này.</p>
          </div>}
        </Card>
        <Card title={title(3, 'Nội dung')}>
          <div className={styles.content}>
            {attach ? <Notice>
              <input type="hidden" name="analysis" value={analysis} />
              Đã liên kết với <Link href={'/tu-khoa?id=' + encodeURIComponent(analysis)}>kết quả phân tích</Link>. AI sẽ tham khảo thông tin và góc viết đã chọn.{' '}
              <Button size={32} variant="ghost" onClick={() => setLinked(false)}>Bỏ liên kết</Button>
            </Notice> : keyword && <Notice>Đã điền từ khóa đề xuất. Bạn có thể chỉnh sửa trước khi viết.</Notice>}
            <Field label="Từ khóa" required error={fields.keyword ?? fieldError(/từ khóa|ngôn ngữ/i)} className={styles.keyword} hint="Viết như câu người đọc gõ tìm trên Google"
              counter={draft.keyword.length + '/500'} action={
                <select aria-label="Ngôn ngữ bài viết" name="locale" value={draft.locale} onChange={e => patch({ locale: e.target.value })}>
                  {[...new Set(['vi', 'en', 'ja', 'ko', 'zh', 'de', 'fr', 'es', 'th', locale])].map(code =>
                    <option key={code} value={code}>{language(code)}</option>)}
                </select>}>
              <TextInput name="keyword" maxLength={500} value={draft.keyword} onChange={e => patch({ keyword: e.target.value })} />
            </Field>
            <div className={styles.modelRow}>
              <div>
                <Field label="Model AI" className={styles.model} error={fields.model ?? fieldError(/model|giá|gói/i)}>
                  <Select name="model" required value={selected ?? ''} data-custom={!!selected} onChange={e => patch({ model: e.target.value })}>
                    {!selected && <option value="">Chưa có model</option>}
                    {service ? options.models.filter(m => m.code === selected || (m.label + ' ' + m.provider).toLowerCase().includes(search.toLowerCase())).map(m => {
                      const amount = m.quote?.credit_holds.find(t => length <= t.through)?.amount
                      return <option key={m.code} value={m.code} disabled={credits && !m.quote}>
                        {m.label} · {m.provider}{credits && (amount ? ` · Giữ ${credit(amount, 'up')} Credit` : ' · Chưa có giá')}
                      </option>
                    }) : source === 'saved' ? keys.map(k => <option key={k.id} value={k.id}>{k.name} · {k.model}</option>)
                      : models.map(m => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </Field>
                <Sparkles />
                {selected && <div className={styles.modelName} aria-hidden="true">
                  <span>{name}{service && <small> · {model?.provider}</small>}{source === 'saved' && <small> · {key?.name}</small>}</span>
                  {!!textHold && credits && <b>Giữ {credit(textHold, 'up')} Credit</b>}
                </div>}
                {service && options.models.length > 6 && <TextInput type="search" aria-label="Tìm model" placeholder="Tìm model" value={search} onChange={e => setSearch(e.target.value)} />}
              </div>
              <div className={styles.length}>
                <Field label="Độ dài" error={fields.length ?? fieldError(/độ dài|từ mỗi bài/i)} hint={`600 – ${number(max)} từ${single || !service ? '' : ' theo gói'}`}>
                  <TextInput name="length" inputMode="numeric" required value={editingLength || !draft.length ? draft.length : number(length)}
                    onFocus={() => setEditingLength(true)} onBlur={() => setEditingLength(false)}
                    onChange={e => patch({ length: e.target.value.replace(/\D/g, '').slice(0, 4) })} icon={<Button variant="ghost" aria-label="Giảm độ dài" icon={<Minus />}
                      disabled={length <= 600} onClick={() => patch({ length: String(Math.max(600, length - 100)) })} />}
                    suffix={<>từ<Button variant="ghost" aria-label="Tăng độ dài" icon={<Plus16 />} disabled={length >= max}
                      onClick={() => patch({ length: String(Math.min(max, length + 100)) })} /></>} />
                </Field>
              </div>
            </div>
            {(['tone', 'style'] as const).map(k => <fieldset key={k}>
              <legend>{k === 'tone' ? 'Giọng văn' : 'Phong cách'}</legend>
              <input type="hidden" name={k} value={draft[k]} />
              {(k === 'tone' ? tones : formats).map(option =>
                <Chip selected={draft[k] === option} key={option} onClick={() => patch({ [k]: option })}>{option}</Chip>)}
            </fieldset>)}
            <div className={styles.pair}>
              <Switch className={styles.option} name="research" disabled={!options.research} checked={options.research && draft.research}
                description={options.research ? 'AI đọc nguồn mới nhất trước khi viết' : 'Đã tắt trong cài đặt vận hành.'}
                onChange={e => patch({ research: e.target.checked })}>Dùng dữ liệu tìm kiếm web</Switch>
              {(canImage || (service && !!imageModels.length)) && <Checkbox className={styles.option} checked={images} name="images" disabled={!canImage}
                description={canImage ? '1 ảnh đại diện và 2 ảnh trong bài, tỷ lệ 16:9' : 'Model ảnh chưa có giá cho gói Credit.'}
                onChange={e => patch({ images: e.target.checked })}>Tạo ảnh cho bài viết</Checkbox>}
            </div>
            {images && (service ? <Field label="Model tạo ảnh">
              <Select name="image" value={image?.code} onChange={e => patch({ image: e.target.value })}>
                {imageModels.map(m => <option key={m.code} value={m.code} disabled={!m.priced}>
                  {m.label} · {m.provider}{m.total && textHold ? ` · Giữ thêm ${credit(m.total - textHold, 'up')} Credit` : !m.priced && ' · Chưa có giá'}
                </option>)}
              </Select></Field> : <Notice>Model tạo ảnh · {options.ownImage}</Notice>)}
            <Field label={<>Hướng dẫn thêm <span>· tùy chọn</span></>} error={fieldError(/hướng dẫn|yêu cầu bổ sung/i)} counter={number(draft.instructions.length) + '/4.000'}>
              <Textarea name="instructions" maxLength={4000} value={draft.instructions} onChange={e => patch({ instructions: e.target.value })} />
            </Field>
          </div>
        </Card>
      </div>
      <Card title="Tóm tắt" className={styles.summary}>
        {summary.map(([label, content]) => <div className={styles.row} key={label}><span>{label}</span><b>{content || '—'}</b></div>)}
        {!single && <div className={styles.hold}>
          {changing ? 'Đang tính hạn mức…' : hold != null ? <>Sẽ giữ trước<strong>{credits ? credit(hold, 'up') : number(hold)} {credits ? 'Credit' : 'bài'}</strong>
            {credits && 'Chỉ trừ chi phí AI phát sinh, phần dư được hoàn lại.'}</> : service ? plan?.kind === 'unlimited' ? 'Không giới hạn' : 'Chưa có báo giá' : 'Key riêng · Không trừ hạn mức'}
        </div>}
        {(error || (!changing && problem)) && <Notice tone="error">{error || problem}
          {quoteError && <Button variant="secondary" size={32} onClick={() => setQuoted('')}>Thử lại</Button>}</Notice>}
        <Button type="submit" size={48} loading={pending} disabled={changing || !!problem || testing || !loaded}>{button}<ArrowRight /></Button>
        <p>Mất kết nối khi gửi? Giữ nguyên nội dung và bấm lại, hệ thống không tạo bài trùng.</p>
      </Card>
    </form>
  </>
}
