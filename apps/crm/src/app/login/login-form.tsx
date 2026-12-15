'use client'

import { useActionState } from 'react'
import { loginAction, type LoginState } from './actions'

export function LoginForm() {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, {})
  return (
    <form action={action} className="stack" noValidate>
      {state.error && <div className="alert alert-error" role="alert">{state.error}</div>}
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
