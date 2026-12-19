'use client'

import { useState, useTransition } from 'react'
import { Check12, Key } from '@/components/icons'
import { Button, Field, Notice, PasswordInput } from '@/components/ui'
import { changePasswordAction } from './actions'
import styles from './account.module.css'

function Strength({ value }: { value: string }) {
  const score = !value ? 0 : value.length < 8 ? 1 : value.length < 12 ? 2 : value.length >= 16 && /\d/.test(value)
    && /\p{L}/u.test(value) && /[^\p{L}\d]/u.test(value) ? 4 : 3
  const label = ['', 'Yếu', 'Chưa đủ dài', 'Tốt', 'Rất tốt'][score]
  return (
    <span aria-live="polite" className={styles.strength}>
      <span aria-hidden="true" data-score={score}>
        {[1, 2, 3, 4].map(level => <i key={level} data-filled={level <= score} />)}
      </span>
      {score ? `${label} · tối thiểu 12 ký tự` : 'Tối thiểu 12 ký tự'}
    </span>
  )
}

export function PasswordForm() {
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [pending, startTransition] = useTransition()
  const [result, setResult] = useState<Awaited<ReturnType<typeof changePasswordAction>>>()
  const mismatch = Boolean(confirm && confirm !== next)
  return (
    <form method="post" className="stack" onChange={() => setResult(undefined)} onSubmit={event => {
      event.preventDefault()
      const form = event.currentTarget
      startTransition(async () => {
        const result = await changePasswordAction(new FormData(form))
        setResult(result)
        if ('done' in result) {
          form.reset()
          setNext('')
          setConfirm('')
        }
      })
    }}>
      <div className={styles.passwords}>
        <Field label="Mật khẩu hiện tại">
          <PasswordInput name="current" autoComplete="current-password" maxLength={256} required readOnly={pending} />
        </Field>
        <Field label="Mật khẩu mới" hint={<Strength value={next} />}>
          <PasswordInput name="next" autoComplete="new-password" minLength={12} maxLength={256} required
            value={next} onChange={event => setNext(event.target.value)} readOnly={pending} />
        </Field>
        <Field label="Nhập lại mật khẩu mới" error={mismatch && 'Hai lần nhập mật khẩu mới không khớp.'}
          hint={confirm && !mismatch && <span className={styles.match}><Check12 /> Khớp</span>}>
          <PasswordInput name="confirm" autoComplete="new-password" maxLength={256} required
            value={confirm} onChange={event => setConfirm(event.target.value)} readOnly={pending} />
        </Field>
      </div>
      {result && ('error' in result ? <Notice tone="error">{result.error}</Notice>
        : <Notice>Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.</Notice>)}
      <div><Button icon={<Key />} type="submit" disabled={mismatch} loading={pending}>Đổi mật khẩu</Button></div>
    </form>
  )
}
