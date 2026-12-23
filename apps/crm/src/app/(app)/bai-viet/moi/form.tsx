'use client'

import Link from 'next/link'
import { useCallback, useEffect, useState, useTransition } from 'react'
import { ArrowRight, Check15, Minus, Plus16, Refresh } from '@/components/icons'
import { Button, Card, Checkbox, Chip, DatePicker, Field, Meter, Notice, PageHeader, PasswordInput, Select, Switch, Textarea, TextInput, Topbar } from '@/components/ui'
import { fitsInDay, gaps, maxBulk, maxPerDay, parseKeywords, spreadSchedule } from '@/components/articles/bulk'
import { credit, date, language, number, stamp, time } from '@/components/articles/format'
import { ProgressDialog } from '@/components/articles/progress-dialog'
import type { Scope, WriterOptions } from '@/server/articles'
import { checkKey, getQuote, submitArticle } from './actions'
import { WebSearchArt } from './web-search-art'
import styles from './form.module.css'
import { useAppRouter } from '@/components/shell/navigation'

type Props = { scope: Scope, initial: WriterOptions, siteId: string, request: string, user: string, keyword: string, locale: string, now: Date, analysis: string }
const tones = ['Thân thiện', 'Chuyên nghiệp', 'Tư vấn', 'Thuyết phục', 'Trang trọng', 'Hài hước']
const formats = ['Hướng dẫn', 'SEO', 'Chuyên gia', 'Kể chuyện', 'Danh sách', 'Tin tức']
const modes = { service: 'Hạn mức của gói', saved: 'Key đã lưu', once: 'Nhập key cho bài này' }
const imageModes = { service: 'API tạo ảnh của CRM', own: 'Key ảnh đã lưu' }
const offline = 'Chưa nhận được xác nhận. Giữ nguyên nội dung và bấm lại, hệ thống sẽ không tạo bài trùng.'

function Balance({ data, admin, at }: { data: WriterOptions, admin: boolean, at: Date }) {
  const balance = data.balance
  if (balance?.plan.kind === 'none') return <Notice tone="warning">{admin ? 'Khách chưa có gói. Đăng ký gói ở trang khách hàng để viết bài.' : 'Bạn chưa có gói. Liên hệ công ty để đăng ký.'}</Notice>
  if (!balance?.total) return <Notice>Không giới hạn số bài. Dùng model của hệ thống.</Notice>
  const { total, day, plan } = balance
  const starts = 'startsAt' in plan && plan.startsAt && plan.startsAt > at ? plan.startsAt : null
  const unit = balance.unit === 'credits' ? 'Credit' : 'bài'
  const fmt = (n: number, round?: 'down' | 'up') => unit === 'Credit' ? credit(n, round) : number(n)
  const extra = unit === 'Credit' ? balance.extra.remaining : 0
  return <div className={styles.balance}>
    <div><strong>{'name' in plan && plan.name} · {fmt(total.limit)} {unit}</strong><span>Tính cho ngày {date(at)}</span></div>
    <Meter used={total.used} held={total.reserved} total={total.limit} />
    <div className={styles.legend}>
      <span>Đã dùng {fmt(total.used, 'up')}</span><span>Đang giữ {fmt(total.reserved, 'up')}</span>
      <span>Còn {fmt(total.remaining, 'down')} trong gói{day && ' · ' + fmt(day.remaining, 'down') + ' hôm đó'}</span>
      <span>{starts ? `Bắt đầu ${date(starts)}` : `${'autoRenew' in plan && plan.autoRenew ? 'Tự gia hạn' : 'Hết hạn'} ${date(total.resetsAt)}`}</span>
    </div>
    {extra > 0 && <p>Còn <strong>{fmt(extra, 'down')} Credit</strong> mua thêm, tự dùng khi Credit của gói không đủ.</p>}
    {admin && <p>Bài viết giùm trừ vào hạn mức của khách. Không dùng key riêng của khách.</p>}
  </div>
}

