'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Check, Chevron15, Copy14 } from '@/components/icons'
import { Button } from '@/components/ui'
import styles from './tabs.module.css'

/** Mục lục bên trái tab Biên tập: tô đậm mục đang xem khi cuộn. */
export function EditorialNav({ items }: { items: { id: string, label: string, count: string }[] }) {
  const [active, setActive] = useState(items[0]?.id)
  useEffect(() => {
    const sections = items.map(item => document.getElementById(item.id)).filter(Boolean) as HTMLElement[]
    const observer = new IntersectionObserver(entries => {
      const visible = entries.filter(e => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0]
      if (visible) setActive(visible.target.id)
    }, { rootMargin: '-15% 0px -65% 0px' })
    sections.forEach(section => observer.observe(section))
    return () => observer.disconnect()
  }, [items])
  return <nav className={styles.nav} aria-label="Mục biên tập">
    {items.map(item => <a key={item.id} href={'#' + item.id} aria-current={active === item.id ? 'true' : undefined}
      onClick={event => {
        event.preventDefault()
        setActive(item.id)
        document.getElementById(item.id)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' })
        history.replaceState(null, '', '#' + item.id)
      }}>
      {item.label}<span>{item.count}</span>
    </a>)}
  </nav>
}

export type Criterion = { key: string, label: string, message: string, passed: boolean, level: 'ok' | 'fix' | 'ref' | 'na', link?: string | undefined }
const levels = { fix: ['Cần xem lại', 'wait'], ref: ['Tham khảo', 'running'], na: ['Chưa áp dụng', 'neutral'], ok: ['Đạt', 'success'] } as const
// Việc cần làm lên đầu, rồi gợi ý chưa đạt; mục đã đạt xuống cuối.
const rank = (c: Criterion) => c.level === 'fix' ? 0 : c.level === 'ref' ? (c.passed ? 4 : 1) : c.level === 'na' ? 2 : 3

/** Danh sách tiêu chí SEO có bộ lọc. Việc cần làm lên đầu; mặc định chỉ hiện 7 mục. */
export function SeoChecklist({ criteria }: { criteria: Criterion[] }) {
  const [filter, setFilter] = useState<'all' | Criterion['level']>('all')
  const [expanded, setExpanded] = useState(false)
  const sorted = [...criteria].sort((a, b) => rank(a) - rank(b))
  const list = filter === 'all' ? sorted : sorted.filter(c => c.level === filter)
  const shown = expanded || filter !== 'all' ? list : list.slice(0, 7)
  const count = (level: Criterion['level']) => criteria.filter(c => c.level === level).length
  const tabs: ['all' | Criterion['level'], string, number][] = [['all', 'Tất cả', criteria.length], ['ok', 'Đạt', count('ok')],
    ['fix', 'Cần xem lại', count('fix')], ['ref', 'Tham khảo', count('ref')], ['na', 'Chưa áp dụng', count('na')]]
  return <>
    <div className={styles.segmented} role="tablist" aria-label="Lọc tiêu chí">
      {tabs.map(([id, label, n]) => <button key={id} type="button" role="tab" aria-selected={filter === id}
        aria-current={filter === id ? 'true' : undefined} onClick={() => setFilter(id)}>{label}<span>{n}</span></button>)}
    </div>
    <ul className={styles.criteria}>
      {shown.map(c => <li key={c.key}>
        <span className={`badge badge-${levels[c.level][1]}`}>{levels[c.level][0]}</span>
        <div><strong>{c.label}</strong><p>{c.message}</p></div>
        {c.link && <a href={c.link}>{c.link === '#anh' ? 'Xem ảnh' : 'Xem liên kết'}</a>}
      </li>)}
      {!shown.length && <li className={styles.muted}>Không có tiêu chí nào.</li>}
      {filter === 'all' && list.length > 7 && <li className={styles.rest}>
        <span>{expanded ? `Đang hiện cả ${list.length} tiêu chí` : `Và ${list.length - 7} tiêu chí khác`}</span>
        <button type="button" onClick={() => setExpanded(!expanded)}>{expanded ? 'Thu gọn' : 'Xem tất cả'}</button>
      </li>}
    </ul>
  </>
}

