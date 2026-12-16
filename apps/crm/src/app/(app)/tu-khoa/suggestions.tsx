'use client'

import { useRouter } from 'next/navigation'
import { useState, useTransition } from 'react'
import type { Candidate } from '@crm/core'
import { CopyText } from '@/components/articles/actions'
import { number } from '@/components/articles/format'
import { Button, ButtonLink, Card, Notice, Table } from '@/components/ui'
import { cancel } from './actions'
import styles from './keywords.module.css'

export function CancelButton({ id }: { id: string }) {
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const router = useRouter()
  return <div>
    <Button variant="secondary" size={32} loading={pending} onClick={() => start(async () => {
      try {
        const result = await cancel(id)
        setError(result.error)
        router.refresh()
      } catch { setError('Chưa xác nhận được lệnh hủy. Kiểm tra kết nối và thử lại.') }
    })}>Hủy phân tích</Button>
    {error && <Notice tone="error">{error}</Notice>}
  </div>
}

const perPage = 20
const unknown = <span className={styles.muted}>Chưa có</span>
const usd = new Intl.NumberFormat('vi-VN', { minimumFractionDigits: 2, maximumFractionDigits: 4 })
function bid({ low, high }: Candidate) {
  if (low === null) return high === null ? unknown : 'Đến ' + usd.format(high)
  if (high === null) return 'Từ ' + usd.format(low)
  return low === high ? usd.format(low) : usd.format(low) + '–' + usd.format(high)
}

export function Suggestions({ candidates, write }: { candidates: Candidate[], write: string }) {
  const [page, setPage] = useState(0)
  const [feedback, setFeedback] = useState('')
  const first = page * perPage
  const last = Math.min(first + perPage, candidates.length)
  async function copyAll() {
    try {
      await navigator.clipboard.writeText(candidates.map(c => c.keyword).join('\n'))
      setFeedback('Đã sao chép')
    } catch { setFeedback('Không thể sao chép') }
    window.setTimeout(() => setFeedback(''), 2500)
  }
  return <Card className={styles.results} title={number(candidates.length) + ' gợi ý từ khóa'}
    actions={<Button variant="secondary" size={32} aria-live="polite" onClick={copyAll}>{feedback || 'Sao chép tất cả'}</Button>}>
    <Table className="stack-table" role="table" aria-label="Gợi ý từ khóa">
      <thead role="rowgroup"><tr role="row">
        <th role="columnheader">Từ khóa</th><th role="columnheader">Tìm kiếm/<br />tháng</th><th role="columnheader">Xu hướng</th><th role="columnheader">Giá thầu<br />(USD)</th><th role="columnheader">Cạnh<br />tranh</th><th role="columnheader">Thao tác</th>
      </tr></thead>
      <tbody role="rowgroup">{candidates.slice(first, last).map(c => <tr role="row" key={c.keyword}>
        <td role="cell"><strong>{c.keyword}</strong></td>
        <td role="cell"><span className="cell-label" aria-hidden>Tìm kiếm/tháng</span>{c.volume === null ? unknown : number(c.volume)}</td>
        <td role="cell"><span className="cell-label" aria-hidden>Xu hướng</span>{c.trend === null ? unknown : (c.trend > 0 ? '+' : '') + number(c.trend) + '%'}</td>
        <td role="cell"><span className="cell-label" aria-hidden>Giá thầu (USD)</span>{bid(c)}</td>
        <td role="cell"><span className="cell-label" aria-hidden>Cạnh tranh</span>{c.competition === null ? unknown : c.competition < 0.34 ? 'Thấp' : c.competition < 0.67 ? 'Trung bình' : 'Cao'}</td>
        <td role="cell" className="cell-action"><div className={styles.actions}>
          <CopyText text={c.keyword} label={c.keyword} />
          {write && <ButtonLink size={32} variant="secondary" prefetch={false}
            href={write + encodeURIComponent(c.keyword)}>Viết bài</ButtonLink>}
        </div></td>
      </tr>)}</tbody>
    </Table>
    {candidates.length > perPage && <div className={styles.pages}>
      <span className={styles.muted} aria-live="polite">{number(first + 1)}–{number(last)} / {number(candidates.length)}</span>
      <Button size={32} variant="secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Trước</Button>
      <Button size={32} variant="secondary" disabled={last === candidates.length} onClick={() => setPage(page + 1)}>Sau</Button>
    </div>}
  </Card>
}
