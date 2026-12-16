import type { Metadata } from 'next'
import { LoginFrame } from '../login/login-frame'
import { ResetForm } from './reset-form'

export const metadata: Metadata = { title: 'Đặt lại mật khẩu', referrer: 'no-referrer' }

export default function ResetPasswordPage() {
  return <LoginFrame><ResetForm /></LoginFrame>
}
