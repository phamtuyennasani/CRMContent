import type { DeliveryStatus } from '@crm/core'
import { Badge, StatusBadge } from '@/components/ui'
import type { DeliveryRow } from '@/server/deliveries'
import { dateTime } from '@/components/providers/format'
import styles from '@/app/(app)/giao-bai/deliveries.module.css'

export const events = { 'article.ready': 'Bài đã viết', 'article.failed': 'Báo lỗi viết', 'article.updated': 'Bản cập nhật' }
/** Lượt giao đầu tiên của bản làm mới ghi đè bài cũ trên website, không tạo bài mới. */
export const eventName = (item: { event: keyof typeof events, targetIdPost: string | number | null }) =>
  item.event === 'article.ready' && item.targetIdPost !== null ? 'Bài làm mới' : events[item.event]
export const statuses = { pending: 'Chờ giao', sending: 'Đang giao', failed: 'Lỗi giao', delivered: 'Đã giao' }
const tones = { pending: 'wait', sending: 'running', failed: 'error', delivered: 'success' } as const

export function DeliveryBadge({ status }: { status: DeliveryStatus }) {
  if (status === 'failed') return <Badge status="error">! Lỗi giao</Badge>
  return <StatusBadge status={tones[status]}>{statuses[status]}</StatusBadge>
}

export const canRetry = (item: DeliveryRow) => item.event === 'article.ready' && item.status === 'failed'

export function nextAttempt(item: DeliveryRow, max: number) {
  if (item.status === 'failed') return item.attemptCount >= max ? 'Hết lượt tự gửi' : item.errorMessage ?? 'Đã dừng gửi'
  if (item.status === 'pending' && item.nextAttemptAt) return dateTime(item.nextAttemptAt)
  return '—'
}

// Ngày và giờ nằm trên hai dòng riêng, mỗi phần không bị ngắt giữa chừng.
export function DateStack({ date }: { date: Date }) {
  const [day, time] = dateTime(date).split(' ')
  return <time dateTime={date.toISOString()} className={styles.stamp}><span>{day}</span><span>{time}</span></time>
}

export function NextAttempt({ item, max }: { item: DeliveryRow, max: number }) {
  if (item.status === 'pending' && item.nextAttemptAt) return <DateStack date={item.nextAttemptAt} />
  const text = nextAttempt(item, max)
  if (item.status !== 'failed') return <span className={styles.muted}>{text}</span>
  return <span className={item.attemptCount >= max ? styles.exhausted : styles.attention}>{text}</span>
}
