import Link from 'next/link'
import { Badge, Button, Card, EmptyState, Notice, StatusBadge, Table } from '@/components/ui'
import { delivery, number, stamp } from '@/components/articles/format'
import type { ArticleDetail } from '@/server/articles'
import styles from './detail.module.css'

type Props = { data: ArticleDetail }
const imageLabels = { removed: 'Đã bỏ', ready: 'Đã tạo', failed: 'Lỗi', queued: 'Chờ tạo', pending: 'Chờ tạo', generating: 'Đang tạo' }
const repairLabels = { applied: 'Đã sửa', kept_draft: 'Giữ bản nháp', not_needed: 'Không cần sửa', skipped: 'Bỏ qua' }
const safe = (url: string) => /^https?:\/\//i.test(url) ? url : undefined

export function Editorial({ data }: Props) {
  const { job, research, outline, seo, links, original } = data
  const repair = job.article?.seoRepairStatus
  return <div className={`stack ${styles.panels}`}>
    {job.generateImages && <Card title="Hình ảnh">
      <div className={styles.images}>{job.images.map(image => <section key={image.id}>
        {image.url && <figure>
          <img src={image.url} alt={image.alt} />
          {image.slot > 0 && (image.caption || image.alt) && <figcaption>{image.caption?.trim() || image.alt}</figcaption>}
        </figure>}
        <h3>{image.slot ? `Ảnh ${image.slot}` : 'Ảnh đại diện'}{image.slot > 0 && image.sectionIndex != null && ` · Phần ${image.sectionIndex}`}</h3>
        <Badge status={image.status === 'failed' ? 'error' : image.status === 'ready' ? 'success' : 'wait'}>{imageLabels[image.status]}</Badge>
        {image.errorMessage && <Notice tone="error">{image.errorMessage}</Notice>}
        <details><summary>Văn bản thay thế</summary>{image.alt}</details>
        <details><summary>Mô tả tạo ảnh</summary>{image.prompt}</details>
        {image.url && <a href={image.url} download={image.fileName ?? true}>Tải ảnh</a>}
      </section>)}</div>
      <Button disabled size={32}>Tạo lại ảnh</Button> Chưa hỗ trợ chỉnh sửa và tạo lại từng ảnh.
    </Card>}
    {seo ? <Card title={`Kiểm tra SEO · ${seo.score}/100`} description={
      `${seo.passed}/${seo.applicable} tiêu chí đạt · ${number(seo.metrics.words)} từ · Tiêu đề ${seo.metrics.titleCharacters} ký tự · Mô tả ${seo.metrics.metaDescriptionCharacters} ký tự · Mật độ từ khóa ${number(seo.metrics.keywordDensity)}%`
    }>
      {repair && <p>Tự sửa SEO · {repairLabels[repair as keyof typeof repairLabels] ?? repair}</p>}
      {seo.findings.map(f => <div className={styles.finding} key={f.key}>
        {!f.applicable ? <Badge>Chưa áp dụng</Badge> : f.advisory ? <Badge>Tham khảo</Badge> :
          f.passed ? <StatusBadge status="success">Đạt</StatusBadge> : <StatusBadge status="attention">Cần xem lại</StatusBadge>}
        <div><strong>{f.label}</strong><p>{f.message}</p></div>
      </div>)}
    </Card> : <EmptyState title="Chưa có kết quả SEO" />}
    {outline && <Card title="Dàn ý">
      <h3>{outline.title}</h3><p>{outline.searchIntent} · {outline.audience} · {outline.angle}</p>
      {outline.questions?.map(q => <p key={q}>{q}</p>)}
      {outline.sections?.map((section, i) => <section key={i}><h3>{section.heading} · {number(section.estimatedWords)} từ</h3>
        <p>{section.purpose}</p>{section.subheadings?.join(' · ')}</section>)}
    </Card>}
    <Card title="Nguồn nghiên cứu" description={research?.query}>
      {research?.sources?.length ? research.sources.map((s, i) =>
        <section key={i}><a href={safe(s.url)} target="_blank" rel="noreferrer">{s.title}</a><p>{s.snippet}</p></section>)
        : <p>{research?.status === 'disabled' ? 'Không dùng tìm kiếm web.' : 'Chưa có nguồn nghiên cứu.'}</p>}
      {research?.checkedAt && <small>Tra cứu lúc {stamp(new Date(research.checkedAt))}</small>}
    </Card>
    {links && <Card title="Liên kết nội bộ" description={`${links.candidates} ứng viên · ${links.used.length} đã dùng`}>
      {links.used.map(url => <p key={url}><a href={safe(url)}>{url}</a></p>)}
    </Card>}
    {original && <Card title="Bản gốc để dịch"><div className={styles.translation}>
      <article dangerouslySetInnerHTML={{ __html: original }} /><article dangerouslySetInnerHTML={{ __html: data.html }} />
    </div></Card>}
  </div>
}

