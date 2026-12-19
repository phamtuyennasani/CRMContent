'use client'

import { useEffect, useId, useState } from 'react'
import { signingAction } from '@/app/(app)/website/actions'
import { Feedback, useMutation, type FieldErrors } from '@/components/customers/forms'
import { Download15, Key, X } from '@/components/icons'
import { Button, Dialog, Field, Notice, Textarea } from '@/components/ui'
import { generateSigningKey } from './signing-key'
import styles from '@/app/(app)/website/sites.module.css'

type Props = { id: string, domain: string, fingerprint: string | null, required: boolean }
type Download = { url: string, filename: string, publicKey: string }

function SigningDialog({ id, domain, fingerprint, required, close }: Props & { close: () => void }) {
  const form = useId()
  // Giữ vân tay lúc mở hộp thoại để một lần làm mới trang không ghi đè khóa của người khác.
  const [expected] = useState(fingerprint)
  const [manual, setManual] = useState(false)
  const [file, setFile] = useState<Download>()
  const [unavailable, setUnavailable] = useState(false)
  const [downloaded, setDownloaded] = useState(false)

  useEffect(() => {
    let active = true
    let url: string | undefined
    async function create() {
      const pair = await generateSigningKey()
      const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pair.publicKey))
      const prefix = Array.from(new Uint8Array(hash, 0, 4), byte => byte.toString(16).padStart(2, '0')).join('')
      if (!active) return
      url = URL.createObjectURL(new Blob([pair.privateKey], { type: 'application/octet-stream' }))
      setFile({ url, filename: `crm-${domain.replace(/[^a-z0-9.-]/gi, '-')}-${prefix}.pem`, publicKey: pair.publicKey })
    }
    create().catch(() => {
      if (active) setUnavailable(true)
    })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [domain])

  const { pending, submit, result, errors, clear } = useMutation(signingAction.bind(null, id, expected), close, {
    prepare(data): FieldErrors {
      if (!manual) {
        if (!file || !downloaded) return { publicKey: 'Tải và lưu khóa riêng trước khi kích hoạt.' }
        data.set('publicKey', file.publicKey)
      } else if (!/^-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----$/.test(String(data.get('publicKey')).trim())) {
        return { publicKey: 'Chỉ dán khóa công khai PEM bắt đầu bằng -----BEGIN PUBLIC KEY-----.' }
      }
      return {}
    },
  })

  return <Dialog open width={510} title={expected ? 'Thay khóa ký API' : 'Tạo khóa ký API'} onClose={close} dismissible={!pending}
    actions={<>
      <Button icon={<X />} variant="secondary" onClick={close} disabled={pending}>Hủy</Button>
      <Button icon={<Key />} type="submit" form={form} loading={pending} disabled={!manual && (!file || !downloaded)}>
        {manual ? (expected ? 'Xác nhận thay khóa' : 'Đăng ký khóa') : (expected ? 'Đã lưu, thay khóa' : 'Đã lưu, kích hoạt')}
      </Button>
    </>}>
    <form id={form} className={styles.signing} onSubmit={submit} noValidate>
      <div className={styles.methods} role="group" aria-label="Cách đăng ký khóa ký">
        <button type="button" aria-pressed={!manual} disabled={pending} onClick={() => setManual(false)}>Tạo trên CRM</button>
        <button type="button" aria-pressed={manual} disabled={pending} onClick={() => setManual(true)}>Dùng khóa có sẵn</button>
      </div>
      {manual ? <Field label="Khóa công khai EC P-256" required error={errors.publicKey} hint="Giữ khóa riêng trên máy chủ website.">
        <Textarea name="publicKey" maxLength={1024} rows={5} spellCheck={false} placeholder="-----BEGIN PUBLIC KEY-----"
          disabled={pending} onChange={() => clear('publicKey')} />
      </Field> : unavailable ? <Notice tone="error">
        Không thể tạo khóa trong trình duyệt này. Mở CRM qua HTTPS hoặc chọn “Dùng khóa có sẵn”.
      </Notice> : !file ? <p role="status">Đang tạo cặp khóa…</p> : <>
        <div className={styles.keyFile}>
          <span className={styles.icon}><Key /></span>
          <div><strong>Khóa riêng · EC P-256</strong><small>{file.filename}</small></div>
          <a className={`btn btn-40 ${downloaded ? 'btn-s' : 'btn-p'}`} href={file.url} download={file.filename}
            onClick={() => setDownloaded(true)}><Download15 />{downloaded ? 'Tải lại' : 'Tải tệp .pem'}</a>
        </div>
        <p>Lưu tệp trên máy chủ <strong>{domain}</strong>, bên ngoài thư mục công khai. Chỉ kích hoạt sau khi bạn đã lưu tệp.</p>
        <p className={styles.privateHint}>CRM chỉ lưu khóa công khai. Sau khi đóng cửa sổ này, bạn không thể tải lại khóa riêng.</p>
      </>}
      {expected && <Notice tone="warning">Khi bạn xác nhận, khóa cũ sẽ ngừng hoạt động ngay. Cập nhật khóa riêng trên máy chủ để tiếp tục gọi API.</Notice>}
      {!expected && !required && <Notice tone="warning">Sau khi kích hoạt, máy chủ website phải ký mọi yêu cầu API. Chỉ gửi token sẽ không đủ.</Notice>}
      <Feedback result={result} />
    </form>
  </Dialog>
}

export function SigningButton(props: Props) {
  const [open, setOpen] = useState(false)
  return <>
    <Button size={32} icon={<Key />} variant={props.fingerprint ? 'secondary' : 'primary'} onClick={() => setOpen(true)}>
      {props.fingerprint ? 'Thay khóa ký' : 'Tạo khóa ký'}
    </Button>
    {open && <SigningDialog {...props} close={() => setOpen(false)} />}
  </>
}
