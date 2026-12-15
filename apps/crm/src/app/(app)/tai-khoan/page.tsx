import { roleLabel } from '@crm/core/mode'
import { featureMetadata, requirePage } from '@/server/session'
import { PasswordForm } from './password-form'

export const generateMetadata = featureMetadata('account')

export default async function AccountPage() {
  const { session, env } = await requirePage('account')
  return (
    <div className="stack">
      <h1>Tài khoản</h1>
      <section className="card">
        <h2>Thông tin</h2>
        <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '0.5rem 1.5rem', margin: 0 }}>
          <dt className="muted">Tên hiển thị</dt><dd style={{ margin: 0 }}>{session.displayName}</dd>
          <dt className="muted">Tên đăng nhập</dt><dd style={{ margin: 0 }}>{session.username}</dd>
          <dt className="muted">Email nhận mã đăng nhập</dt><dd style={{ margin: 0 }}>{session.email ?? 'Chưa có'}</dd>
          <dt className="muted">Vai trò</dt><dd style={{ margin: 0 }}>{roleLabel(env.mode, session.role)}</dd>
        </dl>
      </section>
      <section className="card" id="mat-khau">
        <h2>Đổi mật khẩu</h2>
        <PasswordForm />
      </section>
    </div>
  )
}
