'use client'

import { useId, useState, useTransition, type ReactNode } from 'react'
import type { RetentionImpact } from '@crm/core'
import { Save, Trash15, X } from '@/components/icons'
import { Button, Dialog, Field, Notice, PasswordInput } from '@/components/ui'

type Failure = { error: string, code?: string, impact?: RetentionImpact }
type Result = { done: true } | Failure

type Props = {
  children?: ReactNode
  submitLabel?: string
  submitIcon?: ReactNode
  onClose: () => void
  onConfirm: (password: string, confirmDeletion: boolean) => Promise<Result>
}

export function SecurityDialog({ children, submitLabel = 'Lưu thay đổi', submitIcon = <Save />, onClose, onConfirm }: Props) {
  const id = useId()
  const [pending, startTransition] = useTransition()
  const [failure, setFailure] = useState<Failure>()
  const [warning, setWarning] = useState('')
  const passwordError = failure?.code === 'wrong_password'

  return (
    <Dialog open onClose={onClose} dismissible={!pending} width={440}
      title={warning ? 'Xác nhận xóa dữ liệu' : 'Xác nhận bảo mật'}
      actions={(
        <>
          <Button icon={<X />} variant="secondary" disabled={pending} onClick={onClose}>Hủy</Button>
          <Button icon={warning ? <Trash15 /> : submitIcon} type="submit" form={id} variant={warning ? 'danger' : 'primary'} loading={pending}>
            {warning ? 'Xác nhận xóa và lưu' : submitLabel}
          </Button>
        </>
      )}>
      <form method="post" id={id} className="stack" onSubmit={event => {
        event.preventDefault()
        const password = String(new FormData(event.currentTarget).get('password') ?? '')
        startTransition(async () => {
          const result = await onConfirm(password, Boolean(warning))
          if ('done' in result) return onClose()
          if (result.impact) {
            // Thông báo từ core đã ghi rõ số bài và số lượt giao sẽ mất.
            setWarning(result.error)
            setFailure(undefined)
          } else {
            setWarning('')
            setFailure(result)
          }
        })
      }}>
        {warning && <Notice tone="warning">{warning}</Notice>}
        <div hidden={Boolean(warning)}>
          <div className="stack">
            {children}
            {failure && !passwordError && <Notice tone="error">{failure.error}</Notice>}
            <Field label="Nhập lại mật khẩu" error={passwordError && failure.error}>
              <PasswordInput name="password" autoComplete="current-password" required maxLength={256}
                readOnly={pending} onChange={() => setFailure(undefined)} />
            </Field>
          </div>
        </div>
      </form>
    </Dialog>
  )
}
