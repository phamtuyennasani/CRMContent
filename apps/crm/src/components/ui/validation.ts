import type { InvalidEvent } from 'react'

// Các ô ẩn chỉ gửi giá trị và kiểm tra required. Đưa focus về ô nhập thật,
// không để nhiều trường bắt buộc giành focus khi gửi cùng một biểu mẫu.
export function focusInvalidControl(event: InvalidEvent<HTMLInputElement>, focus: () => void) {
  event.preventDefault()
  const input = event.currentTarget
  const first = input.form && Array.from(input.form.elements).find(field =>
    field.matches('input:invalid, select:invalid, textarea:invalid'))
  if (!first || first === input) focus()
}
