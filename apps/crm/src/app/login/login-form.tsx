'use client'

import { Fragment, useActionState, useEffect, useRef, useState } from 'react'
import { ChevronLeft16, Clock14, Logo22, Mail26, Monitor } from '@/components/icons'
import { Button, Checkbox, Field, Notice, PasswordInput, StatusBadge, TextInput } from '@/components/ui'
import styles from '@/styles/login.module.css'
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
    <div className={`${styles.preview} ${styles.device}`}>
      <span className={styles.tile}><Monitor /></span>
      <div><strong>{name}</strong><small>Thiết bị mới · {time}</small></div>
    </div>
  )
}

function Illustration() {
  return (
    <div className={styles.preview} aria-hidden="true">
      <div className={styles.legend}><span>Bài viết mẫu</span><span>Trạng thái</span></div>
      <div className={styles.sample}>
        <div><strong>Cách chọn bàn ăn gỗ sồi</strong><small>mocan.example · SEO 86/100</small></div>
        <StatusBadge status="success">Đã giao</StatusBadge>
      </div>
      <div className={styles.sample}>
        <div><strong>Tủ bếp gỗ óc chó có bền không?</strong><small>mocan.example · Bước 3/5</small><progress value="3" max="5" /></div>
        <StatusBadge status="running">Đang viết</StatusBadge>
      </div>
    </div>
  )
}

function PasswordStep({ state, action, pending, otpEnabled }: StepProps & { otpEnabled: boolean }) {
  const [forgot, setForgot] = useState(false)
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
        <Field label="Mật khẩu" hint={forgot && 'Liên hệ quản trị viên để đặt lại mật khẩu.'}
          action={<button className={styles.textButton} type="button" aria-expanded={forgot}
            onClick={() => setForgot(!forgot)}>Quên mật khẩu?</button>}>
          <PasswordInput id="password" name="password" autoComplete="current-password" required />
        </Field>
        <Checkbox name="remember" checked={remember} onChange={event => setRemember(event.target.checked)}>
          Ghi nhớ đăng nhập<span className={styles.duration}>· tối đa 30 ngày</span>
        </Checkbox>
        <Button type="submit" size={48} loading={pending}>{pending ? 'Đang đăng nhập…' : 'Đăng nhập'}</Button>
        {otpEnabled && <p>Trên thiết bị mới, bạn có thể cần nhập mã xác minh gửi qua email.</p>}
      </form>
      {!otpEnabled && <footer>Bản phát triển · Đăng nhập bằng mật khẩu</footer>}
    </div>
  )
}

function useElapsed() {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = window.setInterval(() => setSeconds(Math.floor((Date.now() - start) / 1000)), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return seconds
}

const twoDigits = (n: number) => String(n).padStart(2, '0')
const clock = (seconds: number) => `${twoDigits(Math.floor(seconds / 60))}:${twoDigits(seconds % 60)}`

function Digits({ digits, onChange }: { digits: string[], onChange: (next: string[]) => void }) {
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  function focus(index: number) {
    inputs.current[index]?.focus()
    inputs.current[index]?.select()
  }

  function insert(index: number, text: string) {
    const incoming = text.replace(/\D/g, '').slice(0, 8)
    if (text && !incoming) return
    const start = incoming.length === 8 ? 0 : index
    const next = [...digits]
    if (!incoming) next[start] = ''
    else next.splice(start, incoming.length, ...incoming)
    onChange(next.slice(0, 8))
    if (incoming) focus(Math.min(start + incoming.length, 7))
  }

  return (
    <div className={styles.digits} role="group" aria-label="Mã OTP 8 chữ số">
      <input type="hidden" name="code" value={digits.join('')} />
      {digits.map((value, index) => (
        <Fragment key={index}>
          {index === 4 && <span aria-hidden="true" />}
          <input ref={input => { inputs.current[index] = input }} aria-label={`Chữ số ${index + 1}`}
            type="text" inputMode="numeric" autoComplete={index === 0 ? 'one-time-code' : 'off'}
            autoFocus={index === 0} value={value} data-filled={!!value}
            onFocus={event => event.currentTarget.select()}
            onClick={event => event.currentTarget.select()}
            onPaste={event => {
              event.preventDefault()
              insert(index, event.clipboardData.getData('text'))
            }}
            onChange={event => insert(index, event.currentTarget.value)}
            onKeyDown={event => {
              if (event.key === 'ArrowLeft') focus(index - 1)
              if (event.key === 'ArrowRight') focus(index + 1)
              if (event.key === 'Backspace') {
                event.preventDefault()
                const previous = Math.max(0, index - 1)
                insert(value ? index : previous, '')
                focus(previous)
              }
            }} />
        </Fragment>
      ))}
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
  const [digits, setDigits] = useState<string[]>(() => Array(8).fill(''))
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
        <Digits digits={digits} onChange={setDigits} />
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
        <Button type="submit" size={48} disabled={pending || expiresIn === 0 || digits.includes('')}>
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
    <main className={styles.login}>
      <section className={styles.marketing}>
        <div className={styles.brand}><span className={styles.tile}><Logo22 /></span>Bàn biên tập</div>
        <div className={styles.pitch}>
          <p>{state.otp ? 'Xác nhận lần đăng nhập này' : <>Từ bản thảo<br />đến giờ xuất bản</>}</p>
          <p>{state.otp ? 'Đây là lần đầu bạn đăng nhập trên thiết bị này. Mã OTP giúp chắc chắn đúng là bạn.'
            : 'Theo dõi bài AI đang viết, kiểm tra điểm SEO và hẹn giờ giao bài cho từng website.'}</p>
        </div>
        {state.otp ? <Device name={device} /> : <Illustration />}
      </section>
      <section className={styles.formPanel}>
        {state.otp
          ? <OtpStep {...step} otp={state.otp} key={state.issued} trust={trust} onTrustChange={setTrust} />
          : <PasswordStep {...step} otpEnabled={otpEnabled} />}
      </section>
    </main>
  )
}
