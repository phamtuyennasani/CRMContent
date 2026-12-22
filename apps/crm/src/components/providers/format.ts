import type { PriceVersion } from '@crm/core'

const timeZone = 'Asia/Ho_Chi_Minh'
const day = new Intl.DateTimeFormat('vi-VN', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' })
const clock = new Intl.DateTimeFormat('vi-VN', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

export const number = (value: number) => value.toLocaleString('vi-VN', { maximumFractionDigits: 8 })
export const dateTime = (value: Date) => day.format(value) + ' ' + clock.format(value)
export const localInput = (value: Date) => day.format(value).split('/').reverse().join('-') + 'T' + clock.format(value)
export const priceDate = (value: Date) => clock.format(value) === '00:00' ? day.format(value) : dateTime(value)

export function money(price: PriceVersion, amount: string | null) {
  if (amount === null) return '—'
  const vnd = Number(amount) * (price.currency === 'USD' ? Number(price.usdToVnd) : 1)
  return number(vnd) + ' ₫'
}

/** Giá Credit của model: cho 1 triệu token hoặc cho 1 ảnh. */
export const creditPrice = (purpose: 'text' | 'image', price: string) =>
  `${number(Number(price))} Credit / ${purpose === 'image' ? 'ảnh' : '1M token'}`

// Dùng dấu chấm phân nhóm hàng nghìn và dấu phẩy cho phần thập phân.
export function decimal(value: string) {
  const text = value.trim()
  if (/^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(text)) return text.replaceAll('.', '').replace(',', '.')
  return text.replace(',', '.')
}
