import { creditAmount, credits, number, parseDay } from './format'
import type { FieldErrors } from './forms'

// Kiểm tra form khách hàng và form gói dịch vụ ở trình duyệt, cùng quy tắc và lời nhắn với packages/core (customers, plan, accounts).
// Máy chủ vẫn kiểm lại; lỗi máy chủ được gán về đúng ô bằng customerField và packageField.

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const usernamePattern = /^[\w.@-]{3,100}$/
const integerPattern = /^(?:\d+|\d{1,3}(?:\.\d{3})+)$/
// Khớp articleLength trong core.
const lengthRange = { min: 600, max: 2500 }
// Khớp maxVnd trong core.
const maxVnd = 100_000_000_000

const range = (label: string, min: number, max: number) => `${label} phải là số nguyên từ ${number(min)} đến ${number(max)}.`

function integer(raw: string, label: string, min: number, max: number): { error: string } | { value: number } {
  if (!integerPattern.test(raw)) return { error: 'Chỉ nhập số nguyên, có thể dùng dấu chấm để tách hàng nghìn.' }
  const value = Number(raw.replaceAll('.', ''))
  return value < min || value > max ? { error: range(label, min, max) } : { value }
}

/** Ô "Khách phải trả" khi đăng ký gói. Đổi số nhập kiểu Việt Nam sang dạng máy chủ nhận. */
export function validatePrice(data: FormData): FieldErrors {
  const text = String(data.get('price') ?? '').trim()
  if (!text) return data.has('paid') ? { price: 'Nhập giá phải trả để ghi nhận đã trả đủ.' } : {}
  const parsed = integer(text, 'Giá phải trả', 0, maxVnd)
  if ('error' in parsed) return { price: parsed.error }
  data.set('price', String(parsed.value))
  return {}
}

