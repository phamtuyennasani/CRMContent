import { routes } from '@crm/core/mode'
import { Badge, ButtonLink, Card, Notice, PageHeader, StatTile, StatusBadge, Table, Topbar } from '@/components/ui'
import { ProviderBadge } from '@/components/providers/provider-status'
import { dateTime, number } from '@/components/providers/format'
import { LiveStatus } from '@/components/worker/live'
import { featureMetadata } from '@/server/session'
import { workerData, type WorkerData } from '@/server/worker'
import styles from './worker.module.css'

export const generateMetadata = featureMetadata('workers')

const stages = {
  draft: 'Đang viết nội dung', images: 'Đang tạo ảnh', outline: 'Đang lập dàn ý',
  research: 'Đang nghiên cứu', seo_check: 'Đang kiểm tra SEO', seo_repair: 'Đang chỉnh sửa SEO',
}

function ago(now: Date, at: Date) {
  const seconds = Math.max(0, Math.floor((now.getTime() - at.getTime()) / 1000))
  if (seconds < 60) return number(seconds) + ' giây'
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return number(minutes) + ' phút'
  return number(Math.floor(minutes / 60)) + ' giờ ' + number(minutes % 60) + ' phút'
}

// Bảng nhịp worker chỉ có mã định danh ngẫu nhiên, nên lấy 8 ký tự đầu làm tên ngắn.
const processName = (id: string) => 'worker-' + id.slice(0, 8)

function Processes({ title, data, now }: { title: string, data: WorkerData['writing'], now: Date }) {
  const { workers, limit, running, shared } = data
  const latest = workers[0]
  const signal = (at: Date) => ago(now, at) + ' trước'
  const threads = shared ? limit * workers.length : workers.reduce((sum, worker) => sum + worker.concurrency, 0)
  return (
    <Card title={title} actions={latest ? <StatusBadge status="success">Đang chạy</StatusBadge>
      : <StatusBadge status="error">Mất tín hiệu</StatusBadge>}>
      <div className={styles.tiles}>
        <StatTile label="Tiến trình" value={workers.length} />
        <StatTile label="Luồng" value={threads} />
        <StatTile label="Đang chạy" value={running} />
        <StatTile label="Tín hiệu" value={latest ? signal(latest.heartbeat_at) : 'Chưa có'} />
      </div>
      <div className={styles.processes}>
        {workers.map(worker => (
          <div key={worker.id}>
            <strong title={worker.id}>{processName(worker.id)}</strong>
            <span>{!shared && number(worker.active_tasks) + ' việc · '}tín hiệu {signal(worker.heartbeat_at)}</span>
          </div>
        ))}
      </div>
    </Card>
  )
}

function Counter({ count }: { count: number }) {
  return <Badge status={count ? 'attention' : 'neutral'}>{number(count)} bài</Badge>
}

export default async function Page() {
  const { now, writing, sending, queue, recovery, recoveryCount, late, lateCount } = await workerData()
  const article = (id: string) => routes.articles + '/' + encodeURIComponent(id)
  return (
    <>
      <div className={styles.bar}><Topbar items={[{ label: 'Bàn biên tập', href: '/' }, { label: 'Worker' }]} actions={<LiveStatus />} /></div>
      <PageHeader title="Worker" description="Các tiến trình chạy nền viết bài và gửi bài về website." />
      <div className={styles.grid}>
        {(!writing.workers.length || !sending.workers.length) && <div className={styles.full}>
          <Notice tone="error"><strong>Không nhận được tín hiệu worker{sending.workers.length ? ' viết' : ''}.</strong> Kiểm tra tiến trình worker để các việc đang chờ được xử lý.</Notice>
        </div>}
        <Processes title="Worker viết" data={writing} now={now} />
        <Processes title="Worker giao" data={sending} now={now} />
        <Card className={styles.queue} title="Hàng đợi theo nhà cung cấp AI">
          <Table className="stack-table" role="table" aria-label="Hàng đợi theo nhà cung cấp AI">
            <thead role="rowgroup"><tr role="row"><th role="columnheader">Nhà cung cấp</th><th role="columnheader">Đang chạy</th><th role="columnheader">Đang chờ</th><th role="columnheader">Đồng thời tối đa</th><th role="columnheader">Tình trạng</th></tr></thead>
            <tbody role="rowgroup">
              {queue.map(row => (
                <tr role="row" key={row.code}>
                  <td role="cell"><strong>{row.name}</strong></td><td role="cell"><span className="cell-label" aria-hidden>Đang chạy</span>{number(row.running)}</td><td role="cell"><span className="cell-label" aria-hidden>Đang chờ</span>{number(row.waiting)}</td>
                  <td role="cell"><span className="cell-label" aria-hidden>Tối đa cùng lúc</span>{number(row.limit)}</td><td role="cell" className="cell-action"><ProviderBadge status={row.status} /></td>
                </tr>
              ))}
              {!queue.length && <tr role="row"><td role="cell" colSpan={5}>Chưa có nhà cung cấp AI.</td></tr>}
            </tbody>
          </Table>
        </Card>
        <Card title="Bài chờ phục hồi" actions={<Counter count={recoveryCount} />}>
          {!recovery.length && <p className={styles.hint}>Không có bài chờ phục hồi.</p>}
          {recovery.map(item => (
            <div key={item.id} className={styles.task}>
              <div><strong>{item.keyword}</strong>
                <p>Worker dừng ở bước {item.writing_stage ? stages[item.writing_stage] : 'viết bài'}.
                  {item.lease_expires_at && ' Hết thời gian giữ việc lúc ' + dateTime(item.lease_expires_at) + '.'}</p>
              </div>
              <ButtonLink size={32} href={article(item.id)}>Mở bài viết</ButtonLink>
            </div>
          ))}
          {recoveryCount > recovery.length && <p className={styles.hint}>Hiển thị 5 bài chờ lâu nhất.</p>}
        </Card>
        <Card title="Lịch đã quá giờ" actions={<Counter count={lateCount} />}>
          {!late.length && <p className={styles.hint}>Không có lịch đã quá giờ.</p>}
          {late.map(item => (
            <div key={item.id} className={styles.task}>
              <div><strong>{item.keyword}</strong>
                {item.scheduled_at && <p>Hẹn {dateTime(item.scheduled_at)} · trễ {ago(now, item.scheduled_at)}</p>}
              </div>
              <ButtonLink variant="secondary" size={32} href={article(item.id)}>Mở bài viết</ButtonLink>
            </div>
          ))}
          {lateCount > late.length && <p className={styles.hint}>Hiển thị 5 bài trễ nhất.</p>}
        </Card>
      </div>
    </>
  )
}
