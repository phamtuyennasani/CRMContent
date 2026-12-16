'use client'

import { useId, useState, useTransition } from 'react'
import type { ReceiverFile } from '@crm/core'
import { Copy } from '@/components/icons'
import { Button, Dialog, Field, Notice, Textarea } from '@/components/ui'
import { Confirm, Feedback, OverlayForm, useMutation } from '@/components/customers/forms'
import { catalogAction, issueSecretAction, receiverCodeAction, revokeAction, signingAction } from '@/app/(app)/website/actions'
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
      {token ? <>
        <Notice tone="warning">Chỉ hiển thị một lần. Hãy sao chép và lưu trên máy chủ website trước khi đóng.</Notice>
        <code className={styles.code}>{secret}</code>
      </> : <>
        <Notice tone="info">Đã cấp khóa mới. Bấm "Code nhận bài" ở bước 3 để lấy code đã gắn khóa này và thay code cũ trên website. Website tự viết code thì sao chép khóa bên dưới.</Notice>
        <code className={styles.code}>{secret}</code>
      </>}
    </div> : <form id={form} onSubmit={submit} className="stack">
      <p>{token ? 'Token cũ sẽ ngừng hoạt động ngay. Cập nhật token mới trong AIConfig của widget và máy chủ website.'
        : 'Khóa cũ sẽ ngừng hoạt động ngay. Cần thay code nhận bài trên website bằng code mới để tiếp tục nhận bài.'}</p>
      <Feedback result={result} />
    </form>}
  </Dialog>
}

export function SecretButtons({ id, kind, issued = false }: { id: string, kind: 'token' | 'webhook', issued?: boolean }) {
  const [open, setOpen] = useState(false)
  const token = kind === 'token'
  return <>
    <Button variant={token && !issued ? 'primary' : 'secondary'} size={32} onClick={() => setOpen(true)}>
      {token ? (issued ? 'Đổi' : 'Cấp token') : issued ? 'Cấp lại khóa' : 'Cấp khóa webhook'}
    </Button>
    {token && issued && <Confirm title="Thu hồi token?" label="Thu hồi" action={revokeAction.bind(null, id)}>
      Widget và API sẽ ngừng kết nối ngay.
    </Confirm>}
    {open && <IssueDialog id={id} kind={kind} close={() => setOpen(false)} />}
  </>
}

/** Các tệp Laravel: mỗi tệp một khối code có nút sao chép riêng. */
export function ReceiverFiles({ files }: { files: ReceiverFile[] }) {
  return <div className={styles.files}>{files.map(file => <section key={file.name}>
    <header><code>{file.name}</code><small>{file.action === 'create' ? 'Tạo tệp mới' : 'Thêm vào tệp có sẵn'}</small>
      <CopyButton value={file.code} /></header>
    <pre className={file.action === 'create' ? styles.receiver : styles.snippet}>{file.code}</pre>
  </section>)}</div>
}

/** Xem và sao chép code nhận bài đã gắn khóa webhook (PHP thuần hoặc Laravel). Code chỉ được lấy khi bấm. */
export function ReceiverCodeButton({ id }: { id: string }) {
  const [open, setOpen] = useState(false)
  const [kit, setKit] = useState<'php' | 'laravel'>('php')
  const [pending, start] = useTransition()
  const [result, setResult] = useState<{ php?: string, laravel?: ReceiverFile[], error?: string }>({})
  const show = () => {
    setOpen(true)
    setResult({})
    start(async () => setResult(await receiverCodeAction(id)))
  }
  return <>
    <Button variant="secondary" size={32} loading={pending && !open} onClick={show}>Code nhận bài</Button>
    {open && <Dialog open width={760} onClose={() => setOpen(false)} title="Code nhận bài"
      actions={<>{kit === 'php' && result.php && <CopyButton value={result.php} size={40} />}<Button onClick={() => setOpen(false)}>Đóng</Button></>}>
      <div className="stack">
        <div className={styles.kits} role="group" aria-label="Nền tảng">
          {(['php', 'laravel'] as const).map(value => <Button key={value} size={32} variant={kit === value ? 'primary' : 'secondary'}
            aria-pressed={kit === value} onClick={() => setKit(value)}>{value === 'php' ? 'PHP thuần' : 'Laravel'}</Button>)}
        </div>
        <p>{kit === 'php'
          ? 'Lưu thành file, ví dụ crm-webhook.php, sửa thư mục ảnh và viết hàm crm_save_article, đặt lên website rồi khai báo URL của file ở bước 3.'
          : 'Thêm hoặc tạo các tệp dưới đây, viết hàm saveArticle, chạy php artisan storage:link rồi khai báo URL https://ten-mien/crm/webhook ở bước 3. Xem thêm mục 7 của tab Hướng dẫn tích hợp.'}
          {' '}Code có khóa webhook: không đưa lên kho mã công khai.</p>
        {result.error && <Notice tone="error">{result.error}</Notice>}
        {pending ? <p>Đang tạo code…</p> : kit === 'php' ? result.php && <pre className={styles.receiver}>{result.php}</pre>
          : result.laravel && <ReceiverFiles files={result.laravel} />}
      </div>
    </Dialog>}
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
