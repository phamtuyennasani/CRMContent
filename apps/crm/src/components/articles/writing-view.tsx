'use client'

import { useEffect, useRef, useState, useTransition, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { writingVisual } from '../../../../widget/src/writing-visual.ts'
import { getWritingLive } from '@/app/(app)/bai-viet/moi/actions'
import { manageArticles } from '@/app/(app)/bai-viet/actions'
import {
  ArrowRight, Check10, Check14, Check20, Clock13, Clock15, Coin15, Hourglass15, Info18, Lock14, Pause22, Refresh16, Ring14, Search15, Stop16, Warning16,
} from '@/components/icons'
import { Badge, Button, Notice, StatusBadge, type Status } from '@/components/ui'
import type { ProgressStep } from '@/server/progress'
import type { LiveFinding, WritingLive } from '@/server/writing'
import { ArticleAction } from './actions'
import { credit, number } from './format'
import dialog from './progress-dialog.module.css'
import styles from './writing-view.module.css'

const names: Record<ProgressStep, string> = {
  research: 'Nghiên cứu', outline: 'Lập dàn ý', draft: 'Viết nội dung', seo_check: 'Kiểm tra SEO', seo_repair: 'Chỉnh sửa SEO', images: 'Tạo ảnh',
}
const headlines: Record<ProgressStep, string> = {
  research: 'Đang nghiên cứu', outline: 'Đang lập dàn ý', draft: 'Đang viết nội dung',
  seo_check: 'Đang kiểm tra SEO', seo_repair: 'Đang chỉnh sửa SEO', images: 'Đang tạo ảnh',
}
const active = (status: string) => status === 'scheduled' || status === 'queued' || status === 'writing'

const vnTime = (at: number, seconds = false) => new Date(at + 25_200_000).toISOString().slice(11, seconds ? 19 : 16)
const clock = (seconds: number) => String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
const duration = (seconds: number) => (seconds >= 60 ? number(Math.floor(seconds / 60)) + ' phút ' : '') + (seconds % 60) + ' giây'

function describe(data: WritingLive, step: ProgressStep) {
  const sources = data.research?.status === 'found' ? data.research.sources.length : 0
  switch (step) {
    case 'research': return 'AI tìm trên web và đọc các trang mới nhất về từ khóa này để lấy dữ kiện cho bài.'
    case 'outline': return (sources ? `Từ ${number(sources)} nguồn đã đọc, AI` : 'AI') + ' đang đặt tiêu đề và sắp ý thành các mục H2, H3.'
    case 'draft': return `AI viết bài theo dàn ý${data.plan ? ` ${number(data.plan.sections.length)} mục` : ''}, giọng ${data.request.voice.toLowerCase()}, khoảng ${number(data.words)} từ.`
    case 'seo_check': return data.seo ? `Đã chấm ${data.seo.applicable} tiêu chí: ${data.seo.passed} đạt, ${data.seo.findings.filter(f => f.state === 'fix').length} cần sửa.` : 'Chấm tiêu đề, mô tả, mật độ từ khóa và liên kết nội bộ.'
    case 'seo_repair': return `AI sửa ${data.seo ? number(data.seo.findings.filter(f => f.state === 'fix').length) + ' ' : 'các '}tiêu chí chưa đạt, giữ nguyên giọng văn và dàn ý.`
    case 'images': return `Đã xong ${data.images.done}/${data.images.total} ảnh. Ảnh xong tự chèn vào đúng chỗ trong bài.`
  }
}

function quotaText(data: WritingLive) {
  const { quota } = data
  if (data.ownKey) return 'Dùng API key riêng, không trừ hạn mức'
  if (!quota) return 'Gói không giới hạn'
  const credits = quota.unit === 'credits'
  const held = credits ? credit(quota.held, 'up') + ' Credit' : number(quota.held) + ' bài'
  if (quota.status === 'reserved') return credits ? `Đang giữ ${held}, chỉ trừ chi phí thật` : `Đang giữ ${held} trong hạn mức`
  if (quota.status === 'released') return `Hoàn ${held}`
  if (!credits) return `Đã trừ ${number(quota.used ?? 0)} bài`
  const back = Math.max(0, quota.held - (quota.used ?? 0))
  return `Trừ ${credit(quota.used ?? 0, 'up')} Credit` + (back ? `, hoàn ${credit(back, 'down')}` : '')
}

type Props = {
  initial: WritingLive
  /** Nhãn trạng thái giao bài và nguồn yêu cầu đã tính ở server. */
  send: [Status, string]
  source: string
  languages: ReactNode
  canDelete: boolean
  canRewrite: boolean
}

export function WritingView({ initial, send, source, languages, canDelete, canRewrite }: Props) {
  const router = useRouter()
  const [data, setData] = useState(initial)
  const [offset, setOffset] = useState(() => initial.serverNow - Date.now())
  const [now, setNow] = useState(() => Date.now())
  const [lost, setLost] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [requested, setRequested] = useState(false)
  const [problem, setProblem] = useState('')
  const [pending, start] = useTransition()
  const visual = useRef<HTMLDivElement>(null)
  const live = active(data.status)

  useEffect(() => {
    if (!live) return
    let alive = true
    let timer: number | undefined
    async function poll() {
      try {
        const next = await getWritingLive(data.id)
        if (!alive) return
        setData(next)
        setOffset(next.serverNow - Date.now())
        setLost(false)
        if (next.status === 'failed') { router.refresh(); return }
        if (!active(next.status)) { setConfirming(false); return }
      } catch { if (alive) setLost(true) }
      if (alive) timer = window.setTimeout(poll, document.hidden ? 8000 : 3000)
    }
    timer = window.setTimeout(poll, 3000)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [data.id, live, router])

  useEffect(() => {
    if (!live) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [live])

  const done = data.status === 'ready'
  const stopped = data.status === 'canceled'
  const queued = data.status === 'queued' || data.status === 'scheduled'
  const stopping = data.status === 'writing' && (data.stopping || requested)
  const scene = done ? 'done' : stopped ? null : data.stage ?? 'waiting'
  useEffect(() => {
    for (const group of visual.current?.querySelectorAll<SVGGElement>('[data-scene]') ?? []) {
      group.classList.toggle('current', group.dataset.scene === scene)
    }
  }, [scene])

  const steps = data.steps
  const total = steps.length
  const currentIndex = done ? total : stopped ? (data.stoppedStep ? steps.indexOf(data.stoppedStep) : -1) : data.stage ? steps.indexOf(data.stage) : -1
  const seconds = Math.max(0, Math.floor(((data.finishedAt ?? now + offset) - data.startedAt) / 1000))
  const stepLabel = `${Math.max(1, currentIndex + 1)}/${total}`

  function stop() {
    setProblem('')
    start(async () => {
      try {
        const result = await manageArticles('cancel', [data.id], new FormData())
        if (result.errors.length) setProblem(result.errors[0]!)
        else {
          setRequested(true)
          setConfirming(false)
          const next = await getWritingLive(data.id)
          setData(next)
        }
      } catch { setProblem('Chưa nhận được xác nhận. Tải lại trang để xem trạng thái bài.') }
    })
  }

  // Nhãn đầu trang và khung tiến trình theo trạng thái.
  const [tone, badge]: [Status, string] = done ? ['success', 'Đã viết'] : stopped ? ['neutral', 'Đã dừng'] : stopping ? ['wait', 'Đang dừng']
    : data.status === 'scheduled' ? ['wait', 'Chờ đến lịch'] : queued ? ['wait', data.queuePosition ? `Chờ viết · vị trí ${data.queuePosition}` : 'Chờ viết']
    : ['running', `${data.stage ? headlines[data.stage] : 'Đang viết'} · ${stepLabel}`]
  const eyebrow = done ? 'Hoàn tất' : stopped ? 'Đã dừng' : data.status === 'scheduled' ? 'Đã lên lịch' : queued ? 'Trong hàng chờ'
    : stopping ? 'Đang dừng' : `AI đang làm · bước ${stepLabel}`
  const headline = done ? 'Đã viết xong' : stopped ? data.stoppedStep ? `Đã dừng ở bước ${names[data.stoppedStep]}` : 'Đã dừng trước khi viết'
    : stopping ? 'Đang dừng viết' : data.status === 'scheduled' ? 'Đang chờ đến lịch' : queued ? 'Đang chờ tới lượt'
    : data.stage === 'images' ? `Đang tạo ảnh (${data.images.done}/${data.images.total})` : data.stage ? headlines[data.stage] : 'Đang bắt đầu viết'
  const ahead = data.queuePosition ? data.queuePosition - 1 : 0
  const description = done ? [data.wordCount && `${number(data.wordCount)} từ`, data.seoScore != null && `SEO ${data.seoScore}/100`,
    data.images.total && `${data.images.done} ảnh`].filter(Boolean).join(' · ') + '. Bài giữ trong CRM, bấm Gửi bài khi muốn đăng.'
    : stopped ? `Bạn đã dừng bài này.${data.quota?.status === 'released' && !data.ownKey ? ' Phần hạn mức chưa dùng đã được hoàn lại,' : ''} yêu cầu vẫn được giữ để viết lại.`.replace('. yêu', '. Yêu')
    : stopping ? 'Đang hủy bước đang chạy và chốt chi phí. Bài sẽ dừng trong vài giây.'
    : data.status === 'scheduled' ? 'Bài sẽ tự bắt đầu viết khi đến giờ hẹn, bạn không cần mở trang này.'
    : queued ? (ahead ? `Còn ${number(ahead)} bài trước bài này. ` : '') + 'Bài sẽ bắt đầu ngay khi có luồng viết trống.'
    : data.stage ? describe(data, data.stage) : 'Worker vừa nhận bài và đang chuẩn bị bước đầu tiên.'
  const writing = data.writingSince ? Math.max(0, Math.floor(((data.finishedAt ?? now + offset) - data.writingSince) / 1000)) : 0
  const remaining = data.typical && data.status === 'writing' ? data.typical - writing : null
  const estimate = done ? `Xong lúc ${vnTime(data.finishedAt ?? data.serverNow)}` : stopped ? 'Không còn chạy'
    : queued && data.typical ? `Viết khoảng ${Math.max(1, Math.round(data.typical / 60))} phút khi tới lượt`
    : remaining == null ? 'Thường xong trong 3–5 phút' : remaining > 60 ? `Còn khoảng ${Math.ceil(remaining / 60)} phút` : remaining > 0 ? 'Còn chưa tới 1 phút' : 'Sắp xong'
  const elapsed = done ? `Tổng ${duration(seconds)}` : queued ? `Đã chờ ${duration(seconds)}` : `Đã chạy ${duration(seconds)}`

  const title = data.title ?? data.keyword
  const subtitle = data.title ? `Từ khóa chính: ${data.keyword}`
    : data.stage === 'outline' ? 'Từ khóa chính · AI đang đặt tiêu đề cho bài' : 'Từ khóa chính · AI đặt tiêu đề khi lập dàn ý'
  const refund = data.ownKey ? 'Phần đã viết dở sẽ bị bỏ.' : !data.quota ? ''
    : queued ? 'Hạn mức đã giữ được hoàn lại ngay.'
    : data.quota.unit === 'credits' ? 'Hoàn lại phần Credit chưa dùng, chỉ trừ phần AI đã chạy.' : 'Hạn mức đã giữ được hoàn lại.'

  return <>
    <div className={styles.head}>
      <div>
        <div className={styles.badges}>
          <StatusBadge status={tone}>{badge}</StatusBadge><StatusBadge status={send[0]}>{send[1]}</StatusBadge>
          <Badge>{data.domain}</Badge><Badge>{source}</Badge>
        </div>
        <h1>{title}</h1>
        <p className={styles.keyword}><Search15 />{subtitle}</p>
        {languages}
      </div>
      <div className={styles.primary}>
        {done ? <Button onClick={() => router.refresh()}>Mở bài viết<ArrowRight /></Button>
          : stopped ? canRewrite && <ArticleAction operation="rewrite" ids={[data.id]} keyword={data.keyword} detail images={data.images.total > 0}
            own={data.ownKey} variant="primary" icon={<Refresh16 />} />
          : !stopping && !confirming && <Button variant="danger" icon={<Stop16 />} onClick={() => setConfirming(true)}>
            {queued ? 'Hủy bài' : 'Dừng viết'}</Button>}
      </div>
    </div>

    {confirming && live && !stopping && <div className={styles.confirm} role="alertdialog" aria-label="Dừng viết bài này?">
      <span><Warning16 /></span>
      <div>
        <strong>{queued ? 'Hủy bài này?' : 'Dừng viết bài này?'}</strong>
        <p>{refund && refund + ' '}Yêu cầu được giữ lại để bạn viết lại sau.</p>
      </div>
      <Button variant="secondary" disabled={pending} onClick={() => setConfirming(false)}>{queued ? 'Giữ bài' : 'Tiếp tục viết'}</Button>
      <Button variant="danger" className={styles.solid} loading={pending} onClick={stop}>{queued ? 'Hủy bài' : 'Dừng viết'}</Button>
    </div>}
    {problem && <Notice tone="error">{problem}</Notice>}
    {lost && <Notice tone="error">Mất kết nối, đang thử lại. Bài vẫn được viết trên máy chủ.</Notice>}

    <section className={styles.progress} aria-label="Tiến trình viết" data-tone={done ? 'success' : stopped ? 'neutral' : queued || stopping ? 'wait' : 'running'}>
      <div className={styles.visual}>
        {stopped ? <span className={styles.paused}><Pause22 /></span>
          : <div ref={visual} className={`${dialog.scene} ${styles.scene}`} dangerouslySetInnerHTML={{ __html: writingVisual }} />}
        <span className={styles.chip}>{done ? 'Hoàn tất' : stopped ? 'Đã dừng' : queued ? data.queuePosition ? `Vị trí ${data.queuePosition}` : 'Hàng chờ' : `Bước ${stepLabel}`}</span>
        <span className={`${styles.chip} ${styles.clock}`}><Clock13 />{clock(seconds)}</span>
      </div>
      <div className={styles.status}>
        <p className={styles.eyebrow}>{eyebrow}</p>
        <h2 aria-live="polite"><span className={live && !queued && !stopping ? 'pulse-dot' : undefined} />{headline}</h2>
        <p className={styles.lead}>{description}</p>
        <div className={styles.meta}>
          <span><Clock15 />{elapsed}</span>
          <span><Hourglass15 />{estimate}</span>
          <span><Coin15 />{quotaText(data)}</span>
        </div>
        <ol className={styles.steps} style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
          {steps.map((step, i) => {
            const state = done || i < currentIndex ? 'done' : i === currentIndex ? stopped ? 'stopped' : 'running' : 'todo'
            const time = data.durations[step]
            return <li key={step} data-state={state} aria-current={state === 'running' ? 'step' : undefined}>
              <span className={styles.rail} />
              <span className={styles.step}>
                <span className={styles.mark}>{state === 'done' ? <Check10 /> : state === 'running' ? <Ring14 /> : i + 1}</span>
                <span>{names[step]}</span>
              </span>
              <small>{state === 'done' ? time != null ? clock(time) : step === 'seo_repair' ? 'không cần' : 'xong' : state === 'running' ? stopping ? 'đang dừng'
                : step === 'images' ? `${data.images.done}/${data.images.total} ảnh` : 'đang chạy' : state === 'stopped' ? 'đã dừng' : 'chờ'}</small>
            </li>
          })}
        </ol>
      </div>
    </section>

    <nav className={styles.tabs} aria-label="Chi tiết bài">
      <span aria-current="page">Bài viết</span>
      {['Biên tập', 'Giao bài', 'Kỹ thuật'].map(label => <span key={label} aria-disabled="true">{label}</span>)}
      <small><Lock14 />{done ? 'Bài đã xong · mở bài để biên tập và gửi về website' : 'Biên tập, Giao bài và Kỹ thuật mở khi bài viết xong'}</small>
    </nav>

    <div className={styles.layout}>
      <Stage data={data} queued={queued} stopping={stopping} canDelete={canDelete} canRewrite={canRewrite} onOpen={() => router.refresh()} />
      <aside className={styles.aside}>
        <section className={styles.card}>
          <header className={styles.cardHead}><h2>Nhật ký</h2><span>{live ? 'tự cập nhật' : `${number(data.log.length)} sự kiện`}</span></header>
          <ol className={styles.log}>
            {data.log.map((entry, i) => <li key={i} data-state={entry.state}>
              <time>{vnTime(entry.at, true)}</time>
              <span className={styles.dot}>{entry.state === 'running' ? <Ring14 /> : null}</span>
              {entry.state === 'running' ? <div><strong>{entry.label}</strong>{entry.detail && <small>{entry.detail}</small>}</div>
                : <div><strong>{entry.label}</strong>{entry.detail && <span> · {entry.detail}</span>}</div>}
            </li>)}
          </ol>
        </section>
        <section className={styles.card}>
          <h2 className={styles.cardTitle}>Yêu cầu viết</h2>
          <dl className={styles.request}>
            <div><dt>Model</dt><dd>{data.request.model}</dd></div>
            <div><dt>Giọng văn</dt><dd>{data.request.voice}</dd></div>
            <div><dt>Độ dài</dt><dd>{number(data.request.words)} từ</dd></div>
            <div><dt>Ảnh</dt><dd>{data.request.images}</dd></div>
            <div><dt>Sau khi viết</dt><dd>{data.request.after}</dd></div>
          </dl>
        </section>
        {live && <p className={styles.note}><Info18 />Có thể rời trang này. Bài vẫn viết tiếp, và hiện ở mục Bài viết khi xong.</p>}
      </aside>
    </div>
  </>
}

type StageProps = { data: WritingLive, queued: boolean, stopping: boolean, canDelete: boolean, canRewrite: boolean, onOpen: () => void }

/** Khung kết quả của bước đang chạy. */
function Stage({ data, queued, stopping, canDelete, canRewrite, onOpen }: StageProps) {
  if (data.status === 'ready') {
    return <Panel title="Hoàn tất" description="Mở bài để đọc, biên tập và gửi về website"
      badge={<StatusBadge status="success">Xong lúc {vnTime(data.finishedAt ?? data.serverNow)}</StatusBadge>}>
      <div className={styles.center}>
        <span className={styles.big} data-tone="success"><Check20 /></span>
        <h3>Bài viết đã sẵn sàng</h3>
        <p>{[data.wordCount && `${number(data.wordCount)} từ`, data.seoScore != null && `SEO ${data.seoScore}/100`, data.images.total && `${data.images.done} ảnh`]
          .filter(Boolean).join(' · ')}. Bài đang giữ trong CRM, chưa gửi về website.</p>
        <Button onClick={onOpen}>Mở bài viết<ArrowRight /></Button>
      </div>
    </Panel>
  }
  if (data.status === 'canceled') {
    const refund = data.quota?.status === 'released' && !data.ownKey
      ? `Đã hoàn lại ${data.quota.unit === 'credits' ? credit(data.quota.held, 'up') + ' Credit' : number(data.quota.held) + ' bài'} chưa dùng. ` : ''
    return <Panel title="Đã dừng viết" description="Yêu cầu vẫn được giữ để viết lại"
      badge={data.canceledAt ? <Badge>Dừng lúc {vnTime(data.canceledAt)}</Badge> : null}>
      <div className={styles.center}>
        <span className={styles.big}><Pause22 /></span>
        <h3>{data.stoppedStep ? `Đã dừng ở bước ${names[data.stoppedStep]}` : 'Đã dừng trước khi viết'}</h3>
        <p>{refund}Yêu cầu vẫn được giữ, bạn có thể viết lại hoặc xóa bài.</p>
        <div className={styles.actions}>
          {canDelete && <ArticleAction operation="delete" ids={[data.id]} keyword={data.keyword} detail variant="secondary">Xóa bài</ArticleAction>}
          {canRewrite && <ArticleAction operation="rewrite" ids={[data.id]} keyword={data.keyword} detail images={data.images.total > 0} own={data.ownKey} variant="primary" />}
        </div>
      </div>
    </Panel>
  }
  if (queued) return <Queue data={data} />
  switch (data.stage) {
    case 'outline': return <OutlineStage data={data} />
    case 'draft': return <DraftStage data={data} />
    case 'seo_check': return <SeoStage data={data} />
    case 'seo_repair': return <RepairStage data={data} />
    case 'images': return <ImagesStage data={data} stopping={stopping} />
    default: return <ResearchStage data={data} />
  }
}

function Panel({ title, description, badge, children }: { title: string, description: string, badge?: ReactNode, children: ReactNode }) {
  return <section className={`${styles.card} ${styles.panel}`}>
    <header className={styles.panelHead}>
      <div><h2>{title}</h2><p>{description}</p></div>
      {badge}
    </header>
    {children}
  </section>
}

const Shimmer = ({ width }: { width: number | string }) => <span className={styles.shimmer} style={{ width }} />

function Queue({ data }: { data: WritingLive }) {
  const scheduled = data.status === 'scheduled'
  const items = [...data.queue, { id: data.id, keyword: data.keyword + ' · bài này', domain: data.domain, current: true }]
  const held = data.ownKey ? 'Dùng API key riêng, không giữ hạn mức.' : data.quota?.unit === 'credits' ? 'Credit chỉ đang được giữ, chưa bị trừ.' : 'Hạn mức chỉ đang được giữ, chưa bị trừ.'
  return <Panel title={scheduled ? 'Đã lên lịch' : 'Hàng chờ viết'} description={scheduled ? 'Bài tự bắt đầu viết khi đến giờ hẹn' : 'Các bài xếp trước bài này'}
    badge={!scheduled && data.queuePosition ? <StatusBadge status="wait">Vị trí {number(data.queuePosition)}</StatusBadge> : null}>
    <ol className={styles.queue}>
      {data.queuePosition && data.queuePosition - 1 > data.queue.length && <li className={styles.more}>và {number(data.queuePosition - 1 - data.queue.length)} bài khác xếp trước</li>}
      {items.map((item, i) => <li key={item.id} data-current={item.current || undefined}>
        <span className={styles.num}>{data.queuePosition ? data.queuePosition - items.length + i + 1 : i + 1}</span>
        <div><strong>{item.keyword}</strong><small>{[item.domain, item.current || item.domain ? '#' + item.id.slice(0, 6).toUpperCase() : null].filter(Boolean).join(' · ')}</small></div>
        <Badge status={item.current ? 'wait' : 'neutral'}>{item.current ? scheduled ? 'Chờ đến lịch' : 'Chờ tới lượt' : 'Chờ viết'}</Badge>
      </li>)}
    </ol>
    <p className={styles.foot}>Bài sẽ tự bắt đầu, bạn không cần làm gì thêm. {held}</p>
  </Panel>
}

function Next({ title, children }: { title: string, children: ReactNode }) {
  return <div className={styles.next}><span><Hourglass15 /></span><div><strong>{title}</strong><small>{children}</small></div></div>
}

function Sources({ data, label }: { data: WritingLive, label: string }) {
  const sources = data.research?.sources ?? []
  return <div>
    <p className={styles.label}>{label}</p>
    <ol className={styles.sources}>
      {sources.map((source, i) => <li key={i}>
        <span className={styles.letter} data-tone={['success', 'running', 'wait', 'violet'][i % 4]}>{(source.domain[0] ?? '?').toUpperCase()}</span>
        <div><strong>{source.title}</strong><small>{source.domain}</small></div>
        <Check14 className={styles.ok} />
      </li>)}
    </ol>
  </div>
}

function ResearchStage({ data }: { data: WritingLive }) {
  return <Panel title="Nguồn đang đọc" description="Kết quả của bước này dùng để lập dàn ý"
    badge={<StatusBadge status="running">Đang tìm</StatusBadge>}>
    <div className={data.related.length ? styles.split : undefined}>
      <div>
        <p className={styles.label}>Kết quả tìm kiếm</p>
        <ol className={styles.sources}>
          {[150, 120, 165, 132, 145].map((width, i) => <li key={i} data-wait>
            <span className={styles.letter} />
            <div><Shimmer width={width * 1.4} /><Shimmer width={width / 1.6} /></div>
            {i === 0 && <span className={styles.reading}><Ring14 />Đang đọc</span>}
          </li>)}
        </ol>
      </div>
      {data.related.length > 0 && <div>
        <p className={styles.label}>Từ khóa liên quan</p>
        <div className={styles.chips}>{data.related.map(word => <span key={word}>{word}</span>)}</div>
      </div>}
    </div>
    <Next title="Bước sau: lập dàn ý">Đọc xong nguồn, AI sắp các ý thành tiêu đề và mục H2, H3. Dàn ý sẽ hiện ngay tại đây.</Next>
  </Panel>
}

function OutlineStage({ data }: { data: WritingLive }) {
  const sources = data.research?.status === 'found' ? data.research.sources.length : 0
  return <Panel title="Dàn ý đang hình thành" description="Dàn ý hiện ra ngay khi AI lập xong"
    badge={<StatusBadge status="running">Đang lập</StatusBadge>}>
    <div className={styles.plan}>
      <p className={styles.label}>Tiêu đề dự kiến</p>
      <Shimmer width="72%" />
      <p><Shimmer width={160} /> <Shimmer width={140} /> <Shimmer width={120} /></p>
    </div>
    <ol className={styles.outline}>
      {[320, 240, 280, 220, 300, 236].map((width, i) => <li key={i} data-level={i % 3 === 0 ? 2 : 3}>
        <span className={styles.level}>{i % 3 === 0 ? 'H2' : 'H3'}</span><Shimmer width={width} />
      </li>)}
    </ol>
    {sources > 0 && <Sources data={data} label={`Nguồn đã đọc · ${number(sources)}`} />}
  </Panel>
}

function DraftStage({ data }: { data: WritingLive }) {
  const plan = data.plan
  return <Panel title="Nội dung đang viết" description="AI viết cả bài theo dàn ý, bài hiện đủ khi viết xong"
    badge={<StatusBadge status="running">{plan ? `${number(plan.sections.length)} mục · ~${number(data.words)} từ` : 'Đang viết'}</StatusBadge>}>
    {plan ? <div className={styles.draft}>
      <ol className={styles.sections}>
        {plan.sections.map((section, i) => <li key={i}>
          <span className={styles.mark}>{i + 1}</span><span title={section.heading}>{section.heading}</span><small>~{number(section.words)} từ</small>
        </li>)}
      </ol>
      <div className={styles.preview}>
        <p className={styles.label}>Xem trước · tiêu đề dự kiến</p>
        <h3>{plan.title}</h3>
        {[100, 96, 92, 64, 0, 98, 94, 70].map((width, i) => width ? <Shimmer key={i} width={width + '%'} /> : <br key={i} />)}
        <div className={styles.total}><span>Cả bài</span><span>mục tiêu {number(data.words)} từ</span></div>
        <span className={styles.track}><span /></span>
      </div>
    </div> : <Next title="Đang viết">AI viết bài theo dàn ý đã lập.</Next>}
  </Panel>
}

const findingBadge: Record<LiveFinding['state'], [Status, string]> = { pass: ['success', 'Đạt'], fix: ['wait', 'Cần sửa'], advice: ['neutral', 'Gợi ý'] }

function ScoreRing({ value, max, label }: { value: number, max: number, label: string }) {
  const length = 2 * Math.PI * 42
  return <span className={styles.ring}>
    <svg width="104" height="104" viewBox="0 0 104 104" aria-hidden="true">
      <circle cx="52" cy="52" r="42" />
      <circle cx="52" cy="52" r="42" strokeDasharray={`${length * Math.min(1, value / Math.max(1, max))} ${length}`} />
    </svg>
    <strong>{value}/{max}</strong><small>{label}</small>
  </span>
}

function SeoStage({ data }: { data: WritingLive }) {
  const seo = data.seo
  if (!seo) return <ResearchStage data={data} />
  const order = { fix: 0, advice: 1, pass: 2 }
  const findings = [...seo.findings].sort((a, b) => order[a.state] - order[b.state])
  const shown = findings.slice(0, 9)
  return <Panel title="Chấm điểm SEO" description={`Đối chiếu bài với ${seo.applicable} tiêu chí SEO được chấm điểm`}
    badge={<StatusBadge status="running">{seo.passed}/{seo.applicable} tiêu chí</StatusBadge>}>
    <div className={styles.seo}>
      <div className={styles.scoreBox}>
        <ScoreRing value={seo.passed} max={seo.applicable} label="tiêu chí" />
        <strong>Điểm {seo.score}/100</strong>
        <small>{seo.findings.some(f => f.state === 'fix') ? 'Tiêu chí cần sửa sẽ được AI sửa ở bước sau' : 'Không có tiêu chí cần sửa'}</small>
      </div>
      <ul className={styles.findings}>
        {shown.map(finding => <li key={finding.key}><Badge status={findingBadge[finding.state][0]}>{findingBadge[finding.state][1]}</Badge><span>{finding.message}</span></li>)}
        {findings.length > shown.length && <li><Badge status="success">Đạt</Badge><span>và {findings.length - shown.length} tiêu chí đạt khác</span></li>}
      </ul>
    </div>
  </Panel>
}

function RepairStage({ data }: { data: WritingLive }) {
  const fixes = data.seo?.findings.filter(f => f.state === 'fix') ?? []
  return <Panel title="Sửa tiêu chí chưa đạt" description="AI chỉ sửa đúng phần chưa đạt, giữ nguyên dàn ý"
    badge={<StatusBadge status="running">{number(fixes.length)} tiêu chí</StatusBadge>}>
    <div className={styles.seo}>
      <div className={styles.scoreBox}>
        <p className={styles.label}>Điểm SEO</p>
        <span className={styles.score}>{data.seo?.score ?? '—'}<small>/100</small></span>
        <small>Điểm trước khi sửa. Điểm mới hiện khi AI sửa xong.</small>
      </div>
      <ol className={styles.fixes}>
        {fixes.map((finding, i) => <li key={finding.key} data-state="running">
          <span className={styles.mark}>{i === 0 ? <Ring14 /> : i + 1}</span>
          <div><strong>{finding.label}</strong><small>{finding.message}</small></div>
          <em>Đang sửa</em>
        </li>)}
        {!fixes.length && <li><span className={styles.mark}><Check10 /></span><div><strong>Đang rà lại bài</strong><small>Kiểm tra lần cuối trước khi tạo ảnh.</small></div></li>}
      </ol>
    </div>
  </Panel>
}

function ImagesStage({ data, stopping }: { data: WritingLive, stopping: boolean }) {
  const list = data.imageList.filter(image => image.status !== 'removed')
  const firstPending = list.find(image => image.status === 'pending')
  return <Panel title="Ảnh minh họa" description={data.request.images.replace(' + ', ' và ')}
    badge={<StatusBadge status="running">{data.images.done}/{data.images.total} ảnh</StatusBadge>}>
    <div className={styles.images}>
      {list.map(image => {
        const state = image.status === 'ready' ? 'ready' : image.status === 'failed' ? 'failed' : image === firstPending && !stopping ? 'running' : 'todo'
        const inline = list.filter(item => item.slot > 0).indexOf(image) + 1
        return <figure key={image.slot} data-state={state}>
          <div className={styles.picture}>
            {state === 'ready' && image.url ? <img src={image.url} alt={image.alt} />
              : state === 'running' ? <span><Ring14 />Đang vẽ ảnh</span> : state === 'failed' ? <span>Chưa tạo được</span> : <span>Chờ tới lượt</span>}
          </div>
          <figcaption>
            <span><strong>{image.slot === 0 ? 'Ảnh đại diện' : `Ảnh ${inline} trong bài`}</strong>
              <Badge status={state === 'ready' ? 'success' : state === 'running' ? 'running' : state === 'failed' ? 'error' : 'neutral'}>
                {state === 'ready' ? 'Đã tạo' : state === 'running' ? 'Đang vẽ' : state === 'failed' ? 'Lỗi' : 'Chờ'}</Badge></span>
            <small>{image.caption || image.alt}</small>
          </figcaption>
        </figure>
      })}
    </div>
    <p className={styles.foot}>Ảnh xong tự chèn vào đúng chỗ trong bài. Nếu một ảnh lỗi, bài vẫn hoàn tất và bạn tạo lại ảnh đó ở tab Biên tập.</p>
  </Panel>
}

