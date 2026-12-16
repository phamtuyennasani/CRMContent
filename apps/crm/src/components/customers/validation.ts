import { number, parseDay } from './format'
import type { FieldErrors } from './forms'

// Kiểm tra form khách hàng ở trình duyệt, cùng quy tắc và lời nhắn với packages/core (customers, plan, accounts).
// Máy chủ vẫn kiểm lại; lỗi máy chủ được gán về đúng ô bằng customerField.

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const usernamePattern = /^[\w.@-]{3,100}$/
const integerPattern = /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/
// Khớp articleLength trong core.
const lengthRange = { min: 600, max: 2500 }

const range = (label: string, min: number, max: number) => `${label} phải là số nguyên từ ${number(min)} đến ${number(max)}.`

function integer(raw: string, label: string, min: number, max: number): { error: string } | { value: number } {
  if (!integerPattern.test(raw)) return { error: 'Chỉ nhập số nguyên, có thể dùng dấu chấm để tách hàng nghìn.' }
  const value = Number(raw.replaceAll('.', ''))
  return value < min || value > max ? { error: range(label, min, max) } : { value }
}

export function validateCustomer(data: FormData, hasLogin: boolean): FieldErrors {
  const errors: FieldErrors = {}
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const kind = text('plan')

  if (!text('name')) errors.name = 'Nhập tên khách hàng.'
  const email = text('email')
  if (email.length > 254) errors.email = 'Email quá dài.'
  else if (email && !emailPattern.test(email)) errors.email = 'Email không hợp lệ.'

  if (data.has('username')) {
    const username = text('username')
    if (!username) errors.username = 'Nhập tên đăng nhập.'
    else if (!usernamePattern.test(username)) errors.username = 'Tên đăng nhập dài 3–100 ký tự, chỉ gồm chữ không dấu, số và . _ @ -'
    // Không cắt khoảng trắng của mật khẩu: máy chủ cũng so nguyên văn.
    const password = String(data.get('password') ?? '')
    if (!password) {
      if (!hasLogin) errors.password = 'Nhập mật khẩu cho tài khoản đăng nhập.'
    } else if (password.length < 12) errors.password = 'Mật khẩu cần ít nhất 12 ký tự.'
    else if (password.length > 256) errors.password = 'Mật khẩu tối đa 256 ký tự.'
  }

  if (kind === 'credits' || kind === 'articles') {
    const credits = kind === 'credits'
    const unit = credits ? 'Credit' : 'Số bài'
    const noun = credits ? 'Credit' : 'số bài'
    const monthMax = credits ? 1_000_000_000 : 1_000_000
    let month = monthMax
    if (!text('month')) errors.month = `Nhập ${noun}/tháng.`
    else {
      const parsed = integer(text('month'), `${unit} mỗi tháng`, 1, monthMax)
      if ('error' in parsed) errors.month = parsed.error
      else month = parsed.value
    }
    if (!text('daily')) errors.daily = `Nhập ${noun}/ngày.`
    else {
      const parsed = integer(text('daily'), `${unit} mỗi ngày`, 1, month)
      if ('error' in parsed) errors.daily = parsed.error
    }
    if (credits) {
      if (!text('value')) errors.value = 'Nhập giá trị 1 Credit.'
      else {
        const parsed = integer(text('value'), 'Giá trị 1 Credit (đồng)', 1, 1_000_000)
        if ('error' in parsed) errors.value = parsed.error
      }
    }
    if (!credits && !data.getAll('models').length) errors.models = 'Chọn ít nhất một model cho gói theo số bài.'
  }

  if (data.has('images') && kind !== 'credits' && text('imageMonthly')) {
    const parsed = integer(text('imageMonthly'), 'Số ảnh mỗi tháng', 1, 1_000_000)
    if ('error' in parsed) errors.imageMonthly = parsed.error
  }

  if (kind !== 'own') {
    if (text('maxLength')) {
      const parsed = integer(text('maxLength'), 'Độ dài tối đa', lengthRange.min, lengthRange.max)
      if ('error' in parsed) errors.maxLength = parsed.error
    }
    // Máy chủ nhận ngày dạng yyyy-mm-dd.
    const bounds = { start: parseDay(text('start')), end: parseDay(text('end')) }
    for (const name of ['start', 'end'] as const) {
      if (text(name) && !bounds[name]) errors[name] = 'Nhập ngày theo dạng dd/mm/yyyy.'
      else data.set(name, bounds[name] ?? '')
    }
    if (bounds.start && bounds.end && bounds.end < bounds.start) errors.end = 'Ngày hết hạn phải sau ngày bắt đầu gói.'
  }
  return errors
}

const fields: [RegExp, string][] = [
  [/^(?:Nhập tên khách hàng|Tên tối đa)/, 'name'],
  [/^Email/, 'email'],
  [/^Số điện thoại/, 'phone'],
  [/^Ghi chú/, 'notes'],
  [/^Tên đăng nhập/, 'username'],
  [/^(?:Mật khẩu|Nhập mật khẩu)/, 'password'],
  [/^(?:Credit|Số bài) mỗi tháng/, 'month'],
  [/^(?:Credit|Số bài) mỗi ngày/, 'daily'],
  [/^Giá trị 1 Credit/, 'value'],
  [/^Độ dài tối đa/, 'maxLength'],
  [/^Số ảnh mỗi tháng/, 'imageMonthly'],
  [/^Ngày hiệu lực/, 'start'],
  [/^Ngày hết hạn/, 'end'],
  [/^(?:Chọn ít nhất một model|Tối đa 100 model|Model không tồn tại)/, 'models'],
]

export const customerField = (message: string) => fields.find(([pattern]) => pattern.test(message))?.[1]
