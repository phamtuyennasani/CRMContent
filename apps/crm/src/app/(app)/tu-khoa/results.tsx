import { keywordLanguages, keywordMarkets, type KeywordAnalysis } from '@crm/core'
import { number, stamp } from '@/components/articles/format'
import { SparklesBold } from '@/components/icons'
import { Badge, ButtonLink, Card, EmptyState, Notice, StatusBadge, type Status } from '@/components/ui'
import { CancelButton, Suggestions } from './suggestions'
import styles from './keywords.module.css'

const statuses: Record<KeywordAnalysis['status'], [Status, string]> = {
  queued: ['wait', 'Chờ xử lý'], running: ['running', 'Đang chạy'], ready: ['success', 'Hoàn tất'],
  partial: ['attention', 'Có một phần'], canceled: ['neutral', 'Đã hủy'], failed: ['error', 'Lỗi'],
}

export function AnalysisStatus({ status }: { status: KeywordAnalysis['status'] }) {
  const [tone, label] = statuses[status]
  return <StatusBadge status={tone}>{label}</StatusBadge>
}

export function Results({ row, workerOnline }: { row: KeywordAnalysis, workerOnline: boolean }) {
  const { input, status, result, topics, fees } = row
  const active = status === 'queued' || status === 'running'
  const canWrite = status === 'ready' || status === 'partial'
  const params = new URLSearchParams({ site: input.siteId, locale: input.locale })
  if (canWrite) params.set('analysis', row.id)
  const write = '/bai-viet/moi?' + params + '&keyword='
  const candidates = result?.candidates ?? []
  const missing = candidates.filter(c => c.volume === null).length
  return <div className={styles.output + ' stack'} id="ket-qua">
    <Card className={styles.summary} aria-live="polite">
      <AnalysisStatus status={status} />
      <strong>{input.seed}</strong>
      <span className={styles.muted}>{row.domain} · {keywordMarkets[input.country].name} · {keywordLanguages[input.locale].name} · {stamp(row.created_at)}</span>
      <span className={styles.fees}>{row.source_cost === 'free' ? 'Phí nguồn 0 ₫' : 'Gói Keyword Tool Pro'}
        {' · Phí AI '}{fees?.pending ? 'chưa xác định' : fees && fees.total > 0 && fees.total < 1 ? 'dưới 1 ₫' : number(fees?.total ?? 0) + ' ₫'}</span>
    </Card>
    {active && <Card className={styles.progress}>
      <div role="status">
        <strong>{row.stage === 'ai' ? status === 'queued' ? 'Đang chờ model AI' : 'Đang nhờ AI lọc chủ đề'
          : status === 'queued' ? 'Đang chờ worker' : 'Đang lấy gợi ý'}</strong>
        <p className={styles.muted}>{workerOnline ? 'Bạn có thể rời trang và mở lại trong Lượt gần đây.' : 'Worker chưa kết nối. Hệ thống sẽ tiếp tục khi worker hoạt động.'}</p>
        {row.ai_called === 1 && <p className={styles.muted}>Yêu cầu AI đã gửi có thể phát sinh phí kể cả khi hủy.</p>}
      </div>
      <CancelButton id={row.id} />
    </Card>}
    {row.error_message && <Notice tone={status === 'failed' ? 'error' : 'warning'}>{row.error_message}</Notice>}
    {row.ai_note && <Notice tone="warning">{row.ai_note}</Notice>}
    {result?.warnings.map(warning => <Notice tone="warning" key={warning}>{warning}</Notice>)}
    {candidates.length > 0 && <Notice tone={missing ? 'warning' : 'info'}>
      <strong>Số liệu chỉ để tham khảo.</strong>{' '}
      {missing > 0 && number(missing) + '/' + number(candidates.length) + ' từ khóa chưa có lượng tìm kiếm. '}
      Ô ghi “Chưa có” khi nguồn chưa cung cấp số liệu.
    </Notice>}
    {topics.length > 0 && <section className={styles.topics}>
      <h2 className={styles.heading}><SparklesBold />Chủ đề AI đề xuất</h2>
      <div className={styles.cards}>
        {topics.map(topic => <Card className={styles.topic} key={topic.keyword}>
          <div className={styles.tags}><Badge status="running">{topic.intent}</Badge><Badge>{topic.keyword}</Badge></div>
          <h3>{topic.title}</h3>
          <p><strong>Lý do chọn</strong> · {topic.reason}</p>
          <p><strong>Góc viết</strong> · {topic.angle}</p>
          {topic.related.length > 0 && <div className={styles.tags}>{topic.related.map(k => <Badge key={k}>{k}</Badge>)}</div>}
          <ButtonLink href={write + encodeURIComponent(topic.keyword)} size={32} prefetch={false}>Dùng để viết bài</ButtonLink>
        </Card>)}
      </div>
    </section>}
    {candidates.length > 0 ? <Suggestions candidates={candidates} write={active ? '' : write} /> :
      canWrite && <EmptyState title="Chưa có gợi ý phù hợp" description="Thử chủ đề rộng hơn hoặc chọn thêm dạng gợi ý. Lượt này không tính vào hạn mức." />}
  </div>
}
