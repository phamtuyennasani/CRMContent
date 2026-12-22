import type { PackageContent, Plan } from '@crm/core'

export type Query = Record<string, string | string[] | undefined>
export const param = (value: Query[string]) => typeof value === 'string' ? value : ''
export const pageNumber = (query: Query) => Math.max(1, Math.min(100000, parseInt(param(query.trang), 10) || 1))
/** Số Credit chính xác tới 2 chữ số lẻ, dùng cho từng khoản trừ hoặc giữ. */
export const credits = (value: number | string) => Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 2 })

/** Số Credit nhập tay: "1.250,5" hoặc "1250,5", tối đa 2 chữ số lẻ. null nếu sai dạng. */
export function creditAmount(text: string) {
  const value = text.trim()
  return /^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(value) ? Number(value.replaceAll('.', '').replace(',', '.')) : null
}

// Số lượng: tối đa 1 chữ số thập phân. Giá trị nhỏ hơn 0,05 vẫn giữ 2 chữ số để không hiện thành 0.
export function number(value: number | string) {
  const amount = Number(value)
  const tiny = amount !== 0 && Math.round(amount * 10) === 0
  return amount.toLocaleString('vi-VN', { maximumFractionDigits: tiny ? 2 : 1 })
}
// Số dư hiển thị lớn (thẻ hạn mức, danh sách): như số dư ở menu và form viết bài, từ 10 trở lên chỉ hiện số nguyên.
// Còn lại làm tròn xuống, đã dùng/đang giữ làm tròn lên để không báo thừa hạn mức. Sổ hạn mức hiện đủ 2 chữ số thập phân.
export { credit as balance } from '@/components/articles/format'
// Số tiền đồng làm tròn về số nguyên.
export const vnd = (value: number | string) => `${Math.round(Number(value)).toLocaleString('vi-VN')} ₫`
// Chi phí USD của từng lần gọi AI thường rất nhỏ, giữ tối đa 6 chữ số thập phân.
export const usd = (value: number | string) => Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 6 })
export const unit = (kind: Plan['kind'] | 'images') => kind === 'credits' ? 'Credit' : kind === 'images' ? 'ảnh' : 'bài'
/** "1.000 Credit" hoặc "30 bài · 50 ảnh". */
export const packageQuota = (content: Pick<PackageContent, 'kind' | 'quantity'> & { imageLimit?: number | null }) => [
  `${number(content.quantity)} ${unit(content.kind)}`,
  content.kind === 'articles' && (content.imageLimit === null ? 'không giới hạn ảnh' : content.imageLimit ? `${number(content.imageLimit)} ảnh` : 'không tạo ảnh'),
].filter(Boolean).join(' · ')
export const day = (iso: string) => iso.split('-').reverse().join('/')

// Ngày nhập tay dạng dd/mm/yyyy (nhận cả d/m/yyyy, dấu . hoặc -). Trả về yyyy-mm-dd, hoặc null nếu không phải ngày có thật.
export function parseDay(text: string) {
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(text.trim())
  if (!match) return null
  const [dd, mm, yyyy] = [Number(match[1]), Number(match[2]), Number(match[3])]
  const check = new Date(Date.UTC(yyyy, mm - 1, dd))
  if (check.getUTCFullYear() !== yyyy || check.getUTCMonth() !== mm - 1 || check.getUTCDate() !== dd) return null
  return `${String(yyyy).padStart(4, '0')}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
}

const zone = 'Asia/Ho_Chi_Minh'
export const date = (value: Date) => value.toLocaleDateString('vi-VN', {
  timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric',
})
export const time = (value: Date) => value.toLocaleTimeString('vi-VN', {
  timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export const dateTime = (value: Date) => `${date(value)} ${time(value)}`

// Hạn cuối trong core là mốc loại trừ. Trên form hiển thị ngày cuối được sử dụng.
export function lastDay(end: Date) {
  return new Date(end.getTime() - 1)
}

/** Số ngày còn lại, làm tròn lên: còn 3 giờ vẫn là 1 ngày. */
export const daysLeft = (end: Date, now = new Date()) => Math.max(0, Math.ceil((end.getTime() - now.getTime()) / 86_400_000))

/** Việc xảy ra khi gói tới ngày cuối, viết liền trước ngày đó. */
export const ending = (plan: Plan) => 'autoRenew' in plan && plan.autoRenew ? 'tự gia hạn' : 'hết hạn'

export function validity(plan: Plan) {
  if (plan.kind === 'none') return 'Chưa đăng ký gói'
  if (plan.kind === 'articles' || plan.kind === 'credits') return `${dateTime(plan.startsAt)} – ${dateTime(plan.endsAt)}`
  if (plan.kind === 'own' || (!plan.startsAt && !plan.endsAt)) return 'Không giới hạn'
  if (!plan.endsAt) return `Từ ${date(plan.startsAt!)}`
  const end = date(lastDay(plan.endsAt))
  if (!plan.startsAt) return `Đến ${end}`
  const start = date(plan.startsAt)
  return `${start.slice(-4) === end.slice(-4) ? start.slice(0, 5) : start} – ${end}`
}

export function queryUrl(path: string, values: Record<string, string | number>) {
  const params = new URLSearchParams()
  for (const [name, value] of Object.entries(values)) if (value) params.set(name, String(value))
  return params.size ? `${path}?${params}` : path
}
