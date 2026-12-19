import { loginOtpEnabled } from '@crm/core'
import { homePath, roleLabel } from '@crm/core/mode'
import { LogOut } from '@/components/icons'
import { Avatar, Button, Card, PageHeader, Topbar } from '@/components/ui'
import { Devices } from '@/components/settings/devices'
import { featureMetadata, requirePage } from '@/server/session'
import { accountInfo } from '@/server/settings'
import { logoutAction } from '@/app/login/actions'
import { PasswordForm } from './password-form'
import { EmailForm, ProfileForm } from './profile-form'
import styles from './account.module.css'

export const generateMetadata = featureMetadata('account')

export default async function AccountPage() {
  const { session, env } = await requirePage('account')
  const { devices, verified, workspace } = await accountInfo()
  return (
    <div className={styles.account}>
      <Topbar items={[{ label: 'Bàn biên tập', href: homePath(env.mode, session.role) }, { label: 'Tài khoản' }]}
        actions={<form action={logoutAction}><Button icon={<LogOut />} type="submit" variant="secondary">Đăng xuất</Button></form>} />
      <div className={styles.content}>
        <div className={styles.identity}>
          <Avatar name={session.displayName} size={60} />
          <PageHeader title={session.displayName} description={`${roleLabel(env.mode, session.role)} · ${workspace}`} />
        </div>
        <div className={styles.columns}>
          <Card title="Thông tin" description="Tên hiển thị dùng trong CRM và lịch sử bài viết.">
            <ProfileForm name={session.displayName} username={session.username} />
          </Card>
          <Card title="Email nhận OTP" description={loginOtpEnabled()
            ? 'Mã đăng nhập trên thiết bị mới gửi tới email này.'
            : 'Bản phát triển chỉ yêu cầu mã xác minh khi đổi email.'}>
            <EmailForm email={session.email} verified={verified} />
          </Card>
        </div>
        <Card id="mat-khau" title="Mật khẩu" description="Đổi xong, các thiết bị khác sẽ bị đăng xuất.">
          <PasswordForm />
        </Card>
        <Devices rows={devices} />
      </div>
    </div>
  )
}
