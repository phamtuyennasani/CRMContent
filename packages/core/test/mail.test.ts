import { expect, test } from 'vitest'
import { renderOtpEmail } from '../src/mail.ts'

const code = '01234567'
const token = 'a-_'.repeat(14) + 'Z'

test.each(['https://crm.example.test', 'http://localhost:3000'])('thư đặt lại mật khẩu có mã và liên kết dùng một lần tại %s', origin => {
  const resetUrl = `${origin}/dat-lai-mat-khau#token=${token}`
  const mail = renderOtpEmail({ purpose: 'password_reset', code, resetUrl })
  expect(mail.subject).toContain('Đặt lại mật khẩu')
  expect(mail.subject).not.toContain(code)
  expect(mail.subject).not.toContain(token)
  for (const body of [mail.text, mail.html]) {
    expect(body).toContain(code)
    expect(body).toContain(resetUrl)
    expect(body).toContain('10 phút')
    expect(body).toContain('một lần')
    expect(body).toContain('bỏ qua thư này')
  }
  expect(mail.html).toContain(`href="${resetUrl}"`)
  expect(mail.html).toContain(`>${resetUrl}</p>`)
  expect(mail.html).not.toMatch(/<img|<script/i)
})

test('không gửi liên kết sai định dạng hoặc để token trong query string', () => {
  const path = 'https://crm.example.test/dat-lai-mat-khau'
  for (const resetUrl of ['', 'javascript:alert(1)', path, path + '?token=' + token, path + '#token=123',
    path + '#token=' + token + '"><img src=x>', path.replace('https:', 'ftp:') + '#token=' + token]) {
    expect(() => renderOtpEmail({ purpose: 'password_reset', code, resetUrl })).toThrow(TypeError)
  }
})

test('mã đăng nhập và đổi email không kèm liên kết', () => {
  for (const purpose of ['login', 'email_current', 'email_new'] as const) {
    const mail = renderOtpEmail({ purpose, code })
    expect(mail.html).not.toMatch(/<a |https?:\/\//)
    expect(mail.text).not.toContain('dat-lai-mat-khau')
  }
})
