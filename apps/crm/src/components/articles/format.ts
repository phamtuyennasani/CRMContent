import type { DeliveryStatus, JobStatus } from '@crm/core'
import type { Status } from '@/components/ui'
import type { Progress, ProgressQuota } from '@/server/progress'

export type Params = Record<string, string | string[] | undefined>
export const value = (input: Params[string]) => (Array.isArray(input) ? input[0] : input)?.trim() ?? ''
export const number = (n: number) => n.toLocaleString('vi-VN')
// Credit có thể lẻ: từ 10 trở lên chỉ hiện số nguyên. Phần còn lại làm tròn xuống, đã dùng/đang giữ làm tròn lên để không báo thừa hạn mức.
export function credit(n: number, round: 'down' | 'up' | 'nearest' = 'nearest') {
  if (Math.abs(n) < 10) return number(n)
  return number(round === 'down' ? Math.floor(n + 1e-9) : round === 'up' ? Math.ceil(n - 1e-9) : Math.round(n))
}
export const shortId = (id: string) => '#' + id.slice(0, 6).toUpperCase()
export const dayMs = 86_400_000
export const weekdays = ['Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy', 'Chủ Nhật']

export function isDay(day: string) {
  return /^(19|20)\d\d-\d\d-\d\d$/.test(day) && Number.isFinite(Date.parse(day))
    && new Date(day).toISOString().slice(0, 10) === day
}
export const shiftDay = (day: string, days: number) => new Date(Date.parse(day) + days * dayMs).toISOString().slice(0, 10)
export const dateLabel = (day: string) => day.split('-').reverse().join('/')
export const fullDay = (day: string) => weekdays[(new Date(day).getUTCDay() + 6) % 7] + ', ' + dateLabel(day)
export const date = (at: Date) => dateLabel(new Date(at.getTime() + 25_200_000).toISOString().slice(0, 10))
export const time = (at: Date) => new Date(at.getTime() + 25_200_000).toISOString().slice(11, 16)
export const stamp = (at: Date | null) => at ? date(at) + ' ' + time(at) : '—'

export function elapsed(start: Date | null, now: Date) {
  if (!start) return '—'
  const seconds = Math.max(0, Math.floor((now.getTime() - start.getTime()) / 1000))
  return `${number(Math.floor(seconds / 60))} phút ${String(seconds % 60).padStart(2, '0')} giây`
}

export function href(path: string, params: Params, updates: Params = {}) {
  const query = new URLSearchParams()
  for (const [key, val] of Object.entries({ ...params, ...updates })) {
    for (const part of Array.isArray(val) ? val : [val]) if (part) query.append(key, part)
  }
  return query.size ? path + '?' + query : path
}

const names: Record<string, string> = {
  vi: 'Tiếng Việt', en: 'English', ja: '日本語', zh: '中文', ko: '한국어', fr: 'Français', de: 'Deutsch', es: 'Español',
  th: 'ไทย', 'zh-CN': 'Tiếng Trung giản thể', lo: 'Tiếng Lào', km: 'Tiếng Khmer', ru: 'Tiếng Nga',
}
export const language = (code: string) => names[code] ?? code
export function source(job: { mode: string, is_translation: number, retry_of_job_id: string | null, refresh?: number | null }) {
  if (job.is_translation) return 'Bản dịch'
  // Làm mới bài đã đăng: cũng là một lần viết lại, nhưng gửi đè lên bài cũ trên website.
  if (Number(job.refresh) === 1) return 'Làm mới'
  if (job.retry_of_job_id || job.mode === 'rewrite') return 'Viết lại'
  return job.mode === 'scheduled' ? 'Lên lịch' : 'Viết ngay'
}

export const stages: Record<string, [number, string]> = {
  research: [1, 'Đang nghiên cứu'], outline: [2, 'Đang lập dàn ý'], draft: [3, 'Đang viết nội dung'],
  seo_check: [4, 'Đang chấm SEO'], seo_repair: [4, 'Đang sửa SEO'], images: [5, 'Đang tạo ảnh'],
}
type State = [Status, string]
export const writing: Record<JobStatus, State> = {
  scheduled: ['wait', 'Chờ đến lịch'], queued: ['wait', 'Chờ viết'], writing: ['running', 'Đang viết'],
  ready: ['success', 'Đã viết'], failed: ['error', 'Lỗi viết'], canceled: ['neutral', 'Đã hủy'],
}
export const delivery: Record<DeliveryStatus, State> = {
  pending: ['wait', 'Chờ giao'], sending: ['running', 'Đang giao'],
  delivered: ['success', 'Đã giao'], failed: ['error', 'Lỗi giao'],
}