function ImagePlacement({ inline = false }: { inline?: boolean }) {
  return <svg width="42" height="50" viewBox="0 0 42 50" aria-hidden="true" pointerEvents="none">
    <rect x=".5" y=".5" width="41" height="49" rx="5" fill="white" stroke="var(--line-strong)" />
    <svg x="5" y={inline ? 17 : 5} width="32" height={inline ? 29 : 18} overflow="hidden">
      <g className={inline ? styles.inlineScene : styles.coverScene}>
        <rect width="32" height="18" rx="2" fill="#e2f1ec" />
        <circle cx="23" cy="5" r="3" fill="#f5b353" />
        <path d="M0 14 10 6 17 12 23 9 32 15V16Q32 18 30 18H2Q0 18 0 16Z" fill="#8cbdab" />
        <path d="M0 11 10 14 21 10 32 14V16Q32 18 30 18H2Q0 18 0 16Z" fill="#377c69" />
        {inline && <path d="M1 23H31M1 27H19M1 31H31M1 35H28M1 39H31M1 43H31M1 47H15"
          stroke="#c9d7d2" strokeLinecap="round" strokeWidth="2" />}
      </g>
    </svg>
    <g strokeLinecap="round" strokeWidth="2">
      <path d={inline ? 'M6 6H27' : 'M6 29H27'} stroke="#64837a" />
      <path d={inline ? 'M6 12H36' : 'M6 35H36M6 39H36M6 43H24'} stroke="#c9d7d2" />
    </g>
  </svg>
}

/** Chưa nhập từ khóa hay hướng dẫn thì chỉ là tùy chọn mặc định, chưa phải bản nháp. */
const hasContent = (draft: { keyword?: string, keywords?: string, instructions?: string }) => Boolean(draft.keyword?.trim() || draft.keywords?.trim() || draft.instructions?.trim())

function forget(storage: string) {
  try { sessionStorage.removeItem(storage) } catch { /* Trình duyệt không cho lưu nháp. */ }
}

