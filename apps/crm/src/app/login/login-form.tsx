'use client'

import { useActionState, useEffect, useState } from 'react'
import { loginAction, type LoginState } from './actions'

/** Số giây còn lại tới mốc, đếm từ lúc máy chủ trả bước nhập mã. */
function useCountdown(seconds: number | undefined, issued: number | undefined) {
  const [deadline, setDeadline] = useState<number | null>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (seconds === undefined) { setDeadline(null); return }
    setDeadline(Date.now() + seconds * 1000)
    setNow(Date.now())
  }, [seconds, issued])
  useEffect(() => {
    if (deadline === null) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [deadline])
  return deadline === null ? 0 : Math.max(0, Math.ceil((deadline - now) / 1000))
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {})
  const expiresIn = useCountdown(state.otp?.expiresInSeconds, state.issued)
  const resendIn = useCountdown(state.otp?.resendAfterSeconds, state.issued)

  if (state.otp) {
    return (
      <form action={action} className="stack" noValidate>
        {state.error && <div className="alert alert-error" role="alert">{state.error}</div>}
        <p style={{ margin: 0 }}>Nhập mã 8 chữ số đã gửi tới <strong>{state.otp.emailHint}</strong>.</p>
        <div className="field">
          <label htmlFor="code">Mã xác thực</label>
          <input id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}" maxLength={8}
            required autoFocus key={state.issued} />
          <span className="hint" aria-live="polite">
            {expiresIn > 0 ? `Mã còn hiệu lực ${clock(expiresIn)}.` : 'Mã đã hết hạn. Bấm "Đổi tài khoản" để đăng nhập lại.'}
          </span>
        </div>
        <label className="check">
          <input type="checkbox" name="trust" />
          <span>Không hỏi lại OTP trên thiết bị này trong 30 ngày</span>
        </label>
        <button className="button button-primary" type="submit" name="intent" value="otp" disabled={pending || expiresIn === 0}>
          {pending ? 'Đang kiểm tra…' : 'Xác nhận'}
        </button>
        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'space-between' }}>
          <button className="button button-quiet" type="submit" name="intent" value="resend" formNoValidate disabled={pending || resendIn > 0 || expiresIn === 0}>
            {resendIn > 0 ? `Gửi lại mã sau ${resendIn}s` : 'Gửi lại mã'}
          </button>
          <button className="button button-quiet" type="submit" name="intent" value="restart" formNoValidate disabled={pending}>Đổi tài khoản</button>
        </div>
      </form>
    )
  }

  return (
    <form action={action} className="stack" noValidate>
      {state.error && <div className="alert alert-error" role="alert">{state.error}</div>}
      <input type="hidden" name="intent" value="password" />
      <div className="field">
        <label htmlFor="username">Tên đăng nhập</label>
        <input id="username" name="username" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false}
          required defaultValue={state.username} autoFocus />
      </div>
      <div className="field">
        <label htmlFor="password">Mật khẩu</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required />
      </div>
      <label className="check">
        <input type="checkbox" name="remember" />
        <span>Ghi nhớ đăng nhập (tối đa 30 ngày)</span>
      </label>
      <button className="button button-primary" type="submit" disabled={pending}>
        {pending ? 'Đang đăng nhập…' : 'Đăng nhập'}
      </button>
    </form>
  )
}
