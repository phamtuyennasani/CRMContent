'use client'

import { useActionState } from 'react'
import { changePasswordAction, type PasswordState } from './actions'

export function PasswordForm() {
  const [state, action, pending] = useActionState<PasswordState, FormData>(changePasswordAction, {})
  return (
    <form action={action} className="stack" style={{ maxWidth: 420 }}>
      {state.error && <div className="alert alert-error" role="alert">{state.error}</div>}
      {state.done && <div className="alert alert-success" role="status">Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.</div>}
      <div className="field">
        <label htmlFor="current">Mật khẩu hiện tại</label>
        <input id="current" name="current" type="password" autoComplete="current-password" required />
      </div>
      <div className="field">
        <label htmlFor="next">Mật khẩu mới</label>
        <input id="next" name="next" type="password" autoComplete="new-password" minLength={12} maxLength={256} required aria-describedby="next-hint" />
        <span className="hint" id="next-hint">Ít nhất 12 ký tự.</span>
      </div>
      <div className="field">
        <label htmlFor="confirm">Nhập lại mật khẩu mới</label>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" required />
      </div>
      <div><button className="button button-primary" type="submit" disabled={pending}>{pending ? 'Đang lưu…' : 'Đổi mật khẩu'}</button></div>
    </form>
  )
}