export function CreateForm({ scope, initial, siteId, request, user, keyword, locale, now, analysis }: Props) {
  const router = useAppRouter()
  const single = !initial.balance
  const initialLimit = initial.balance?.plan.kind === 'own' ? null : initial.balance?.plan.maxLength
  const defaultState = {
    site: siteId, customer: initial.customer, request, keyword, locale, scheduled: false, when: '', auto: false,
    timing: 'publish', model: initial.model, length: String(Math.min(1200, initialLimit ?? 2500)), tone: 'Thân thiện', style: 'SEO',
    research: initial.research, cover: false, inline: false, inlineCount: '2', image: '', imageSource: '', instructions: '', source: 'service', extra: true,
    bulk: false, keywords: '', perDay: '2', gap: '120',
  }
  const [draft, setDraft] = useState(defaultState)
  const [linked, setLinked] = useState(Boolean(analysis))
  const attach = linked && draft.site === siteId && draft.keyword.trim() === keyword && draft.locale === locale
  const [loaded, setLoaded] = useState(false)
  const [draftStatus, setDraftStatus] = useState('')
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
  const [editingLength, setEditingLength] = useState(false)
  const [writing, setWriting] = useState('')
  const [created, setCreated] = useState<{ count: number, scheduled: boolean } | null>(null)
  // Khóa cũ "crm:article:" còn giữ nháp của những bài đã viết xong (bản trước không xóa nháp khi tạo bài), nên không đọc lại.
  const storage = 'crm:draft:' + user + ':' + siteId
  const legacyStorage = 'crm:article:' + user + ':' + siteId
  const sites = scope.sites.filter(s => s.customer_id === draft.customer)
  const site = sites.find(s => s.id === draft.site)
  const when = draft.scheduled ? draft.when : ''
  const at = when ? new Date(when + ':00+07:00') : now
  const auto = !!site?.webhook && draft.auto
  // Hẹn giờ đăng: bài được viết trước, đến đúng giờ hẹn mới gửi về website.
  const publishing = draft.scheduled && auto && draft.timing === 'publish' && !scope.companyAdmin && !single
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
  // Nhiều bài: mỗi dòng một từ khóa, dùng chung mọi lựa chọn còn lại. Bài đang gắn với kết quả phân tích từ khóa thì chỉ viết một bài.
  const bulk = draft.bulk && !attach
  const list = parseKeywords(draft.keywords)
  const count = bulk ? Math.max(1, list.keywords.length) : 1
  const perDay = Math.min(maxPerDay, Math.max(1, Math.floor(Number(draft.perDay)) || 1))
  const gap = gaps.includes(Number(draft.gap)) ? Number(draft.gap) : 120
  const times = bulk && when ? spreadSchedule(at, list.keywords.length, perDay, gap) : []
  const tier = Math.min(2500, Math.max(600, Math.ceil(length / 100) * 100))
  const model = options.models.find(m => m.code === draft.model) ?? options.models.find(m => m.code === options.model)
  const key = keys.find(k => k.id === draft.model) ?? keys.find(k => k.isDefault) ?? keys[0]
  const selected = service ? model?.code : source === 'saved' ? key?.id : models.includes(draft.model) ? draft.model : models[0]
  const name = service ? model?.label : source === 'saved' ? key?.model : selected
  const image = imageModels.find(m => m.code === draft.image && m.priced) ?? imageModels.find(m => m.priced)
  // Nguồn ảnh độc lập với nguồn viết: API tạo ảnh của CRM (theo quyền ảnh của khách) hoặc key ảnh khách đã lưu.
  const imageSources = [...(imageModels.length ? ['service'] as const : []), ...(options.ownImage ? ['own'] as const : [])]
  const imageSource = imageSources.find(s => s === draft.imageSource) ?? (source !== 'service' && options.ownImage ? 'own' : imageSources[0])
  const serviceImage = imageSource === 'service'
  const canImage = serviceImage ? !!image : imageSource === 'own'
  const maxInline = options.maxInlineImages
  const inlineCount = Math.min(maxInline, Math.max(1, Number(draft.inlineCount) || 1))
  const imageTotal = (draft.cover ? 1 : 0) + (draft.inline ? inlineCount : 0)
  const images = canImage && imageTotal > 0
  const textHold = model?.quote?.credit_holds.find(t => length <= t.through)?.amount
  const holdFor = (m: typeof image) => service ? m?.holds?.[Math.max(1, imageTotal) - 1] : m?.imageHolds?.[Math.max(1, imageTotal) - 1]
  // Gói Credit: ảnh của CRM trừ Credit theo giá ảnh, kể cả khi bài viết bằng key riêng.
  const imageCredits = plan?.kind === 'credits' && images && serviceImage
  const hold = credits ? images && serviceImage ? holdFor(image) : textHold : imageCredits ? holdFor(image)
    : service && plan?.kind === 'articles' ? 1 : null
  const holdCredits = credits || imageCredits
  const holdAll = hold == null ? hold : Math.round(hold * count * 100) / 100
  const imageQuota = images && serviceImage ? options.imageQuota : null
  const quoteModel = service ? model?.code ?? '' : ''
  const quoteKey = JSON.stringify([draft.customer, when, tier, quoteModel])
  const [quoted, setQuoted] = useState(JSON.stringify([initial.customer, '', 1200, initial.model]))
  const changing = !single && quoteKey !== quoted
  // Phần Credit của gói không đủ (cả gói hoặc trong ngày) lấy từ Credit mua thêm, nếu người viết không tắt.
  const bought = holdCredits ? balance?.extra.remaining ?? 0 : 0
  // Nhiều bài rải lịch: giới hạn mỗi ngày tính theo từng ngày viết, máy chủ kiểm tra lúc tạo.
  const dayLeft = bulk && when ? Infinity : balance?.day?.remaining ?? Infinity
  const missing = holdAll && balance?.total ? Math.max(0, Math.round((holdAll - Math.min(balance.total.remaining, dayLeft)) * 100) / 100) : 0
  // Chỉ thiếu do giới hạn mỗi ngày thì hẹn sang ngày khác viết được.
  const otherDay = !!holdAll && !!balance?.total && holdAll <= balance.total.remaining
  const extraHold = missing <= bought ? missing : 0
  // Đã tắt thì vẫn hiện, để người viết biết lựa chọn đó còn áp dụng khi đổi sang model nhẹ hơn.
  const chooseExtra = extraHold > 0 || (bought > 0 && !draft.extra)
  const planOnly = chooseExtra && !draft.extra
  const insufficient = missing > (planOnly ? 0 : bought)
  const noImages = imageQuota && imageTotal * count > imageQuota.remaining
  const problem = quoteError || (!site ? 'Chọn website để nhận bài.' : service && balance && !balance.active ? plan?.kind === 'none' ? 'Chưa có gói để viết bài.' : 'Ngày viết nằm ngoài thời hạn gói.'
    : !selected ? service ? 'Chưa có model viết bài phù hợp.' : 'Kết nối API key và chọn model viết bài.'
    : holdCredits && !hold ? 'Model chưa có giá Credit. Hãy chọn model khác.'
    : insufficient && planOnly && extraHold ? `Credit của gói không đủ cho ${count > 1 ? number(count) + ' bài' : 'bài này'}. Bật Dùng Credit mua thêm, chọn model khác${otherDay ? ', giảm độ dài hoặc hẹn sang ngày khác' : ' hoặc giảm độ dài'}.`
    : insufficient && holdCredits ? `Không đủ Credit${count > 1 ? ' cho ' + number(count) + ' bài' : ''}. Chọn model khác, giảm độ dài${count > 1 ? ', bớt từ khóa' : ''} hoặc ${scope.companyAdmin ? 'thêm Credit cho khách.' : 'liên hệ công ty để mua thêm Credit.'}`
    : insufficient ? otherDay ? 'Đã hết lượt viết của ngày này. Hẹn sang ngày khác hoặc đổi nguồn thanh toán.'
      : count > 1 ? `Gói không còn đủ lượt viết cho ${number(count)} bài. Bớt từ khóa, đổi nguồn thanh toán hoặc đăng ký gói mới.` : 'Đã hết lượt viết của gói. Đổi nguồn thanh toán hoặc đăng ký gói mới.'
    : noImages ? imageQuota.remaining > 0 ? `${imageQuota.monthly ? 'Tháng này' : 'Gói'} chỉ còn ${number(imageQuota.remaining)} ảnh. Bớt số ảnh hoặc bỏ chọn tạo ảnh.` : `Đã hết lượt tạo ảnh ${imageQuota.monthly ? 'tháng này' : 'của gói'}.` : '')

  function clear(...names: string[]) {
    setFields(current => Object.fromEntries(Object.entries(current).filter(([name]) => !names.includes(name))))
  }

  function patch(next: Partial<typeof draft>) {
    setDraft(current => ({ ...current, ...next }))
    setTouched(true)
    setError('')
    setCreated(null)
    clear(...Object.keys(next), ...('scheduled' in next ? ['when'] : []), ...('source' in next ? ['baseUrl', 'apiKey'] : []))
  }

  function fieldError(pattern: RegExp) {
    return pattern.test(error) ? error : undefined
  }

  // Chỉ khôi phục một lần khi mở trang. Sau mỗi lần tạo hoặc viết lại bài, máy chủ trả scope mới làm effect chạy lại;
  // lúc đó không được lấy nháp cũ đè lên form.
  useEffect(() => {
    if (loaded) return
    forget(legacyStorage)
    try {
      const content = sessionStorage.getItem(storage)
      if (content && !keyword) {
        const previous = JSON.parse(content)
        // Nháp cũ chỉ có một ô "Tạo ảnh" (1 ảnh đại diện và 2 ảnh trong bài).
        if (hasContent(previous) && scope.sites.some(s => s.id === previous.site && s.customer_id === previous.customer)) {
          setDraft({ ...defaultState, ...previous,
            ...(typeof previous.images === 'boolean' && { cover: previous.images, inline: previous.images }) })
          setDraftStatus('Đã khôi phục bản nháp')
        }
      }
    } catch { setDraftStatus('') }
    setLoaded(true)
  }, [loaded, storage, legacyStorage, keyword, scope.sites])

  // Chỉ lưu và báo "tự lưu" sau khi người dùng đã thay đổi gì đó và đã nhập nội dung.
  useEffect(() => {
    if (!loaded || !touched) return
    if (!hasContent(draft)) { forget(storage); setDraftStatus(''); return }
    try {
      sessionStorage.setItem(storage, JSON.stringify(draft))
      setDraftStatus('Đã lưu bản nháp lúc ' + time(new Date()))
    } catch { setDraftStatus('') }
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
    if (bulk) {
      if (!list.keywords.length) found.keywords = 'Nhập ít nhất một từ khóa, mỗi dòng một từ khóa.'
      else if (list.keywords.length > maxBulk) found.keywords = `Mỗi lần tối đa ${maxBulk} từ khóa, danh sách đang có ${number(list.keywords.length)}.`
      else if (list.tooLong) found.keywords = `Từ khóa "${list.tooLong.slice(0, 40)}…" dài quá 500 ký tự.`
      if (draft.scheduled && !fitsInDay(perDay, gap)) found.perDay = 'Các bài trong một ngày phải nằm trong 24 giờ. Giảm số bài mỗi ngày hoặc khoảng cách.'
    } else if (!draft.keyword.trim()) found.keyword = 'Nhập từ khóa.'
    if (!selected) found.model = 'Chọn model viết bài.'
    if (!(length >= 600 && length <= max)) found.length = `Độ dài phải từ 600 đến ${number(max)} từ.`
    setFields(found)
    const first = ['when', 'perDay', 'site', 'baseUrl', 'apiKey', 'keyword', 'keywords', 'model', 'length'].find(name => found[name])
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
        let result = await submitArticle(form)
        // Nháp cũ còn giữ mã của bài đã tạo trước đó: lấy mã mới rồi gửi lại một lần.
        if (result.reused) {
          const fresh = crypto.randomUUID()
          form.set('request', fresh)
          setDraft(current => ({ ...current, request: fresh }))
          result = await submitArticle(form)
        }
        if (result.count) {
          // Cả danh sách đã vào hàng chờ: xóa danh sách, giữ các lựa chọn để tạo lô tiếp theo.
          forget(storage)
          setTouched(false)
          setDraftStatus('')
          setDraft(current => ({ ...current, keywords: '', request: crypto.randomUUID() }))
          setCreated({ count: result.count, scheduled: draft.scheduled })
          // Hạn mức vừa bị giữ cho cả lô: tính lại để số còn lại trên form đúng.
          setQuoted('')
          return
        }
        if (!result.id) { setError(result.error ?? offline); return }
        // Bài đã tạo thì không còn là nháp. Form vẫn giữ nội dung và nhận mã mới, để sửa và gửi lại nếu bài lỗi hoặc bị dừng.
        forget(storage)
        setTouched(false)
        setDraftStatus('')
        setDraft(current => ({ ...current, request: crypto.randomUUID() }))
        // Viết ngay: theo dõi tiến độ trong modal.
        if (!draft.scheduled) setWriting(result.id)
        else router.replace('/bai-viet/' + result.id)
      } catch { setError(offline) }
    })
  }
  // Bài bị dừng hoặc lỗi và người dùng muốn sửa: nội dung lại thành nháp. Mã yêu cầu mới để lần gửi sau tạo bài khác.
  const edit = useCallback(() => {
    setWriting('')
    setTouched(true)
    setDraft(current => ({ ...current, request: crypto.randomUUID() }))
  }, [])
  function another() {
    forget(storage)
    setWriting('')
    setDraftStatus('')
    setTouched(false)
    setDraft({ ...defaultState, site: draft.site, customer: draft.customer, keyword: '', request: crypto.randomUUID() })
  }
  // Chưa nhập từ khóa nào thì chưa có số bài: nút và mức giữ nói theo từng bài.
  const empty = bulk && !list.keywords.length
  const button = bulk ? `${draft.scheduled ? 'Lên lịch' : 'Viết'} ${empty ? 'các' : number(count)} bài` : draft.scheduled ? 'Lên lịch' : 'Viết ngay'
  const title = (n: number, label: string) => <><span>0{n}</span>{label}</>
  const summary = [
    ['Website', site?.domain], ...(bulk ? [['Số bài', empty ? 'Chưa có từ khóa' : number(list.keywords.length) + ' bài']] : []),
    ['Thời điểm', !when ? draft.scheduled ? 'Lên lịch' : 'Viết ngay' : times.length > 1 ? `${stamp(at)} đến ${stamp(times.at(-1)!)}` : stamp(at)], ['Gửi bài', auto ? 'Tự gửi về website' : 'Giữ trong CRM'],
    ['Model viết bài', service && model?.provider ? name + ' · ' + model.provider : name],
    ...(images ? [['Model tạo ảnh', serviceImage ? image?.label + ' · ' + image?.provider : options.ownImage]] : []),
    ['Độ dài · ảnh', `${number(length)} từ · ${images ? [draft.cover && '1 ảnh đại diện', draft.inline && `${inlineCount} ảnh trong bài`].filter(Boolean).join(' + ') : 'không ảnh'}`],
  ]
  return <>
    <div className={styles.top}><Topbar items={[{ label: 'Bài viết', href: '/bai-viet' }, { label: 'Viết bài mới' }]}
      actions={draftStatus && <span role="status"><Check15 />{draftStatus}</span>} /></div>
    <PageHeader title="Viết bài mới" scene="writing" description="Chọn lịch viết, website nhận bài và yêu cầu nội dung" />
    <form className={styles.form} noValidate onSubmit={e => { e.preventDefault(); submit(e.currentTarget) }}>
      <input type="hidden" name="request" value={draft.request} />
      <input type="hidden" name="customer" value={draft.customer} />
      <input type="hidden" name="source" value={source} />
      {bulk && <input type="hidden" name="bulk" value="1" />}
      {images && <input type="hidden" name="imageSource" value={imageSource} />}
      <input type="hidden" name="plan" value={plan?.kind ?? ''} />
      {holdCredits && plan?.kind === 'credits' && <><input type="hidden" name="rate" value={plan.creditValueVnd} /><input type="hidden" name="hold" value={hold ?? ''} /></>}
      {imageQuota && <input type="hidden" name="heldImages" value={imageTotal} />}
      {images && !serviceImage && <input type="hidden" name="ownImageModel" value={options.ownImage} />}
      <div className={styles.steps}>
        <Card title={title(1, 'Lịch viết và giao bài')}>
          <div className={styles.pair}>
            {[false, true].map(scheduled => <label className={styles.choice} key={String(scheduled)}>
              <input type="radio" name="mode" value={scheduled ? 'scheduled' : 'now'}
                checked={draft.scheduled === scheduled} onChange={() => patch({ scheduled, auto: scheduled && !!site?.webhook })} />
              <span>{scheduled ? 'Lên lịch' : 'Viết ngay'}<small>{scheduled ? 'Chọn ngày và giờ viết' : 'Bắt đầu sau khi xác nhận'}</small></span>
            </label>)}
          </div>
          {draft.scheduled && <div className={styles.schedule}>
            <input type="hidden" name="scheduled" value="1" />
            <Field label={bulk ? `Bài đầu tiên ${publishing ? 'đăng' : 'viết'} lúc (giờ Việt Nam)` : 'Ngày giờ hẹn (giờ Việt Nam)'} required error={fields.when ?? fieldError(/giờ hẹn|hẹn giờ|ngày viết/i)}>
              <DatePicker time name="when" value={draft.when} min={new Date()} onChange={when => patch({ when })} />
            </Field>
            {bulk && <>
              <Field label="Mỗi ngày" error={fields.perDay}>
                <Select name="perDay" value={String(perDay)} onChange={e => patch({ perDay: e.target.value })}>
                  {Array.from({ length: maxPerDay }, (_, index) => index + 1).map(n => <option key={n} value={n}>{n} bài</option>)}
                </Select></Field>
              {perDay > 1 && <Field label="Các bài cách nhau">
                <Select name="gap" value={String(gap)} onChange={e => patch({ gap: e.target.value })}>
                  {gaps.map(minutes => <option key={minutes} value={minutes}>{minutes < 60 ? minutes + ' phút' : minutes / 60 + ' giờ'}</option>)}
                </Select></Field>}
              {perDay === 1 && <input type="hidden" name="gap" value={gap} />}
            </>}
            {auto && !scope.companyAdmin && !single && <Field label="Thời điểm viết">
              <Select name="timing" value={draft.timing} onChange={e => patch({ timing: e.target.value })}>
                <option value="publish">Viết trước 15 phút, đăng đúng giờ hẹn</option>
                <option value="start">Đến giờ mới viết, xong thì gửi</option>
              </Select></Field>}
          </div>}
          {bulk && (times.length > 0 ? <ol className={styles.plan} aria-label={publishing ? 'Lịch đăng dự kiến' : 'Lịch viết dự kiến'}>
            {times.slice(0, 4).map((time, index) => <li key={index}><span>{stamp(time)}</span>{list.keywords[index]}</li>)}
            {times.length > 5 && <li><span>…</span>{number(times.length - 5)} bài nữa</li>}
            {times.length > 4 && <li><span>{stamp(times.at(-1)!)}</span>{list.keywords.at(-1)}</li>}
          </ol> : !draft.scheduled && <p className={styles.note}>Các bài vào hàng chờ ngay và được viết lần lượt.</p>)}
          <div className={styles.auto}>
            <Switch checked={auto} name="auto" disabled={!site?.webhook} onChange={e => patch({ auto: e.target.checked })}
              description={!site?.webhook ? <>Website chưa có webhook. {site && <Link href={'/website/' + site.id + '#webhook'}>Cấu hình webhook</Link>}</>
                : !auto ? 'Bài giữ trong CRM. Bấm Gửi bài khi bạn muốn đăng.'
                : publishing ? bulk ? `Mỗi bài được gửi về ${site.domain} đúng giờ trong lịch.` : `Bài sẽ được gửi về ${site.domain} lúc ${when ? stamp(at) : 'đã hẹn'}.`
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
                if (customer === draft.customer) return
                patch({ customer, site: scope.sites.find(s => s.customer_id === customer)?.id ?? '', model: '', source: 'service', cover: false, inline: false, auto: false })
                setApiKey(''); setModels([])
              }}>
                {scope.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </Select></Field>}
            <Field label="Website" error={fields.site ?? fieldError(/website|webhook/i)}><Select name="site" value={draft.site} required onChange={e => {
              if (e.target.value !== draft.site) patch({ site: e.target.value, auto: false })
            }}>
              {!sites.length && <option value="">Chưa có website</option>}
              {sites.map(s => <option key={s.id} value={s.id}>{s.domain}</option>)}
            </Select></Field>
          </div>
          {!sites.length && <Link href="/website">Thêm website đầu tiên</Link>}
          {sources.length > 1 && <div className={styles.sources}>
            {sources.map(s => <Chip key={s} selected={source === s} onClick={() => {
              if (source !== s) patch({ source: s, model: '', cover: false, inline: false })
            }}>{modes[s]}</Chip>)}
          </div>}
          {!single && service && (changing ? <p role="status">Đang tính hạn mức…</p> : <Balance data={options} admin={scope.companyAdmin} at={at} />)}
          {source === 'once' && <div className={styles.credentials}>
            <Field label="Base URL (HTTPS)" required error={fields.baseUrl}><TextInput type="url" name="baseUrl" value={baseUrl} autoComplete="off"
              onChange={e => { setBaseUrl(e.target.value); setModels([]); clear('baseUrl') }} /></Field>
            <Field label="API key cho bài này" required error={fields.apiKey ?? fieldError(/key|api|kết nối/i)}><PasswordInput name="apiKey" value={apiKey} autoComplete="off"
              onChange={e => { setApiKey(e.target.value); setModels([]); clear('apiKey') }} /></Field>
            <Button icon={<Refresh />} loading={testing} disabled={!baseUrl || !apiKey} onClick={() => test(async () => {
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
            {!attach && <div className={styles.sources} role="radiogroup" aria-label="Số bài">
              {[false, true].map(many => <Chip key={String(many)} selected={draft.bulk === many} onClick={() => { if (draft.bulk !== many) patch({ bulk: many }) }}>
                {many ? 'Nhiều bài' : 'Một bài'}</Chip>)}
            </div>}
            <Field label={bulk ? 'Danh sách từ khóa' : 'Từ khóa'} required error={(bulk ? fields.keywords : fields.keyword) ?? fieldError(/từ khóa|ngôn ngữ|^Bài \d+ /i)} className={styles.keyword}
              hint={bulk ? `Mỗi dòng một từ khóa, mỗi từ khóa thành một bài.${list.duplicates ? ` Đã bỏ ${number(list.duplicates)} dòng trùng.` : ''}`
                : 'Viết như câu người đọc gõ tìm trên Google'}
              counter={bulk ? `${number(list.keywords.length)}/${maxBulk} bài` : draft.keyword.length + '/500'} action={
                <Select compact aria-label="Ngôn ngữ bài viết" name="locale" value={draft.locale} onChange={e => patch({ locale: e.target.value })}>
                  {[...new Set(['vi', 'en', 'ja', 'ko', 'zh', 'de', 'fr', 'es', 'th', locale])].map(code =>
                    <option key={code} value={code}>{language(code)}</option>)}
                </Select>}>
              {bulk ? <Textarea name="keywords" rows={8} value={draft.keywords} onChange={e => patch({ keywords: e.target.value })}
                placeholder={'cách chọn đàn guitar cho người mới\ncách thay dây đàn guitar\nbảo quản đàn guitar mùa nồm'} />
                : <TextInput name="keyword" maxLength={500} value={draft.keyword} onChange={e => patch({ keyword: e.target.value })} />}
            </Field>
            <div className={styles.modelRow}>
              <div>
                <Field label="Model AI" className={styles.model} error={fields.model ?? fieldError(/model|giá|gói/i)}>
                  <Select name="model" required value={selected ?? ''} placeholder="Chưa có model" onChange={e => patch({ model: e.target.value })}
                    renderValue={() => <span className={styles.modelName}>
                      <span>{name}{service && <small> · {model?.provider}</small>}{source === 'saved' && <small> · {key?.name}</small>}</span>
                      {!!textHold && credits && <b>Giữ {credit(textHold, 'up')} Credit</b>}
                    </span>}>
                    {!selected && <option value="">Chưa có model</option>}
                    {service ? options.models.map(m => {
                      const amount = m.quote?.credit_holds.find(t => length <= t.through)?.amount
                      return <option key={m.code} value={m.code} disabled={credits && !m.quote}>
                        {m.label} · {m.provider}{credits && (amount ? ` · Giữ ${credit(amount, 'up')} Credit` : ' · Chưa có giá')}
                      </option>
                    }) : source === 'saved' ? keys.map(k => <option key={k.id} value={k.id}>{k.name} · {k.model}</option>)
                      : models.map(m => <option key={m} value={m}>{m}</option>)}
                  </Select>
                </Field>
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
            <Switch className={styles.research} name="research" disabled={!options.research} checked={options.research && draft.research}
              description={options.research ? 'AI tham khảo kết quả tìm kiếm trước khi viết.' : 'Tìm kiếm web chưa khả dụng cho tài khoản này.'}
              onChange={e => patch({ research: e.target.checked })}>
              <span>Dùng dữ liệu tìm kiếm web</span>
              <WebSearchArt />
            </Switch>
            {imageSources.length > 1 && <fieldset className={styles.images}>
              <legend>Nguồn ảnh</legend>
              <div className={styles.sources}>{imageSources.map(s => <Chip key={s} selected={imageSource === s} onClick={() => patch({ imageSource: s })}>{imageModes[s]}</Chip>)}</div>
            </fieldset>}
            {imageSources.length > 0 && <fieldset className={styles.images} disabled={!canImage}>
              <legend>Tạo ảnh cho bài viết <span>· tỷ lệ 16:9{!canImage && ' · model ảnh chưa có giá Credit'}
                {serviceImage && options.imageQuota && ` · còn ${number(options.imageQuota.remaining)}/${number(options.imageQuota.limit)} ảnh ${options.imageQuota.monthly ? 'tháng này' : 'của gói'}`}</span></legend>
              <div className={styles.imageOptions}>
                <div className={styles.imageOption}>
                  <Checkbox name="imageCover" checked={canImage && draft.cover} description="1 ảnh ở đầu bài viết"
                    onChange={e => patch({ cover: e.target.checked })}>Ảnh đại diện</Checkbox>
                  <ImagePlacement />
                </div>
                <div className={styles.imageOption}>
                  <Checkbox name="imageInline" checked={canImage && draft.inline}
                    description={canImage && draft.inline ? `${inlineCount} ảnh giữa các đoạn` : 'Chèn giữa các đoạn'}
                    onChange={e => patch({ inline: e.target.checked })}>Ảnh trong nội dung</Checkbox>
                  {canImage && draft.inline && <div className={styles.count} role="radiogroup" aria-label="Số ảnh trong nội dung">
                    {Array.from({ length: maxInline }, (_, index) => index + 1).map(count =>
                      <label key={count}>
                        <input type="radio" className="visually-hidden" name="inlineImages" value={count}
                          checked={inlineCount === count} onChange={e => patch({ inlineCount: e.target.value })} />
                        <span>{count}</span>
                      </label>)}
                  </div>}
                  <ImagePlacement inline />
                </div>
              </div>
            </fieldset>}
            {images && (serviceImage ? <Field label="Model tạo ảnh">
              <Select name="image" value={image?.code} onChange={e => patch({ image: e.target.value })}>
                {imageModels.map(m => <option key={m.code} value={m.code} disabled={!m.priced}>
                  {m.label} · {m.provider}{holdFor(m) && (credits ? textHold : true) ? ` · Giữ thêm ${credit(holdFor(m)! - (credits ? textHold ?? 0 : 0), 'up')} Credit` : !m.priced && ' · Chưa có giá'}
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
          {changing ? 'Đang tính hạn mức…' : hold != null && holdAll != null ? <>{empty ? 'Mỗi bài giữ trước' : 'Sẽ giữ trước'}<strong>{holdCredits ? credit(holdAll, 'up') : number(holdAll)} {holdCredits ? 'Credit' : 'bài'}{imageQuota ? ` + ${number(imageTotal * count)} ảnh` : ''}</strong>
            {bulk && count > 1 && holdCredits && `${number(count)} bài, mỗi bài ${credit(hold, 'up')} Credit. `}
            {extraHold > 0 && !planOnly && `Lấy ${credit(extraHold, 'up')} Credit từ phần mua thêm. `}
            {holdCredits && (credits ? 'Chỉ trừ theo số token và ảnh đã dùng, phần dư được hoàn lại.' : 'Bài viết bằng key riêng, Credit chỉ dùng cho ảnh.')}</>
            : imageQuota ? <>Sẽ giữ trước<strong>{number(imageTotal * count)} ảnh</strong>Chỉ trừ ảnh tạo được.</>
            : service ? plan?.kind === 'unlimited' ? 'Không giới hạn' : 'Chưa có báo giá' : 'Key riêng · Không trừ hạn mức'}
        </div>}
        {planOnly && <input type="hidden" name="extra" value="off" />}
        {!changing && chooseExtra && <Switch className={styles.extra} checked={draft.extra} onChange={e => patch({ extra: e.target.checked })}
          description={extraHold ? `Gói thiếu ${credit(extraHold, 'up')} Credit, còn ${credit(bought, 'down')} mua thêm.` : 'Gói đang đủ cho bài này.'}>
          Dùng Credit mua thêm
        </Switch>}
        {(error || (!changing && problem)) && <Notice tone="error">{error || problem}
          {quoteError && <Button variant="secondary" size={32} onClick={() => setQuoted('')}>Thử lại</Button>}</Notice>}
        {created && <Notice>Đã {created.scheduled ? 'lên lịch' : 'đưa vào hàng chờ'} {number(created.count)} bài.{' '}
          <Link href={created.scheduled ? '/lich' : '/bai-viet'}>{created.scheduled ? 'Xem lịch' : 'Xem danh sách bài'}</Link></Notice>}
        <Button type="submit" size={48} loading={pending} disabled={changing || !!problem || testing || !loaded}>{button}<ArrowRight /></Button>
        <p>Mất kết nối khi gửi? Giữ nguyên nội dung và bấm lại, hệ thống không tạo bài trùng.</p>
      </Card>
    </form>
    {writing && <ProgressDialog key={writing} id={writing} onBackground={() => router.push('/bai-viet')} onClose={() => setWriting('')} onEdit={edit}
      onNew={another} onRewrite={setWriting} />}
  </>
}
