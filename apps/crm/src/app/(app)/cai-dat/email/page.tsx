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
        description="Đối chiếu máy chủ, cổng và chế độ bảo mật với thông tin từ nhà cung cấp email.">
        <Table className="stack-table" role="table" aria-label="Cấu hình SMTP thường gặp">
          <thead role="rowgroup">
            <tr role="row"><th role="columnheader">Dịch vụ</th><th role="columnheader">Máy chủ</th><th role="columnheader">Cổng</th><th role="columnheader">Bảo mật</th><th role="columnheader">Lưu ý</th></tr>
          </thead>
          <tbody role="rowgroup">
            <tr role="row">
              <td role="cell">Google Workspace</td><td role="cell"><span className="cell-label" aria-hidden>Máy chủ</span>smtp.gmail.com</td><td role="cell"><span className="cell-label" aria-hidden>Cổng</span>587</td><td role="cell"><span className="cell-label" aria-hidden>Bảo mật</span>STARTTLS</td>
              <td role="cell">Dùng mật khẩu ứng dụng, không dùng mật khẩu đăng nhập</td>
            </tr>
            <tr role="row">
              <td role="cell">Microsoft 365</td><td role="cell"><span className="cell-label" aria-hidden>Máy chủ</span>smtp.office365.com</td><td role="cell"><span className="cell-label" aria-hidden>Cổng</span>587</td><td role="cell"><span className="cell-label" aria-hidden>Bảo mật</span>STARTTLS</td>
              <td role="cell">Quản trị viên cần bật SMTP xác thực</td>
            </tr>
            <tr role="row">
              <td role="cell">Hosting cPanel</td><td role="cell"><span className="cell-label" aria-hidden>Máy chủ</span>mail.tenmien.vn</td><td role="cell"><span className="cell-label" aria-hidden>Cổng</span>465</td><td role="cell"><span className="cell-label" aria-hidden>Bảo mật</span>SSL/TLS</td>
              <td role="cell">Tên đăng nhập là địa chỉ email đầy đủ</td>
            </tr>
          </tbody>
        </Table>
      </Card>
    </SmtpForm>
  )
}
