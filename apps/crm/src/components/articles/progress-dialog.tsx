'use client'

import { useEffect, useId, useRef, useState, useTransition } from 'react'
import { writingVisual } from '../../../../widget/src/writing-visual.ts'
import { getProgress } from '@/app/(app)/bai-viet/moi/actions'
import { manageArticles } from '@/app/(app)/bai-viet/actions'
import {
  AlertCircle20, ArrowRight, Check11, Check20, Clock13, Coin18, Minimize16, Minimize18, Refresh16, Sparkles20, Spinner22, Warning30, X,
} from '@/components/icons'
import { Button, Notice } from '@/components/ui'
import type { Progress, ProgressStep } from '@/server/progress'
import { credit, number } from './format'
import styles from './progress-dialog.module.css'
import { useAppRouter } from '@/components/shell/navigation'

const names: Record<ProgressStep, string> = {
  research: 'Nghiên cứu', outline: 'Lập dàn ý', draft: 'Viết nội dung', seo_check: 'Kiểm tra SEO', seo_repair: 'Chỉnh sửa SEO', images: 'Tạo ảnh',
}
const headlines: Record<ProgressStep, string> = {
  research: 'Đang nghiên cứu', outline: 'Đang lập dàn ý', draft: 'Đang viết nội dung',
  seo_check: 'Đang kiểm tra SEO', seo_repair: 'Đang chỉnh sửa SEO', images: 'Đang tạo ảnh',
}

function describe(step: ProgressStep, data: Progress) {
  switch (step) {
    case 'research': return 'AI đọc kết quả tìm kiếm và các nguồn mới nhất về từ khóa này.'
    case 'outline': return 'Sắp xếp ý chính và tiêu đề từng phần theo nhu cầu người tìm kiếm.'
    case 'draft': return `Viết từng phần theo dàn ý, giọng văn ${data.tone}, khoảng ${number(data.words)} từ.`
    case 'seo_check': return 'Chấm 17 tiêu chí: tiêu đề, mô tả, mật độ từ khóa, liên kết nội bộ.'
    case 'seo_repair': return 'Sửa các tiêu chí SEO chưa đạt, giữ nguyên giọng văn và dàn ý.'
    case 'images': return 'Tạo ' + [data.images.cover && 'ảnh đại diện', data.images.inline && `${data.images.inline} ảnh minh họa đặt trong bài`].filter(Boolean).join(' và ') + '.'
  }
}

const clock = (seconds: number) => String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0')
const duration = (seconds: number) => (seconds >= 60 ? number(Math.floor(seconds / 60)) + ' phút ' : '') + (seconds % 60) + ' giây'
const code = (id: string) => '#JOB-' + id.replace(/-/g, '').slice(0, 4).toUpperCase()

function quotaText(data: Progress) {
  const { quota } = data
  if (data.ownKey) return 'Dùng API key riêng, không trừ hạn mức của gói.'
  if (!quota) return 'Gói không giới hạn, không giữ hạn mức.'
  const unit = quota.unit === 'credits' ? 'Credit' : 'bài'
  const held = quota.unit === 'credits' ? credit(quota.held, 'up') : number(quota.held)
  if (quota.status === 'reserved') return quota.unit === 'credits' ? `Đang giữ ${held} Credit, chỉ trừ chi phí thật.` : `Đang giữ ${held} bài trong hạn mức.`
  if (quota.status === 'released') return `Đã hoàn lại ${held} ${unit} đã giữ.`
  return quota.unit === 'credits' ? `Chi phí thật ${credit(quota.used ?? 0, 'up')} Credit, phần dư đã hoàn lại.` : `Đã trừ ${number(quota.used ?? 0)} bài trong hạn mức.`
}

type Props = {
  id: string
  onBackground: () => void
  onClose: () => void
  onEdit: () => void
  onNew: () => void
  onRewrite: (id: string) => void
}