// Bài đang viết nhưng hết lease: worker đã dừng, chờ cơ chế phục hồi (cùng điều kiện với `recovery` ở server/articles.ts).
export const stalled = (job: { status: JobStatus, lease_expires_at: Date | null }, now: Date) =>
  job.status === 'writing' && job.lease_expires_at != null && job.lease_expires_at.getTime() <= now.getTime()

export function writeState(job: { status: JobStatus, writing_stage: string | null, lease_expires_at: Date | null, cancel_requested_at?: Date | null }, now: Date): State {
  if (job.status === 'writing' && job.cancel_requested_at) return ['wait', 'Đang dừng']
  if (stalled(job, now)) return ['attention', 'Chờ phục hồi']
  const stage = stages[job.writing_stage ?? '']
  return job.status === 'writing' && stage ? ['running', stage[1]] : writing[job.status]
}
export function sendState(job: { needsReview?: boolean, delivery: DeliveryStatus | null, publication_canceled_at: Date | boolean | null, delivery_history_removed_at?: Date | boolean | null }): State {
  if (job.publication_canceled_at) return ['neutral', 'Đã hủy đăng']
  if (job.delivery_history_removed_at) return ['neutral', 'Đã xóa lịch sử giao']
  if (!job.delivery && job.needsReview) return ['attention', 'Cần duyệt']
  return job.delivery ? delivery[job.delivery] : ['neutral', 'Chưa gửi']
}

export function deliveryDescription(data: Pick<Progress, 'delivery' | 'autoDeliver' | 'publicationCanceled' | 'deliveryHistoryRemoved' | 'reviewRequired'>) {
  if (data.publicationCanceled) return 'Đã hủy lịch đăng bài.'
  if (data.deliveryHistoryRemoved) return 'Lịch sử giao bài đã được xóa.'
  if (!data.delivery && data.reviewRequired) return 'Bài đang được giữ trong CRM. Mở Biên tập để kiểm tra căn cứ trước khi gửi.'
  switch (data.delivery) {
    case 'pending': return 'Bài đang chờ gửi về website.'
    case 'sending': return 'Đang gửi bài về website.'
    case 'delivered': return 'Đã giao bài cho website.'
    case 'failed': return 'Giao bài thất bại. Mở chi tiết để kiểm tra trước khi gửi lại.'
    default: return data.autoDeliver ? 'Đã bật tự gửi nhưng chưa có lượt giao. Mở chi tiết để kiểm tra.' : 'Bài giữ trong CRM. Bấm Gửi bài khi muốn đăng.'
  }
}

function chargeText(quota: ProgressQuota) {
  const amount = (n: number) => quota.unit === 'credits' ? credit(n, 'up') + ' Credit' : number(n) + (quota.unit === 'images' ? ' ảnh' : ' bài')
  if (quota.status === 'reserved') return (quota.pending ? 'Chờ đối soát ' : 'Đang giữ ') + amount(quota.held)
  if (quota.status === 'released') return 'Đã hoàn ' + amount(quota.held)
  return 'Đã trừ ' + amount(quota.used ?? 0)
}

export function quotaText(data: Pick<Progress, 'ownKey' | 'ownImages' | 'quota' | 'imageQuota'>) {
  const parts = [
    data.ownKey && 'Viết bằng key riêng',
    data.ownImages && 'Ảnh bằng key riêng',
    data.quota && chargeText(data.quota) + (data.ownKey ? ' cho ảnh' : ''),
    data.imageQuota && chargeText(data.imageQuota),
    !data.quota && !data.imageQuota && 'Không giữ hạn mức',
  ]
  return parts.filter(Boolean).join(' · ')
}

export function stopRefund(data: Pick<Progress, 'quota' | 'imageQuota' | 'status'>) {
  if (!data.quota && !data.imageQuota) return ''
  if (data.status === 'writing' && data.quota?.unit === 'credits') return 'Chỉ trừ Credit cho phần AI đã chạy. Phần chưa dùng sẽ được hoàn lại.'
  return 'Hạn mức chưa dùng sẽ được hoàn lại.'
}
