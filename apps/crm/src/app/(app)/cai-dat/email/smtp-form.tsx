'use client'

import { useState, useTransition, type ReactNode } from 'react'
import type { SmtpView } from '@crm/core'
import { Check12, Check20 } from '@/components/icons'
import { Button, Card, Field, Notice, TextInput } from '@/components/ui'
import { time } from '@/components/settings/format'
import { countChanges, SettingsForm } from '../settings-form'
import { testConnection } from '../actions'
import grid from '../settings.module.css'
import styles from './smtp.module.css'

export function SmtpForm({ view, children, otpEnabled }: { view: SmtpView, children: ReactNode, otpEnabled: boolean }) {
  const saved = {
    host: view.values?.host ?? '', port: String(view.values?.port ?? 587),
    fromEmail: view.values?.fromEmail ?? '', security: view.values?.security ?? 'starttls',
    username: view.values?.username ?? '', password: '',
  }
  const [draft, setDraft] = useState(saved)
  const [pending, startTransition] = useTransition()
  const [test, setTest] = useState<Awaited<ReturnType<typeof testConnection>>>()
  const count = countChanges(saved, draft)
  const reuse = view.passwordSet && draft.host.trim().toLowerCase() === saved.host
    && Number(draft.port) === Number(saved.port) && draft.username.trim() === saved.username

  function input(name: Exclude<keyof typeof saved, 'security'>) {
    return {
      name, value: draft[name],
      onChange: (event: React.ChangeEvent<HTMLInputElement>) => setDraft({ ...draft, [name]: event.target.value }),
    }
  }
  function changed(name: keyof typeof saved) {
    return draft[name] !== saved[name] ? grid.changed : ''
  }

  return (
    <SettingsForm count={count} onUndo={() => setDraft(saved)} change={{
      tab: 'smtp', input: { revision: view.revision, values: draft },
    }}>
      {view.values ? (
        <div className={styles.banner}>
          <Notice icon={<Check20 />}>
            <strong>Email đang hoạt động.</strong> Địa chỉ gửi thư là {view.values.fromEmail}.
          </Notice>
        </div>
      ) : (
        <Notice tone="warning">
          {view.revision ? 'Không đọc được cấu hình SMTP. Hãy nhập và lưu lại.' : 'Chưa cấu hình email. Lưu máy chủ SMTP để gửi mã OTP.'}
        </Notice>
      )}
      <Card title="Máy chủ gửi thư" description={otpEnabled
        ? 'Gửi mã OTP khi đăng nhập trên thiết bị mới, đổi email và đặt lại mật khẩu.'
        : 'Bản phát triển gửi mã khi đổi email và đặt lại mật khẩu. OTP đăng nhập đã tắt.'}>
        <div className="stack">
          <div className={styles.server}>
            <Field label="Máy chủ SMTP" className={changed('host')}>
              <TextInput {...input('host')} autoComplete="off" maxLength={253} required />
            </Field>
            <Field label="Cổng" className={changed('port')}>
              <TextInput {...input('port')} inputMode="numeric" pattern="[0-9]+" maxLength={5} required />
            </Field>
            <fieldset className={styles.security}>
              <legend>Kiểu bảo mật</legend>
              <div>
                {(['starttls', 'ssl'] as const).map(option => (
                  <label key={option}>
                    <input className="visually-hidden" type="radio" name="security" checked={draft.security === option}
                      value={option} onChange={() => setDraft({ ...draft, security: option })} />
                    {option === 'starttls' ? 'STARTTLS' : 'SSL/TLS'}
                  </label>
                ))}
                <label title="Không dùng được: CRM chỉ gửi thư qua kết nối mã hóa (STARTTLS hoặc SSL/TLS).">
                  <input type="radio" className="visually-hidden" name="security" disabled />Không
                </label>
              </div>
            </fieldset>
          </div>
          <div className={grid.three}>
            <Field label="Email gửi" className={changed('fromEmail')}>
              <TextInput {...input('fromEmail')} autoComplete="off" type="email" required maxLength={254} />
            </Field>
            <Field label="Tên đăng nhập" className={changed('username')}>
              <TextInput {...input('username')} autoComplete="off" maxLength={254} />
            </Field>
            <Field label="Mật khẩu" className={changed('password')} hint={!view.passwordSet
              ? 'Không hiện lại sau khi lưu.' : reuse ? 'Để trống để giữ mật khẩu đã lưu.'
                : draft.username.trim() ? 'Đã đổi máy chủ, cổng hoặc tên đăng nhập. Nhập lại mật khẩu.'
                  : 'Bỏ tên đăng nhập sẽ xóa mật khẩu SMTP đã lưu.'}>
              <TextInput {...input('password')} type="password" autoComplete="new-password" maxLength={1024}
                disabled={!draft.username.trim()} required={!reuse && Boolean(draft.username.trim())}
                placeholder={reuse ? '••••••••••' : ''} />
            </Field>
          </div>
        </div>
        <div className={styles.test}>
          <Button variant="secondary" loading={pending} disabled={count > 0}
            onClick={() => startTransition(async () => {
              setTest(undefined)
              setTest(await testConnection(view.revision))
            })}>Kiểm tra kết nối</Button>
          {count > 0 ? <span className="hint">Lưu thay đổi trước khi kiểm tra kết nối.</span>
            : test && ('error' in test ? <span className="field-error" role="alert">{test.error}</span>
              : <span role="status"><Check12 /> Đã kết nối được máy chủ SMTP lúc {time(test.testedAt)}</span>)}
        </div>
      </Card>
      {children}
    </SettingsForm>
  )
}