export function ProgressDialog({ id, onBackground, onClose, onEdit, onNew, onRewrite }: Props) {
  const router = useAppRouter()
  const ref = useRef<HTMLDialogElement>(null)
  const visual = useRef<HTMLDivElement>(null)
  const heading = useId()
  const [data, setData] = useState<Progress | null>(null)
  const [offset, setOffset] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const [failed, setFailed] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [problem, setProblem] = useState('')
  /** Đã bấm Dừng viết khi bài đang viết: chờ worker dừng rồi quay về form. */
  const [requested, setRequested] = useState(false)
  const [pending, start] = useTransition()

  const active = !data || ['scheduled', 'queued', 'writing'].includes(data.status)
  const done = data?.status === 'ready'
  const error = data?.status === 'failed'

  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  useEffect(() => {
    if (!active) return
    let alive = true
    let timer: number | undefined
    async function poll() {
      try {
        const next = await getProgress(id)
        if (!alive) return
        setData(next)
        setOffset(next.serverNow - Date.now())
        setFailed(false)
        if (next.status === 'canceled') { onEdit(); return }
        if (next.status === 'ready' || next.status === 'failed') { setProblem(''); setConfirming(false) }
      } catch { if (alive) setFailed(true) }
      if (alive) timer = window.setTimeout(poll, document.hidden ? 8000 : 3000)
    }
    poll()
    return () => { alive = false; window.clearTimeout(timer) }
  }, [id, active, onEdit])

  useEffect(() => {
    if (!active) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [active])

  const scene = !data ? 'waiting' : done ? 'done' : data.stage ?? (error ? null : 'waiting')
  useEffect(() => {
    for (const group of visual.current?.querySelectorAll<SVGGElement>('[data-scene]') ?? []) {
      group.classList.toggle('current', group.dataset.scene === scene)
    }
  }, [scene])

  function stop() {
    setProblem('')
    const waiting = queued
    start(async () => {
      try {
        const result = await manageArticles('cancel', [id], new FormData())
        if (result.errors.length) setProblem(result.errors[0]!)
        else if (waiting) onEdit()
        else { setRequested(true); setConfirming(false) }
      } catch { setProblem('Chưa nhận được xác nhận. Kiểm tra lại trạng thái bài ở mục Bài viết.') }
    })
  }

  function rewrite() {
    setProblem('')
    start(async () => {
      try {
        const result = await manageArticles('rewrite', [id], new FormData())
        if (result.newId) onRewrite(result.newId)
        else setProblem(result.errors[0] ?? 'Chưa viết lại được. Thử lại sau ít phút.')
      } catch { setProblem('Chưa nhận được xác nhận. Kiểm tra lại trạng thái bài ở mục Bài viết.') }
    })
  }

  const steps = data?.steps ?? (['research', 'outline', 'draft', 'seo_check', 'seo_repair'] as ProgressStep[])
  const failedIndex = data?.failedStep ? steps.indexOf(data.failedStep) : -1
  const currentIndex = done ? steps.length : error ? failedIndex : data?.stage ? steps.indexOf(data.stage) : -1
  const total = steps.length
  const seconds = data ? Math.max(0, Math.floor(((data.finishedAt ?? now + offset) - data.startedAt) / 1000)) : 0
  const queued = !data || data.status === 'queued' || data.status === 'scheduled'
  const stopping = data?.status === 'writing' && (data.stopping || requested)

  const title = done ? 'Bài viết đã xong' : error ? 'Chưa viết được bài' : 'Đang tạo bài viết'
  const chip = done ? 'Hoàn tất' : error ? 'Lỗi viết' : stopping ? 'Đang dừng' : queued
    ? data?.queuePosition ? `Hàng chờ · vị trí ${number(data.queuePosition)}` : 'Hàng chờ' : `Bước ${currentIndex + 1}/${total}`
  const headline = !data ? 'Đang gửi yêu cầu' : done ? 'Đã viết xong' : error ? `Dừng ở bước ${names[data.failedStep ?? steps[0]!]}`
    : stopping ? 'Đang dừng viết'
    : queued ? 'Đang chờ viết' : data.stage === 'images' ? `Đang tạo ảnh (${data.images.done}/${data.images.total})` : headlines[data.stage!]
  const ahead = data?.queuePosition ? data.queuePosition - 1 : 0
  const description = !data ? 'Đang ghi nhận yêu cầu viết bài.'
    : done ? [data.wordCount && `${number(data.wordCount)} từ`, data.seoScore != null && `SEO ${data.seoScore}/100`,
      data.images.total && `${data.images.done} ảnh`].filter(Boolean).join(' · ') + '. Bài giữ trong CRM, bấm Gửi bài khi muốn đăng.'
    : error ? `${data.error ?? 'AI không hoàn tất yêu cầu'}${/[.!?]$/.test(data.error ?? '') ? '' : '.'} Nội dung yêu cầu vẫn còn trong form.`
    : stopping ? 'Đang hủy bước đang chạy và chốt chi phí. Xong sẽ quay về form, nội dung yêu cầu vẫn còn.'
    : queued ? (ahead ? `Bài đã vào hàng chờ, còn ${number(ahead)} bài trước bài của bạn. ` : 'Bài đã vào hàng chờ. ') + 'Sẽ bắt đầu ngay khi có luồng viết trống.'
    : describe(data.stage!, data)
  const meta = done ? `Xong ${total}/${total} bước · tổng ${duration(seconds)}`
    : error ? `Dừng ở bước ${failedIndex + 1}/${total} · sau ${duration(seconds)}`
    : queued ? `Trong hàng chờ · đã chạy ${duration(seconds)}` : `Bước ${currentIndex + 1}/${total} · đã chạy ${duration(seconds)}`
  const tone = done ? 'success' : error ? 'error' : queued || stopping ? 'wait' : 'running'
  const held = data?.quota?.status === 'reserved'
    ? data.quota.unit === 'credits' ? credit(data.quota.held, 'up') + ' Credit' : number(data.quota.held) + ' bài' : ''
  const refund = !held ? '' : queued ? `Hoàn lại ${held} đã giữ. `
    : data?.quota?.unit === 'credits' ? `Hoàn lại ${held} đã giữ, chỉ trừ phần AI đã chạy. ` : `Hoàn lại ${held} đã giữ. `

  return (
    <dialog ref={ref} aria-labelledby={heading} className={`overlay ${styles.dialog}`} data-tone={tone}
      onCancel={event => { event.preventDefault(); if (active) onBackground(); else onClose() }}>
      <header className={styles.header}>
        <span className={styles.mark}>{done ? <Check20 /> : error ? <AlertCircle20 /> : <Sparkles20 />}</span>
        <div>
          <h2 id={heading}>{title}</h2>
          <p>{data ? [data.domain, data.model, number(data.words) + ' từ'].join(' · ') : 'Đang gửi yêu cầu…'}</p>
        </div>
        {active ? <Button variant="ghost" icon={<Minimize18 />} aria-label="Chạy nền" onClick={onBackground} />
          : <Button variant="ghost" icon={<X />} aria-label="Đóng" onClick={onClose} />}
      </header>

      <div className={styles.visual}>
        {error ? <div className={styles.failure}>
          <span><Warning30 /></span>
          <span aria-hidden="true">{[0, 1, 2, 3].map(i => <i key={i} data-state={i < 1 ? 'done' : i === 1 ? 'error' : 'todo'} />)}</span>
        </div> : <div ref={visual} className={styles.scene} dangerouslySetInnerHTML={{ __html: writingVisual }} />}
        <span className={styles.chip}>{chip}</span>
        <span className={`${styles.chip} ${styles.clock}`}><Clock13 />{clock(seconds)}</span>
      </div>

      {data && <p className={styles.keyword}>Từ khóa <span>{data.keyword}</span></p>}
      <div className={styles.headline} aria-live="polite">
        <h3><span className={active && !queued && !stopping ? 'pulse-dot' : undefined} />{headline}</h3>
        <p>{description}</p>
      </div>

      <div className={styles.bar} role="progressbar" aria-label={meta} aria-valuemin={0} aria-valuemax={total}
        aria-valuenow={Math.max(0, done ? total : currentIndex)}>
        {steps.map((step, i) => <span key={step}
          data-state={i < currentIndex || done ? 'done' : i === currentIndex ? error ? 'error' : 'running' : 'todo'} />)}
      </div>
      <div className={styles.meta}><span>{meta}</span>{active && !stopping && <span>Thường xong trong 3–5 phút</span>}</div>

      <ol className={styles.steps}>
        {steps.map((step, i) => {
          const state = i < currentIndex || done ? 'done' : i === currentIndex ? error ? 'error' : 'running' : 'todo'
          const time = state === 'done' && data?.durations[step] != null ? clock(data.durations[step]!) : ''
          return <li key={step} data-state={state} aria-current={state === 'running' ? 'step' : undefined}>
            <span className={styles.number}>
              {state === 'done' ? <Check11 /> : state === 'running' ? <Spinner22 /> : state === 'error' ? '!' : i + 1}
            </span>
            <span className={styles.name}>{names[step]}</span>
            <small>{state === 'running' ? stopping ? 'đang dừng' : step === 'images' && data ? `${data.images.done}/${data.images.total} ảnh` : 'đang chạy'
              : state === 'error' ? 'lỗi' : time}</small>
          </li>
        })}
      </ol>

      {data && <div className={styles.quota}><Coin18 /><span>{quotaText(data)}</span><code>{code(data.id)}</code></div>}
      {failed && <Notice tone="error">Mất kết nối, đang thử lại. Bài vẫn được viết trên máy chủ.</Notice>}
      {problem && <Notice tone="error">{problem}</Notice>}

      {confirming && active && !stopping ? <div className={styles.confirm}>
        <strong>Dừng viết bài này?</strong>
        <p>{refund}Nội dung yêu cầu vẫn còn trong form.</p>
        <div>
          <Button variant="secondary" disabled={pending} onClick={() => setConfirming(false)}>Tiếp tục viết</Button>
          <Button variant="danger" loading={pending} onClick={stop}>Dừng viết</Button>
        </div>
      </div> : <footer className={styles.footer}>
        <p>{done ? 'Bài được tạo với hỗ trợ AI. Hãy đối chiếu dữ kiện trước khi đăng.'
          : error ? 'Viết lại dùng đúng nội dung yêu cầu, không tạo bài trùng.'
          : stopping ? 'Đóng cửa sổ thì bài vẫn dừng. Xem lại ở mục Bài viết.'
          : 'Đóng cửa sổ thì bài vẫn viết tiếp. Xem lại ở mục Bài viết.'}</p>
        {done ? <>
          <Button variant="secondary" onClick={onNew}>Viết bài khác</Button>
          <Button onClick={() => router.push('/bai-viet/' + id)}>Xem bài viết<ArrowRight /></Button>
        </> : error ? <>
          <Button variant="secondary" disabled={pending} onClick={onEdit}>Sửa yêu cầu</Button>
          <Button icon={<Refresh16 />} loading={pending} onClick={rewrite}>Viết lại</Button>
        </> : <>
          {!stopping && <Button variant="ghost" disabled={!data} onClick={() => setConfirming(true)}>Dừng viết</Button>}
          <Button variant="secondary" icon={<Minimize16 />} onClick={onBackground}>Chạy nền</Button>
        </>}
      </footer>}
    </dialog>
  )
}
