'use client'

import { useId, useState } from 'react'
import type { WidgetKeyState } from '@crm/core'
import { Copy } from '@/components/icons'
import { Button, ButtonLink, Dialog, Field, Notice, Select, Switch, Textarea } from '@/components/ui'
import { Confirm, Feedback, OverlayForm, useMutation } from '@/components/customers/forms'
import { catalogAction, issueSecretAction, revokeAction, signingAction, widgetAction } from '@/app/(app)/website/actions'
import styles from '@/app/(app)/website/sites.module.css'

/** Mặc định cỡ 32 cho thanh tiêu đề thẻ; trong chân hộp thoại dùng 40 để cao bằng nút chính. */
export function CopyButton({ value, size = 32 }: { value: string, size?: 32 | 40 }) {
  const [label, setLabel] = useState('Sao chép')
  return <Button icon={<Copy />} size={size} variant="secondary" onClick={async () => {
    try {
      await navigator.clipboard.writeText(value)
      setLabel('Đã sao chép')
    } catch {
      setLabel('Hãy chọn và sao chép thủ công')
    }
  }}><span aria-live="polite">{label}</span></Button>
}

function IssueDialog({ id, kind, close }: { id: string, kind: 'token' | 'webhook', close: () => void }) {
  const form = useId()
  const { result, pending, submit } = useMutation(issueSecretAction.bind(null, id, kind))
  const token = kind === 'token'
  const secret = result.secret
  return <Dialog open width={460} dismissible={!pending && !secret} onClose={close}
    title={token ? 'Cấp token website' : 'Cấp khóa webhook'}
    actions={secret ? <><CopyButton value={secret} size={40} /><Button onClick={close}>Đã lưu</Button></> : <>
      <Button variant="secondary" disabled={pending} onClick={close}>Hủy</Button>
      <Button type="submit" form={form} loading={pending}>{token ? 'Cấp token' : 'Cấp khóa webhook'}</Button>
    </>}>
    {secret ? <div className="stack">
      <Notice tone="warning">Chỉ hiển thị một lần. Hãy sao chép và lưu trên máy chủ website trước khi đóng.</Notice>
      <code className={styles.code}>{secret}</code>
    </div> : <form id={form} onSubmit={submit} className="stack">
      <p>{token ? 'Token cũ sẽ ngừng hoạt động ngay. Widget phải được cấp lại quyền dùng key riêng.'
        : 'Khóa cũ sẽ ngừng hoạt động ngay. Cập nhật khóa mới trên máy chủ website để tiếp tục nhận bài.'}</p>
      <Feedback result={result} />
    </form>}
  </Dialog>
}

export function SecretButtons({ id, kind, issued = false }: { id: string, kind: 'token' | 'webhook', issued?: boolean }) {
  const [open, setOpen] = useState(false)
  const token = kind === 'token'
  return <>
    <Button variant={token && !issued ? 'primary' : 'secondary'} size={32} onClick={() => setOpen(true)}>
      {token ? (issued ? 'Đổi' : 'Cấp token') : 'Cấp khóa webhook'}
    </Button>
    {token && issued && <Confirm title="Thu hồi token?" label="Thu hồi" action={revokeAction.bind(null, id)}>
      Widget và API sẽ ngừng kết nối ngay. Quyền dùng key riêng của widget cũng bị thu hồi.
    </Confirm>}
    {open && <IssueDialog id={id} kind={kind} close={() => setOpen(false)} />}
  </>
}

export function SigningButton({ id, fingerprint }: { id: string, fingerprint: string | null }) {
  const [open, setOpen] = useState(false)
  const label = fingerprint ? 'Thay khóa' : 'Đăng ký khóa ký'
  return <>
    <Button size={32} variant={fingerprint ? 'secondary' : 'primary'} onClick={() => setOpen(true)}>{label}</Button>
    {open && <OverlayForm title={label} save={label} action={signingAction.bind(null, id, fingerprint)} onClose={() => setOpen(false)}>
      <Field label="Khóa công khai EC P-256" required hint="Dán khóa công khai PEM do website tạo. Giữ khóa riêng trên máy chủ website.">
        <Textarea name="publicKey" maxLength={1024} rows={6} spellCheck={false} placeholder="-----BEGIN PUBLIC KEY-----" />
      </Field>
      {fingerprint && <Notice tone="warning">Khóa cũ sẽ ngừng hoạt động và widget cần được cấp lại quyền dùng key riêng.</Notice>}
    </OverlayForm>}
  </>
}

export function CatalogButton({ id }: { id: string }) {
  const { result, pending, submit } = useMutation(catalogAction.bind(null, id))
  return <form onSubmit={submit} className={styles.check}>
    <Button type="submit" size={32} variant="secondary" loading={pending}>Kiểm tra danh mục</Button>
    <Feedback result={result} />
  </form>
}

export function WidgetForm({ id, permission }: { id: string, permission: WidgetKeyState }) {
  const [enabled, setEnabled] = useState(!!permission.connectionId)
  const { result, pending, submit } = useMutation(widgetAction.bind(null, id, permission.revision))
  if (!permission.available) return <div className="stack">
    <Notice>Cần ít nhất một API key viết bài để cấp quyền cho widget.</Notice>
    <div><ButtonLink variant="secondary" href="/goi-va-api-key">Quản lý API key</ButtonLink></div>
  </div>
  return <form onSubmit={submit} className="stack">
    <Switch name="enabled" checked={enabled} onChange={e => setEnabled(e.target.checked)}>Cho widget dùng key đã lưu trong CRM</Switch>
    {enabled && <>
      <Field label="API key viết bài" required>
        <Select name="connection" defaultValue={permission.connectionId ?? ''}>
          <option value="">Chọn API key</option>
          {permission.connections.map(key => <option value={key.id} key={key.id}>{key.name} · {key.model}</option>)}
        </Select>
      </Field>
      <Notice tone="warning">Mọi lần viết bằng key này trên widget đều tính phí vào API key của bạn.</Notice>
    </>}
    <Feedback result={result} />
    <div><Button loading={pending} type="submit">Lưu quyền widget</Button></div>
  </form>
}
