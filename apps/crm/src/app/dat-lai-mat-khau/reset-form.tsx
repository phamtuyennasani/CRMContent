'use client'

import { useActionState, useEffect, useState } from 'react'
import { Check20, ChevronLeft16, Clock14, Key, Lock, Refresh } from '@/components/icons'
import { Button, ButtonLink, Field, Notice, PasswordInput } from '@/components/ui'
import styles from '@/styles/login.module.css'
import { emptyDigits, OtpDigits } from '../login/otp-digits'
import { clock, useElapsed } from '../login/otp-time'
import { checkResetAction, resetPasswordAction, type RecoveryState } from '../login/recovery-actions'

function Expired() {
  return <>
    <h1>Liên kết không còn hiệu lực</h1>
    <p role="alert">Liên kết không hợp lệ, đã được dùng hoặc đã hết hạn. Hãy yêu cầu mã OTP và liên kết mới.</p>
    <ButtonLink href="/quen-mat-khau" size={48}>Yêu cầu liên kết mới</ButtonLink>
  </>
}

function PasswordFields({ token, seconds }: { token: string, seconds: number }) {
  const [digits, setDigits] = useState(emptyDigits)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [state, action, pending] = useActionState<RecoveryState, FormData>(async (previous, form) => {
    try {
      const result = await resetPasswordAction(previous, form)
      if (result.success || result.expired) {
        setDigits(emptyDigits())
        setPassword('')
        setConfirm('')
      }
      return result
    } catch {
      return { error: 'Chưa nhận được kết quả. Hãy kiểm tra kết nối và thử lại.' }
    }
  }, {})
  const remaining = Math.max(0, seconds - useElapsed(seconds))
  const mismatch = confirm !== '' && confirm !== password

  if (state.success) return <>
    <span className={styles.mail}><Check20 /></span>
    <h1>Đã cập nhật mật khẩu</h1>
    <p role="status">Liên kết này đã được sử dụng. Hãy đăng nhập lại bằng mật khẩu mới.</p>
    <ButtonLink href="/login" size={48}>Đăng nhập</ButtonLink>
  </>
  if (state.expired || (!remaining && !pending)) return <Expired />
  return <>
    <ButtonLink className={styles.back} href="/login" variant="ghost" icon={<ChevronLeft16 />}>Về đăng nhập</ButtonLink>
    <span className={styles.mail}><Lock /></span>
    <h1>Đặt lại mật khẩu</h1>
    <p>Nhập mã OTP trong cùng email với liên kết này, sau đó nhập mật khẩu mới hai lần.</p>
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <div>
        <div className={styles.otpHeader}>
          <span>Mã OTP (8 chữ số)</span>
          <span role="timer" className={styles.countdown}><Clock14 /> Còn {clock(remaining)}</span>
        </div>
        <OtpDigits digits={digits} onChange={setDigits} readOnly={pending} />
      </div>
      <Field label="Mật khẩu mới" hint="Ít nhất 12 ký tự và khác mật khẩu hiện tại">
        <PasswordInput name="password" autoComplete="new-password" minLength={12} maxLength={256}
          required readOnly={pending} value={password} onChange={event => setPassword(event.target.value)} />
      </Field>
      <Field label="Nhập lại mật khẩu mới" error={mismatch && 'Hai lần nhập mật khẩu không khớp.'}>
        <PasswordInput name="confirm" autoComplete="new-password" minLength={12} maxLength={256}
          required readOnly={pending} value={confirm} onChange={event => setConfirm(event.target.value)} />
      </Field>
      {state.error && <Notice tone="error">{state.error}</Notice>}
      <Button icon={<Key />} type="submit" size={48} disabled={digits.includes('') || mismatch || !remaining} loading={pending}>
        {pending ? 'Đang cập nhật…' : 'Cập nhật mật khẩu'}
      </Button>
    </form>
  </>
}

type LinkState = { token: string, seconds: number } | 'expired' | 'error'

export function ResetForm() {
  const [link, setLink] = useState<LinkState>()
  useEffect(() => {
    // Đọc mã từ fragment. Không gửi mã trong URL và không tiêu thụ liên kết khi mở email.
    let revision = 0
    async function check() {
      const current = ++revision
      const token = new URLSearchParams(window.location.hash.slice(1)).get('token')
      if (!token) return setLink('expired')
      setLink(undefined)
      try {
        const seconds = await checkResetAction(token)
        if (current === revision) setLink(seconds > 0 ? { token, seconds } : 'expired')
      } catch {
        if (current === revision) setLink('error')
      }
    }
    void check()
    window.addEventListener('hashchange', check)
    return () => {
      revision++
      window.removeEventListener('hashchange', check)
    }
  }, [])

  return (
    <div className={styles.recovery}>
      {link === undefined ? <h1 role="status">Đang kiểm tra liên kết…</h1>
        : link === 'expired' ? <Expired />
        : link === 'error' ? <>
          <h1>Chưa kiểm tra được liên kết</h1>
          <p role="alert">Hãy kiểm tra kết nối rồi tải lại trang.</p>
          <Button icon={<Refresh />} size={48} onClick={() => window.location.reload()}>Tải lại</Button>
        </> : <PasswordFields token={link.token} seconds={link.seconds} />}
    </div>
  )
}
