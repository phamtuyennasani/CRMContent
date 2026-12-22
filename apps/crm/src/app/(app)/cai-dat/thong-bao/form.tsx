'use client'

import Link from 'next/link'
import { useState, useTransition, type ReactNode } from 'react'
import type { NotificationView, SystemAlert } from '@crm/core'
import { Check12 } from '@/components/icons'
import { Button, Card, Field, Notice, Switch, TextInput } from '@/components/ui'
import { sendTestEmail } from '../actions'
import { countChanges, SettingsForm } from '../settings-form'
import grid from '../settings.module.css'
import styles from './notifications.module.css'

type Props = {
  view: NotificationView
  company: boolean
  smtp: boolean
  /** Email đã xác minh của các quản trị đang hoạt động. */
  admins: string[]
  /** Số khách đang dùng gói mà chưa có email. */
  missing: number
  production: boolean
  health: string
  alerts: (Omit<SystemAlert, 'openedAt'> & { openedAt: string })[]
  children: ReactNode
}

export function NotificationForm({ view, company, smtp, admins, missing, production, health, alerts, children }: Props) {
  const saved = { ...view.values, reminderDays: String(view.values.reminderDays), reminderPercent: String(view.values.reminderPercent) }
  const [draft, setDraft] = useState(saved)
  const [pending, startTransition] = useTransition()
  const [test, setTest] = useState<Awaited<ReturnType<typeof sendTestEmail>>>()
  const count = countChanges(saved, draft)
  const changed = (name: keyof typeof saved) => draft[name] !== saved[name] ? grid.changed : ''
  const recipients = saved.alertEmail ? [saved.alertEmail] : admins

  return <SettingsForm count={count} onUndo={() => setDraft(saved)} change={{ tab: 'notifications', input: { revision: view.revision, values: draft } }}>
    {alerts.map(alert => <Notice tone="error" key={alert.name}><strong>{alert.title}</strong> từ {alert.openedAt}. {alert.detail}</Notice>)}
    {!smtp && <Notice tone="warning">Chưa cấu hình email nên chưa gửi được thông báo nào. Lưu máy chủ SMTP ở <Link href="/cai-dat/email">Email / SMTP</Link>.</Notice>}
    {!production && <Notice>Máy phát triển không gửi cảnh báo{company && ' và email nhắc khách'}. Nút Gửi thử vẫn dùng được.</Notice>}
    <Card title="Cảnh báo hệ thống" description="Gửi email khi worker dừng quá 5 phút, trang CRM không mở được, hoặc nhà cung cấp AI lỗi liên tục."
      actions={<><span className={styles.toggle}>{draft.alertEnabled ? 'Bật' : 'Tắt'}</span>
        <Switch aria-label="Bật cảnh báo hệ thống" checked={draft.alertEnabled} onChange={event => setDraft({ ...draft, alertEnabled: event.target.checked })} /></>}>
      <div className="stack">
        <div className={grid.two}>
          <Field label="Email nhận cảnh báo" className={changed('alertEmail')}
            hint={admins.length ? `Bỏ trống để gửi tới ${admins.join(', ')}.` : 'Chưa có quản trị nào xác minh email, nên cần nhập email ở đây.'}>
            <TextInput name="alertEmail" type="email" autoComplete="off" maxLength={254} value={draft.alertEmail} onChange={event => setDraft({ ...draft, alertEmail: event.target.value })} />
          </Field>
        </div>
        <div className={styles.test}>
          <Button variant="secondary" loading={pending} disabled={count > 0 || !smtp || !recipients.length} onClick={() => startTransition(async () => {
            setTest(undefined)
            setTest(await sendTestEmail())
          })}>Gửi thử</Button>
          {count > 0 ? <span className="hint">Lưu thay đổi trước khi gửi thử.</span>
            : test && ('error' in test ? <span className="field-error" role="alert">{test.error}</span>
              : <span role="status"><Check12 /> Đã gửi tới {test.recipients.join(', ')}</span>)}
        </div>
        <p className={styles.note}>Khi cả máy chủ hoặc database ngừng chạy, CRM không tự gửi email được. Muốn biết cả trường hợp này, đặt một dịch vụ theo dõi website bên ngoài mở địa chỉ <code>{health}</code>: địa chỉ này báo lỗi khi CRM hoặc worker dừng.</p>
      </div>
    </Card>
    {company && <Card title="Nhắc khách về gói" description="Gửi email cho khách khi gói sắp hết hạn, hoặc sắp hết số bài, số Credit. Mỗi lần đăng ký nhắc mỗi loại một lần."
      actions={<><span className={styles.toggle}>{draft.reminderEnabled ? 'Bật' : 'Tắt'}</span>
        <Switch aria-label="Bật nhắc khách về gói" checked={draft.reminderEnabled} onChange={event => setDraft({ ...draft, reminderEnabled: event.target.checked })} /></>}>
      <div className="stack">
        <div className={grid.two}>
          <Field label="Nhắc trước khi hết hạn" className={changed('reminderDays')} hint="Gói đang bật tự gia hạn thì không nhắc hết hạn.">
            <TextInput name="reminderDays" type="number" required min={1} max={30} step={1} suffix="ngày" value={draft.reminderDays} onChange={event => setDraft({ ...draft, reminderDays: event.target.value })} />
          </Field>
          <Field label="Nhắc khi còn từ" className={changed('reminderPercent')} hint="Số Credit còn lại tính cả Credit mua thêm.">
            <TextInput name="reminderPercent" type="number" required min={1} max={50} step={1} suffix="% trở xuống" value={draft.reminderPercent} onChange={event => setDraft({ ...draft, reminderPercent: event.target.value })} />
          </Field>
        </div>
        <p className={styles.note}>Gửi tới email của khách hàng, không có thì gửi tới email tài khoản đăng nhập đã xác minh.</p>
        {missing > 0 && <Notice tone="warning">{missing.toLocaleString('vi-VN')} khách đang dùng gói chưa có email nào nên không nhận được nhắc. Thêm email ở trang khách hàng.</Notice>}
      </div>
    </Card>}
    {children}
  </SettingsForm>
}