export function DeliveryLog({ data }: Props) {
  if (!data.deliveries.length) {
    const { job } = data
    const waiting = ['scheduled', 'queued', 'writing'].includes(job.status)
    return <div className="stack">
      {waiting && <Card title="Tự gửi về website" description="Chưa hỗ trợ thay đổi chế độ tự gửi sau khi tạo yêu cầu."
        actions={<Button size={32} disabled>{job.autoDeliver && !job.publicationCanceled ? 'Đang bật' : 'Đang tắt'}</Button>} />}
      <EmptyState title="Chưa có lượt giao" description={job.publicationCanceled ? 'Đã hủy lịch đăng.' : 'Bài chưa được gửi về website.'} />
    </div>
  }
  return <div className="stack">{data.deliveries.map(d => <Card key={d.id} title={d.event === 'article.ready' ? 'Bài đã viết' : 'Báo lỗi viết'}
    description={[number(d.attemptCount) + ' lần gửi', d.httpStatus && 'HTTP ' + d.httpStatus, d.idPost != null && 'ID bài ' + d.idPost,
      d.deliveredAt && 'Đã giao ' + stamp(d.deliveredAt), d.nextAttemptAt && 'Thử lại ' + stamp(d.nextAttemptAt)].filter(Boolean).join(' · ')}
    actions={<StatusBadge status={delivery[d.status][0]}>{delivery[d.status][1]}</StatusBadge>}>
    {d.errorMessage && <Notice tone="error">{d.errorMessage}</Notice>}
    {!!d.attempts.length && <Table>
      <thead><tr><th>Thời điểm</th><th>Phản hồi</th><th>HTTP</th><th>ID bài</th><th>Lỗi</th></tr></thead>
      <tbody>{d.attempts.map(a => <tr key={a.id}><td>{stamp(a.attemptedAt)}</td><td>{stamp(a.finishedAt)}</td>
        <td>{a.httpStatus ?? '—'}</td><td>{a.idPost ?? '—'}</td><td>{a.errorMessage || '—'}</td></tr>)}</tbody>
    </Table>}
  </Card>)}</div>
}

export function Technical({ data, pricing }: Props & { pricing: boolean }) {
  const { job, row, calls } = data
  const fields = {
    'Mã yêu cầu': job.id, 'Mã website': job.siteId, Website: row.domain, 'Khách hàng': row.customer,
    Model: job.modelCode, 'Nguồn key': job.keyMode === 'own' ? 'Key riêng' : 'Hệ thống', 'Từ khóa': job.keyword,
    'Giọng văn': job.tone, 'Phong cách': job.style, 'Độ dài': number(job.targetWords), 'Hướng dẫn': job.instructions,
    'Tạo lúc': stamp(job.createdAt), 'Bắt đầu': stamp(row.started_at), 'Hoàn tất': stamp(job.completedAt), 'Giờ hẹn': stamp(job.scheduledAt),
  }
  const labels = { draft: 'Viết', image: 'Tạo ảnh', outline: 'Dàn ý', seo_repair: 'Sửa SEO', keyword: 'Từ khóa' }
  const statuses = { running: 'Đang chạy', succeeded: 'Thành công', failed: 'Lỗi', abandoned: 'Đã dừng' }
  return <div className={`stack ${styles.panels}`}>
    <Card title="Yêu cầu gốc">
      {Object.entries(fields).map(([key, val]) => val && <div key={key}><strong>{key}</strong> · {val}</div>)}
      {row.translation_of_job_id && <Link href={'/bai-viet/' + row.translation_of_job_id}>Bài nguồn</Link>}
    </Card>
    <Card title="Lần gọi AI" actions={pricing && calls.length > 0 && (data.cost === null ? 'Chi phí chưa xác định' : number(Math.round(Number(data.cost))) + ' ₫')}>
      {!calls.length ? 'Chưa có lần gọi AI.' : <Table>
        <thead><tr><th>Bước</th><th>Model</th><th>Trạng thái</th><th>Gọi lúc</th><th>Hoàn tất</th><th>Token vào / ra</th>{pricing && <th>Chi phí</th>}</tr></thead>
        <tbody>{calls.map((c, i) => <tr key={i}><td>{labels[c.stage]}</td><td>{c.model_code}</td>
          <td>{statuses[c.status]} {c.error_message}</td><td>{stamp(c.requested_at)}</td><td>{stamp(c.finished_at)}</td>
          <td>{c.input_tokens == null ? '—' : number(c.input_tokens)} / {c.output_tokens == null ? '—' : number(c.output_tokens)}</td>
          {pricing && <td>{c.amount != null ? number(Number(c.amount)) + ' ₫' : '—'} · {c.cost_source ?? 'Chưa có giá'}</td>}</tr>)}</tbody>
      </Table>}
    </Card>
    <Card><details><summary>Dữ liệu JSON</summary><pre>{JSON.stringify({ job, calls }, null, 2)}</pre></details></Card>
  </div>
}
