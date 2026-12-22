import { alertRecipients, customersWithoutEmail, noticeLabel, openAlerts, readNotificationSettings, recentNotices, smtpConfigured } from '@crm/core'
import { Card, EmptyState, StatusBadge, Table } from '@/components/ui'
import { dateTime } from '@/components/settings/format'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'
import { NotificationForm } from './form'
import styles from './notifications.module.css'

const states = { pending: ['wait', 'Đang chờ gửi'], sent: ['success', 'Đã gửi'], failed: ['error', 'Không gửi được'] } as const

export default async function Page() {
  const { env } = await requirePage('settings')
  const { db } = await runtime()
  const company = env.mode === 'company'
  const view = await readNotificationSettings(db)
  const [smtp, admins, alerts, notices, missing] = await Promise.all([
    smtpConfigured(db), alertRecipients(db, { alertEmail: '' }), openAlerts(db), recentNotices(db), company ? customersWithoutEmail(db) : 0,
  ])
  return <NotificationForm key={view.revision} view={view} company={company} smtp={smtp} admins={admins} missing={missing} production={env.production}
    health={`${env.publicUrl.origin}/healthz`} alerts={alerts.map(alert => ({ ...alert, openedAt: dateTime(alert.openedAt) }))}>
    <Card title="Email gần đây" description="Email cảnh báo và nhắc khách. Mã đăng nhập không nằm trong danh sách này.">
      {notices.length ? <Table className={`stack-table ${styles.notices}`} role="table" aria-label="Email gần đây">
        <thead role="rowgroup"><tr role="row">
          <th role="columnheader">Nội dung</th><th role="columnheader">Người nhận</th><th role="columnheader">Thời gian</th><th role="columnheader">Trạng thái</th>
        </tr></thead>
        <tbody role="rowgroup">{notices.map(item => {
          const [status, label] = states[item.status]
          return <tr role="row" key={item.id}>
            <td role="cell">{item.subject}<small>{noticeLabel[item.kind]}</small></td>
            <td role="cell"><span className="cell-label" aria-hidden>Người nhận</span>{item.recipient}</td>
            <td role="cell"><span className="cell-label" aria-hidden>Thời gian</span>{dateTime(item.sentAt ?? item.createdAt)}</td>
            <td role="cell"><span className="cell-label" aria-hidden>Trạng thái</span><div><StatusBadge status={status}>{label}</StatusBadge>{item.error && <small>{item.error}</small>}</div></td>
          </tr>
        })}</tbody>
      </Table> : <EmptyState title="Chưa có email nào" />}
    </Card>
  </NotificationForm>
}
