import { loginOtpEnabled, readSmtpSettings } from '@crm/core'
import { Card, Table } from '@/components/ui'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'
import { SmtpForm } from './smtp-form'
import styles from './smtp.module.css'

export default async function EmailPage() {
  await requirePage('settings')
  const { db } = await runtime()
  const view = await readSmtpSettings(db)
  return (
    <SmtpForm view={view} key={view.revision} otpEnabled={loginOtpEnabled()}>
      <Card title="Cấu hình thường gặp" className={styles.reference}
        description="Gợi ý cho người ít rành kỹ thuật. Kiểm tra lại với nhà cung cấp email của bạn.">
        <Table aria-label="Cấu hình SMTP thường gặp">
          <thead>
            <tr><th>Dịch vụ</th><th>Máy chủ</th><th>Cổng</th><th>Bảo mật</th><th>Lưu ý</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>Google Workspace</td><td>smtp.gmail.com</td><td>587</td><td>STARTTLS</td>
              <td>Dùng mật khẩu ứng dụng, không dùng mật khẩu đăng nhập</td>
            </tr>
            <tr>
              <td>Microsoft 365</td><td>smtp.office365.com</td><td>587</td><td>STARTTLS</td>
              <td>Quản trị viên cần bật SMTP xác thực</td>
            </tr>
            <tr>
              <td>Hosting cPanel</td><td>mail.tenmien.vn</td><td>465</td><td>SSL/TLS</td>
              <td>Tên đăng nhập là địa chỉ email đầy đủ</td>
            </tr>
          </tbody>
        </Table>
      </Card>
    </SmtpForm>
  )
}
