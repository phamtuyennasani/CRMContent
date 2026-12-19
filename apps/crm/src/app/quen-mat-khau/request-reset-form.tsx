'use client'

import { useActionState, useState } from 'react'
import { ChevronLeft16, Mail26, SendBold } from '@/components/icons'
import { Button, ButtonLink, Field, Notice, TextInput } from '@/components/ui'
import styles from '@/styles/login.module.css'
import { useElapsed } from '../login/otp-time'
import { requestResetAction, type RecoveryState } from '../login/recovery-actions'

function ResendButton({ pending }: { pending: boolean }) {
  const remaining = Math.max(0, 60 - useElapsed(60))
  return (
    <Button type="submit" size={48} variant="secondary" disabled={remaining > 0} loading={pending}>
      {pending ? 'Đang gửi…' : remaining ? `Gửi lại sau ${remaining} giây` : 'Gửi lại email'}
    </Button>
  )
}

export function RequestResetForm() {
  const [username, setUsername] = useState('')
  const [sent, setSent] = useState(0)
  const [state, action, pending] = useActionState<RecoveryState, FormData>(async (previous, form) => {
    try {
      const result = await requestResetAction(previous, form)
      if (result.sent) setSent(count => count + 1)
      return result
    } catch {
      return { error: 'Chưa gửi được yêu cầu. Kiểm tra kết nối rồi thử lại.' }
    }
  }, {})

  return (
    <div className={styles.recovery}>
      <ButtonLink className={styles.back} href="/login" variant="ghost" icon={<ChevronLeft16 />}>Về đăng nhập</ButtonLink>
      <span className={styles.mail}><Mail26 /></span>
      <h1>{sent ? 'Kiểm tra email' : 'Quên mật khẩu?'}</h1>
      {sent ? (
        <p role="status">Nếu tài khoản <strong>{username.trim()}</strong> có email đã xác minh, bạn sẽ nhận được mã OTP và liên kết đặt lại mật khẩu. Cả hai chỉ dùng một lần trong 10 phút.</p>
      ) : (
        <p>Nhập tên đăng nhập để nhận mã OTP và liên kết đặt lại mật khẩu qua email đã xác minh.</p>
      )}
      <form action={action}>
        {state.error && <Notice tone="error">{state.error}</Notice>}
        {sent ? <>
          <input type="hidden" name="username" value={username} />
          <ResendButton key={sent} pending={pending} />
          <Button variant="ghost" disabled={pending} onClick={() => setSent(0)}>Dùng tài khoản khác</Button>
        </> : <>
          <Field label="Tên đăng nhập">
            <TextInput name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
              value={username} onChange={event => setUsername(event.target.value)}
              required minLength={3} maxLength={100} readOnly={pending} />
          </Field>
          <Button icon={<SendBold />} type="submit" size={48} loading={pending}>
            {pending ? 'Đang gửi…' : 'Gửi mã và liên kết'}
          </Button>
        </>}
      </form>
      <footer>
        {sent ? 'Chưa nhận được thư? Kiểm tra mục Thư rác và dùng liên kết trong email mới nhất.'
          : 'Nếu chưa xác minh email hoặc không còn truy cập được hộp thư, hãy liên hệ quản trị viên.'}
      </footer>
    </div>
  )
}
