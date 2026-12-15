import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getSession } from '@/server/session'
import { LoginForm } from './login-form'

export const metadata: Metadata = { title: 'Đăng nhập' }

export default async function LoginPage() {
  if (await getSession()) redirect('/')
  return (
    <main className="auth">
      <div className="card stack">
        <div>
          <div className="brand">Bàn biên tập</div>
          <h1>Đăng nhập</h1>
        </div>
        <LoginForm />
      </div>
    </main>
  )
}
