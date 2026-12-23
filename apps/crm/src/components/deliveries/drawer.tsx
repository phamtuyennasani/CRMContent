'use client'

import { useState } from 'react'
import { routes } from '@crm/core/mode'
import { ChevronLeft16, Refresh, X } from '@/components/icons'
import { Button, ButtonLink, Dialog, Drawer, Notice } from '@/components/ui'
import { dateTime, number } from '@/components/providers/format'
import { useOperation } from '@/components/providers/use-operation'
import panel from '@/components/providers/drawer.module.css'
import type { DeliveryDetail } from '@/server/deliveries'
import { changeDelivery } from '@/app/(app)/giao-bai/actions'
import styles from '@/app/(app)/giao-bai/deliveries.module.css'
import { canRetry, DeliveryBadge, eventName, nextAttempt } from './status'
import { useAppRouter } from '@/components/shell/navigation'

type Props = { item: DeliveryDetail, max: number, returnTo: string, retry: boolean }

export function DeliveryDrawer({ item, max, returnTo, retry }: Props) {
  const router = useAppRouter()
  const [action, setAction] = useState<'retry' | 'cancel' | null>(retry && canRetry(item) ? 'retry' : null)
  const { run, pending, error, clear } = useOperation()
  const cancelable = item.event === 'article.ready' && item.status === 'pending' && !item.attemptCount && !item.attempts.length
  const close = () => router.replace(returnTo, { scroll: false })
  const dismiss = () => { setAction(null); clear() }
  const ready = item.event === 'article.ready'
  const attempts = item.attempts
  return (
    <div className={panel.panel + ' ' + styles.drawer}>
      <Drawer open width={420} title={<><small>Lượt giao · {eventName(item)}</small>{item.keyword}</>}
        onClose={close} actions={<>
          <ButtonLink variant="secondary" href={routes.articles + '/' + encodeURIComponent(item.jobId)}>Mở bài viết</ButtonLink>
          {cancelable ? <Button variant="danger" onClick={() => setAction('cancel')}>Hủy lịch đăng</Button>
            : <Button variant="danger" disabled title="Chưa hỗ trợ xóa riêng lịch sử giao">Xóa lượt giao</Button>}
          <Button icon={<Refresh />} disabled={!canRetry(item)} onClick={() => setAction('retry')}>Gửi lại</Button>
        </>}>
        <div className={styles.content}>
          {item.errorMessage && <Notice tone="error">
            <strong>Lỗi gần nhất{item.httpStatus !== null && ' · HTTP ' + item.httpStatus}</strong>
            <p>{item.errorMessage}</p>
            {canRetry(item) && <p>Kiểm tra website và cấu hình webhook rồi bấm Gửi lại.</p>}
            {item.event === 'article.updated' && item.status === 'failed' && <p>Bài cũ trên website vẫn giữ nguyên. Sửa xong ở website thì mở bài viết và bấm Gửi bản cập nhật.</p>}
          </Notice>}
          <dl className={styles.meta}>
            <div><dt>Trạng thái</dt><dd><DeliveryBadge status={item.status} /></dd></div>
            <div><dt>Website</dt><dd>{item.siteDomain}</dd></div>
            <div><dt>Số lần gửi</dt><dd>{number(item.attemptCount)}/{number(max)}</dd></div>
            <div><dt>ID bài trên website</dt><dd>{item.idPost ?? item.targetIdPost ?? 'Chưa có'}</dd></div>
            {item.targetIdPost !== null && <div><dt>Cách gửi</dt><dd>Ghi đè bài đã có</dd></div>}
            {item.deliveredAt && <div><dt>Đã giao lúc</dt><dd>{dateTime(item.deliveredAt)}</dd></div>}
            <div><dt>Lần thử tiếp theo</dt><dd>{canRetry(item) ? 'Không còn, cần gửi tay' : nextAttempt(item, max)}</dd></div>
          </dl>
          <section className={styles.history}>
            <h3>Lịch sử gửi</h3>
            {!attempts.length && <p>Chưa có lần gửi nào.</p>}
            {attempts.map((attempt, index) => {
              const elapsed = attempt.finishedAt ? Math.max(0, attempt.finishedAt.getTime() - attempt.attemptedAt.getTime()) : null
              const duration = elapsed === null ? 'Đang gửi' : elapsed < 100 ? number(elapsed) + ' ms' : number(Math.round(elapsed / 100) / 10) + ' giây'
              const summary = <>
                  <span>Lần {number(attempts.length - index)} · {dateTime(attempt.attemptedAt)}</span>
                  <strong className={attempt.errorMessage ? styles.error : ''}>{attempt.httpStatus ?? '—'} · {duration}</strong>
              </>
              return attempt.errorMessage ? (
                <details key={attempt.id}>
                  <summary className={styles.attempt} title="Xem chi tiết lỗi">{summary}</summary>
                  <p>{attempt.errorMessage}</p>
                </details>
              ) : <div className={styles.attempt} key={attempt.id}>{summary}</div>
            })}
          </section>
          {canRetry(item) ? <Notice tone="warning">Gửi lại một bài đã giao có thể tạo bài trùng trên website. Hệ thống sẽ hỏi lại trước khi gửi.</Notice>
            : <p className={styles.help}>{cancelable ? 'Bạn có thể hủy lịch đăng trước khi hệ thống bắt đầu gửi bài.'
              : ready ? 'Chỉ có thể gửi lại khi giao bài bị lỗi.' : 'Không thể gửi lại thủ công lượt báo lỗi viết.'}</p>}
        </div>
      </Drawer>
      {action && <Dialog open width={420} dismissible={!pending} title={action === 'retry' ? 'Gửi lại bài viết' : 'Hủy lịch đăng'}
        onClose={dismiss} actions={<>
          <Button icon={<ChevronLeft16 />} variant="secondary" disabled={pending} onClick={dismiss}>Quay lại</Button>
          <Button icon={action === 'retry' ? <Refresh /> : <X />} loading={pending} variant={action === 'retry' ? 'primary' : 'danger'} onClick={() => {
            run(() => changeDelivery(item.id, action), () => {
              const separator = returnTo.includes('?') ? '&' : '?'
              router.replace(returnTo + separator + 'xong=' + (action === 'retry' ? 'gui' : 'huy'), { scroll: false })
            })
          }}>{action === 'retry' ? 'Gửi lại' : 'Hủy lịch đăng'}</Button>
        </>}>
        <div className="stack">
          <strong>{item.keyword}</strong>
          <p>{action === 'retry' ? 'Kiểm tra website trước khi gửi lại để tránh đăng bài trùng. Tiếp tục gửi tới ' + item.siteDomain + '?'
            : 'Hủy lịch đăng và xóa lượt giao chưa gửi? Bài viết vẫn được giữ lại.'}</p>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      </Dialog>}
    </div>
  )
}
