import type { Metadata } from 'next'
import { LoginFrame } from '../login/login-frame'
import { RequestResetForm } from './request-reset-form'

export const metadata: Metadata = { title: 'Quên mật khẩu' }

export default function ForgotPasswordPage() {
  return <LoginFrame><RequestResetForm /></LoginFrame>
}
