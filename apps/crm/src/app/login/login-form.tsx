'use client'

import Link from 'next/link'
import { useActionState, useState } from 'react'
import { ArrowRight, Check16, ChevronLeft16, Clock14, Mail26, Monitor } from '@/components/icons'
import { Button, Checkbox, Field, Notice, PasswordInput, TextInput } from '@/components/ui'
import styles from '@/styles/login.module.css'
import { LoginFrame } from './login-frame'
import { emptyDigits, OtpDigits } from './otp-digits'
import { clock, useElapsed } from './otp-time'
import { loginAction, type LoginState } from './actions'

type StepProps = {
  state: LoginState
  action: (data: FormData) => void
  pending: boolean
}

function Device({ name }: { name: string }) {
  const [time] = useState(() => {
    const now = new Date()
    const timeZone = 'Asia/Ho_Chi_Minh'
    const date = now.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone })
    return `${date} ${now.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', timeZone })}`
  })
  return (
    <div className={styles.device}>
      <span className={styles.tile}><Monitor /></span>
      <div><strong>{name}</strong><small>Thiết bị mới · {time}</small></div>
    </div>
  )
}

function PasswordStep({ state, action, pending, otpEnabled }: StepProps & { otpEnabled: boolean }) {
  const [remember, setRemember] = useState(true)
  return (
    <div className={styles.password}>
      <h1>Đăng nhập</h1>
      <p>Dùng tài khoản được cấp để vào bàn biên tập</p>
      <form action={action} noValidate>
        {state.error && <Notice tone="error">{state.error}</Notice>}
        <input type="hidden" name="intent" value="password" />
        <Field label="Tên đăng nhập">
          <TextInput id="username" name="username" autoComplete="username" autoCapitalize="none"
            spellCheck={false} required defaultValue={state.username} />
        </Field>
        <Field label="Mật khẩu" action={<Link className={styles.textButton} href="/quen-mat-khau">Quên mật khẩu?</Link>}>
          <PasswordInput id="password" name="password" autoComplete="current-password" required />
        </Field>
        <Checkbox name="remember" checked={remember} onChange={event => setRemember(event.target.checked)}>
          Ghi nhớ đăng nhập<span className={styles.duration}>· tối đa 30 ngày</span>
        </Checkbox>
        <Button type="submit" size={48} loading={pending}>
          {pending ? 'Đang đăng nhập…' : <>Đăng nhập <ArrowRight /></>}
        </Button>
        {otpEnabled && <p>Trên thiết bị mới, bạn có thể cần nhập mã xác minh gửi qua email.</p>}
      </form>
      {!otpEnabled && <footer>Bản phát triển · Đăng nhập bằng mật khẩu</footer>}
    </div>
  )
}

type OtpProps = StepProps & {
  otp: NonNullable<LoginState['otp']>
  trust: boolean
  onTrustChange: (trust: boolean) => void
}

function OtpStep({ state, action, pending, otp, trust, onTrustChange }: OtpProps) {
  const elapsed = useElapsed()
  const expiresIn = Math.max(0, otp.expiresInSeconds - elapsed)
  const resendIn = Math.max(0, otp.resendAfterSeconds - elapsed)
  const [digits, setDigits] = useState(emptyDigits)
  return (
    <div className={styles.otp}>
      <form action={action}>
        <Button type="submit" name="intent" value="restart" variant="ghost" icon={<ChevronLeft16 />}
          disabled={pending}>Đổi tài khoản</Button>
      </form>
      <span className={styles.mail}><Mail26 /></span>
      <h1>Xác minh thiết bị mới</h1>
      <p>Nhập mã 8 chữ số đã gửi tới <strong>{otp.emailHint}</strong></p>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <form id="resend" action={action}><input type="hidden" name="intent" value="resend" /></form>
      <form action={action} noValidate>
        <input type="hidden" name="intent" value="otp" />
        <OtpDigits digits={digits} onChange={setDigits} readOnly={pending} />
        <div className={styles.time}>
          {expiresIn > 0 ? (
            <span><Clock14 /> Mã còn hiệu lực <strong>{clock(expiresIn)}</strong></span>
          ) : <span role="alert">Mã đã hết hạn. Bấm "Đổi tài khoản" để đăng nhập lại.</span>}
          {expiresIn > 0 && (resendIn > 0 ? <span>Gửi lại mã sau {resendIn}s</span> : (
            <button type="submit" form="resend" className={styles.textButton} disabled={pending}>Gửi lại mã</button>
          ))}
        </div>
        <Checkbox name="trust" checked={trust} onChange={event => onTrustChange(event.target.checked)}>
          Không hỏi lại OTP trên thiết bị này trong 30 ngày
        </Checkbox>
        <Button icon={<Check16 />} type="submit" size={48} loading={pending} disabled={expiresIn === 0 || digits.includes('')}>
          {pending ? 'Đang kiểm tra…' : 'Xác minh'}
        </Button>
      </form>
      <footer>Không thấy email? Kiểm tra thư mục Spam hoặc Quảng cáo. Có thể dán cả 8 chữ số vào ô đầu tiên.</footer>
    </div>
  )
}

export function LoginForm({ device, otpEnabled }: { device: string, otpEnabled: boolean }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {})
  // Gửi lại mã chỉ đặt lại các ô số và đồng hồ, giữ lựa chọn về thiết bị.
  // Mặc định không tin thiết bị: người dùng tự chọn, tránh máy dùng chung bỏ qua OTP.
  const [trust, setTrust] = useState(false)
  const step = { state, action, pending }
  return (
    <LoginFrame device={state.otp && <Device name={device} />}>
      {state.otp
        ? <OtpStep {...step} otp={state.otp} key={state.issued} trust={trust} onTrustChange={setTrust} />
        : <PasswordStep {...step} otpEnabled={otpEnabled} />}
    </LoginFrame>
  )
}
