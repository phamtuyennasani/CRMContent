import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { deviceLabel, loginOtpEnabled } from '@crm/core'
import { getSession } from '@/server/session'
import { LoginForm } from './login-form'

export const metadata: Metadata = { title: 'Đăng nhập' }

export default async function LoginPage() {
  if (await getSession()) redirect('/')
  const userAgent = (await headers()).get('user-agent')
  return <LoginForm device={deviceLabel(userAgent)} otpEnabled={loginOtpEnabled()} />
}
