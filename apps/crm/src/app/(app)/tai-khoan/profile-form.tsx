'use client'

import { useState, useTransition } from 'react'
import type { EmailChallengeInfo } from '@crm/core'
import { Check12, Check16, Edit, Mail, Plus16, Save, SendBold, X } from '@/components/icons'
import { Badge, Button, Dialog, Field, Notice, TextInput } from '@/components/ui'
import { SecurityDialog } from '@/components/settings/security-dialog'
import { confirmEmailChange, requestEmailChange, saveName } from './actions'
import styles from './account.module.css'

export function ProfileForm({ name, username }: { name: string, username: string }) {
  const [draft, setDraft] = useState(name)
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState(false)
  return (
    <>
      <form method="post" className={styles.profile} onSubmit={event => {
        event.preventDefault()
        setOpen(true)
      }}>
        <Field label="Tên hiển thị">
          <TextInput name="displayName" value={draft} maxLength={80} required onChange={event => {
            setDraft(event.target.value)
            setSaved(false)
          }} />
        </Field>
        <Field label="Tên đăng nhập" hint="Không đổi được.">
          <TextInput value={username} readOnly disabled autoComplete="username" />
        </Field>
        <div className={styles.save}>
          <Button icon={<Save saved={saved} />} type="submit">Lưu thông tin</Button>
          {saved && <span className={styles.match} role="status"><Check12 /> Đã lưu thông tin.</span>}
        </div>
      </form>
      {open && (
        <SecurityDialog submitLabel="Lưu thông tin" onClose={() => setOpen(false)} onConfirm={async password => {
          const result = await saveName(draft, password)
          if ('done' in result) {
            setDraft(result.displayName)
            setSaved(true)
          }
          return result
        }} />
      )}
    </>
  )
}

function VerifyEmail({ challenge, onClose, onSuccess }: {
  challenge: EmailChallengeInfo
  onClose: () => void
  onSuccess: () => void
}) {
  const [pending, startTransition] = useTransition()
  const [error, setError] = useState('')
  return (
    <Dialog open title="Xác minh email" width={440} onClose={onClose} dismissible={!pending}
      actions={(
        <>
          <Button icon={<X />} variant="secondary" onClick={onClose} disabled={pending}>Hủy</Button>
          <Button icon={<Check16 />} type="submit" form="verify-email" loading={pending}>Xác minh</Button>
        </>
      )}>
      <form method="post" id="verify-email" className="stack" onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        startTransition(async () => {
          const result = await confirmEmailChange({
            challengeId: challenge.challengeId,
            code: String(data.get('code') ?? ''),
            currentCode: String(data.get('currentCode') ?? ''),
          })
          if ('error' in result) setError(result.error)
          else onSuccess()
        })
      }}>
        <p>Mã gồm 8 chữ số, có hiệu lực trong {Math.ceil(challenge.expiresInSeconds / 60)} phút.</p>
        <Field label={`Mã gửi tới email mới · ${challenge.emailHint}`}>
          <TextInput name="code" inputMode="numeric" autoComplete="one-time-code" required readOnly={pending} />
        </Field>
        {challenge.currentEmailHint && (
          <Field label={`Mã gửi tới email hiện tại · ${challenge.currentEmailHint}`}>
            <TextInput name="currentCode" inputMode="numeric" autoComplete="off" required readOnly={pending} />
          </Field>
        )}
        {error && <Notice tone="error">{error}</Notice>}
        <p>Đổi email sẽ đăng xuất các phiên khác và xóa danh sách thiết bị tin cậy.</p>
      </form>
    </Dialog>
  )
}

export function EmailForm({ email, verified }: { email: string | null, verified: boolean }) {
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState('')
  const [challenge, setChallenge] = useState<EmailChallengeInfo>()
  const [saved, setSaved] = useState(false)
  return (
    <div className={styles.profile}>
      <div className={styles.email}>
        <span className={styles.mailIcon}><Mail /></span>
        <div>
          <strong>{email || 'Chưa có email'}</strong>
          {verified ? <Badge status="success" icon={<Check12 />}>Đã xác minh</Badge> : <Badge>Chưa xác minh</Badge>}
        </div>
        <Button icon={email ? <Edit /> : <Plus16 />} size={32} variant="secondary" onClick={() => {
          setDraft(!verified && email ? email : '')
          setSaved(false)
          setOpen(true)
        }}>{email ? 'Đổi email' : 'Thêm email'}</Button>
      </div>
      <p className="hint">{verified ? 'Đổi email cần nhập mã gửi tới email mới và cả email cũ.'
        : 'Nhập mã gửi tới email mới để xác minh địa chỉ nhận OTP.'}</p>
      {saved && <Notice>Đã xác minh email nhận OTP.</Notice>}
      {open && (
        <SecurityDialog submitLabel="Gửi mã" submitIcon={<SendBold />} onClose={() => setOpen(false)} onConfirm={async password => {
          const result = await requestEmailChange(draft, password)
          if ('error' in result) return result
          setChallenge(result.challenge)
          return { done: true }
        }}>
          <Field label="Email nhận OTP mới">
            <TextInput name="email" type="email" autoComplete="email" maxLength={254} required
              value={draft} onChange={event => setDraft(event.target.value)} />
          </Field>
        </SecurityDialog>
      )}
      {challenge && (
        <VerifyEmail challenge={challenge} onClose={() => setChallenge(undefined)} onSuccess={() => {
          setChallenge(undefined)
          setSaved(true)
        }} />
      )}
    </div>
  )
}