function useCopy() {
  const [done, setDone] = useState(false)
  return [done, async (text: string) => {
    try { await navigator.clipboard.writeText(text); setDone(true); window.setTimeout(() => setDone(false), 2000) } catch { /* Trình duyệt chặn: bỏ qua. */ }
  }] as const
}

/** Tô màu JSON: khóa xanh dương, chuỗi xanh lá, số và true/false màu hổ phách. */
function highlight(json: string): ReactNode[] {
  const out: ReactNode[] = []
  const pattern = /("(?:\\.|[^"\\])*")(\s*:)?|\b(true|false|null)\b|(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)/gi
  let last = 0
  for (const match of json.matchAll(pattern)) {
    out.push(json.slice(last, match.index))
    const [text, str, colon] = match
    const kind = str ? (colon ? 'key' : 'string') : 'value'
    out.push(<span key={match.index} data-token={kind}>{str ?? text}</span>)
    if (colon) out.push(colon)
    last = match.index! + text.length
  }
  out.push(json.slice(last))
  return out
}

export function CodeBlock({ text }: { text: string }) {
  let pretty = text
  try { pretty = JSON.stringify(JSON.parse(text), null, 2) } catch { /* Không phải JSON: hiện nguyên văn. */ }
  return <pre className={styles.code}>{highlight(pretty)}</pre>
}

export function JsonData({ sets }: { sets: Record<string, unknown> }) {
  const names = Object.keys(sets)
  const [current, setCurrent] = useState(names[0]!)
  const [done, copy] = useCopy()
  const text = JSON.stringify(sets[current] ?? null, null, 2)
  return <section id="json" className={styles.card}>
    <header>
      <div><h2>Dữ liệu JSON</h2><p>Bản ghi đầy đủ, dùng khi cần hỗ trợ kỹ thuật</p></div>
      <div className="ui-actions">
        <div className={styles.segmented} role="tablist" aria-label="Chọn dữ liệu">
          {names.map(name => <button key={name} type="button" role="tab" aria-selected={current === name}
            aria-current={current === name ? 'true' : undefined} onClick={() => setCurrent(name)}>{name}</button>)}
        </div>
        <Button variant="secondary" size={32} icon={done ? <Check /> : <Copy14 />} onClick={() => copy(text)}>{done ? 'Đã sao chép' : 'Sao chép'}</Button>
      </div>
    </header>
    <pre className={`${styles.code} ${styles.json}`}>{highlight(text)}</pre>
  </section>
}

type Attempt = { id: string, index: number, at: string, code: number | null, ok: boolean, response: string, duration: string, sent: string, received: string }

/** Lịch sử gửi: bấm một dòng để xem yêu cầu gửi đi và phản hồi nhận về. Lần mới nhất mở sẵn. */
export function AttemptList({ attempts }: { attempts: Attempt[] }) {
  const [open, setOpen] = useState<string | null>(attempts[0]?.id ?? null)
  return <div className={styles.attempts}>
    <div className={styles.attemptHead}>
      <span>Lần</span><span>Thời điểm</span><span>Mã HTTP</span>
      <span>Phản hồi của website</span><span>Thời gian</span><span className="visually-hidden">Chi tiết</span>
    </div>
    {attempts.map(a => {
      const expanded = open === a.id
      return <div key={a.id} className={styles.attempt} data-open={expanded || undefined}>
        <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : a.id)}>
          <span>{a.index}</span><span>{a.at}</span>
          <span><span className={`badge badge-${a.ok ? 'success' : a.code && a.code < 300 ? 'attention' : 'error'}`}>{a.code ?? '—'}</span></span>
          <span>{a.response}</span><span>{a.duration}</span>
          <span aria-hidden="true"><Chevron15 /></span>
        </button>
        {expanded && <div className={styles.attemptBody}>
          <div><h4>Gửi đi</h4><pre>{a.sent}</pre></div>
          <div><h4>Nhận về</h4><pre>{a.received}</pre></div>
        </div>}
      </div>
    })}
  </div>
}