export function validateCustomer(data: FormData, hasLogin: boolean): FieldErrors {
  const errors: FieldErrors = {}
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const access = text('access')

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

  if (access !== 'subscription' && data.has('images') && text('imageMonthly')) {
    const parsed = integer(text('imageMonthly'), 'Số ảnh mỗi tháng', 1, 1_000_000)
    if ('error' in parsed) errors.imageMonthly = parsed.error
  }

  if (data.has('price')) Object.assign(errors, validatePrice(data))

  if (access === 'unlimited') {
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
    if (bounds.start && bounds.end && bounds.end < bounds.start) errors.end = 'Ngày hết hạn phải sau ngày bắt đầu.'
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
  [/^Độ dài tối đa/, 'maxLength'],
  [/^Số ảnh mỗi tháng/, 'imageMonthly'],
  [/^Ngày hiệu lực/, 'start'],
  [/^Ngày hết hạn/, 'end'],
  [/^Chọn gói/, 'package'],
  [/^(?:Giá|Nhập giá) phải trả/, 'price'],
]

export const customerField = (message: string) => fields.find(([pattern]) => pattern.test(message))?.[1]

export function validatePackage(data: FormData): FieldErrors {
  const errors: FieldErrors = {}
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const credits = text('kind') === 'credits'
  const unit = credits ? 'Số Credit' : 'Số bài'
  if (!text('name')) errors.name = 'Nhập tên gói.'
  const check = (name: string, missing: string | null, label: string, min: number, max: number) => {
    if (!text(name)) {
      if (missing) errors[name] = missing
      return null
    }
    const parsed = integer(text(name), label, min, max)
    if ('value' in parsed) return parsed.value
    errors[name] = parsed.error
    return null
  }
  check('price', null, 'Giá gói', 0, maxVnd)
  check('days', 'Nhập số ngày.', 'Số ngày sử dụng', 1, 3_650)
  const max = credits ? 1_000_000_000 : 1_000_000
  const quantity = check('quantity', `Nhập ${credits ? 'số Credit' : 'số bài'}.`, `${unit} của gói`, 1, max)
  check('daily', null, `${unit} mỗi ngày`, 1, quantity ?? max)
  check('maxLength', null, 'Độ dài tối đa', lengthRange.min, lengthRange.max)
  if (credits) {
    check('value', 'Nhập giá bán 1 Credit.', 'Giá bán 1 Credit (đồng)', 1, 1_000_000)
    return errors
  }
  const images = check('images', 'Nhập số ảnh, hoặc 0.', 'Số ảnh của gói', 0, 1_000_000)
  if (!data.getAll('models').length) errors.models = 'Chọn ít nhất một model viết bài cho gói theo số bài.'
  if (images && !data.has('imageModels')) errors.imageModels = 'Chọn ít nhất một model tạo ảnh, hoặc nhập 0 ảnh.'
  return errors
}

const packageFields: [RegExp, string][] = [
  [/^(?:Nhập tên gói|Tên gói)/, 'name'],
  [/^Giá gói/, 'price'],
  [/^Số ngày sử dụng/, 'days'],
  [/^Số (?:Credit|bài) của gói/, 'quantity'],
  [/^Số (?:Credit|bài) mỗi ngày/, 'daily'],
  [/^Số ảnh của gói/, 'images'],
  [/^Giá bán 1 Credit/, 'value'],
  [/^Độ dài tối đa/, 'maxLength'],
  [/^(?:Chọn ít nhất một model tạo ảnh|Model không tồn tại hoặc không phải model tạo ảnh)/, 'imageModels'],
  [/^(?:Chọn ít nhất một model|Tối đa 100 model|Model không tồn tại)/, 'models'],
]
export const packageField = (message: string) => packageFields.find(([pattern]) => pattern.test(message))?.[1]

/** Form "Credit mua thêm". remaining: số Credit mua thêm chưa dùng, giới hạn khi trừ bớt. Đổi số nhập kiểu Việt Nam sang dạng máy chủ nhận. */
export function validateTopup(data: FormData, remaining: number): FieldErrors {
  const errors: FieldErrors = {}
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const subtract = text('kind') === 'subtract'
  const amount = creditAmount(text('credits'))
  if (!text('credits')) errors.credits = 'Nhập số Credit.'
  else if (amount === null) errors.credits = 'Nhập số dương, tối đa 2 chữ số sau dấu phẩy.'
  else if (amount <= 0 || amount > 100_000_000) errors.credits = 'Số Credit phải lớn hơn 0, tối đa 100.000.000.'
  else if (subtract && amount > remaining) errors.credits = `Khách chỉ còn ${credits(remaining)} Credit mua thêm.`
  else data.set('credits', String(amount))
  if (!text('amount')) errors.amount = 'Nhập số tiền, hoặc 0.'
  else {
    const parsed = integer(text('amount'), 'Số tiền', 0, maxVnd)
    if ('error' in parsed) errors.amount = parsed.error
    else data.set('amount', String(parsed.value))
  }
  if (subtract && !text('note')) errors.note = 'Nhập lý do trừ bớt.'
  return errors
}

const topupFields: [RegExp, string][] = [[/^Số Credit/, 'credits'], [/^Số tiền/, 'amount'], [/^Ghi chú/, 'note']]
export const topupField = (message: string) => topupFields.find(([pattern]) => pattern.test(message))?.[1]

/** Form "Thanh toán gói". paid: khách đã trả cho chu kỳ này. held: phần công ty đang giữ, tức đã trả trừ đã hoàn. */
export function validatePayment(data: FormData, paid: number, held = paid): FieldErrors {
  const errors: FieldErrors = {}
  const text = (name: string) => String(data.get(name) ?? '').trim()
  const receive = text('kind') === 'receive'
  const money = (name: string, label: string) => {
    if (!text(name)) return null
    const parsed = integer(text(name), label, 0, maxVnd)
    if ('error' in parsed) errors[name] = parsed.error
    else data.set(name, String(parsed.value))
    return 'value' in parsed ? parsed.value : null
  }
  const price = !receive ? null : money('price', 'Giá phải trả')
  const amount = money('amount', 'Số tiền')
  if (!text('amount')) errors.amount = receive ? 'Nhập số tiền, hoặc 0 nếu chỉ sửa giá.' : 'Nhập số tiền.'
  else if (!receive && amount === 0) errors.amount = 'Số tiền phải lớn hơn 0.'
  else if (!receive && amount !== null && amount > held) errors.amount = `Chỉ còn giữ ${number(held)} ₫ của khách.`
  if (receive && !errors.price) {
    if (!text('price')) errors.price = 'Nhập giá phải trả của chu kỳ này.'
    else if (price !== null && price < held) errors.price = `Không được thấp hơn ${number(held)} ₫ đang giữ của khách.`
    else if (price !== null && amount && paid + amount > price) errors.amount = `Khách chỉ còn phải trả ${number(Math.max(0, price - paid))} ₫.`
  }
  if (!text('paidOn')) errors.paidOn = 'Chọn ngày.'
  if (!receive && !text('note')) errors.note = 'Nhập lý do.'
  return errors
}

const paymentFields: [RegExp, string][] = [
  [/^(?:Giá phải trả|Nhập giá phải trả)/, 'price'], [/^Số tiền/, 'amount'], [/^Ngày nhận tiền/, 'paidOn'], [/^Ghi chú/, 'note'],
]
export const paymentField = (message: string) => paymentFields.find(([pattern]) => pattern.test(message))?.[1]
