'use client'

import { useId, useState, useTransition } from 'react'
import { ChevronLeft16, Download15, Pen14, Refresh, Save, Trash15, X } from '@/components/icons'
import { Button, Dialog, Field, Notice, Textarea } from '@/components/ui'
import { changeImage, restampAction, type ImageChange } from './actions'
import styles from './tabs.module.css'

const promptLimit = { min: 10, max: 2000 }
const altMax = 300

function useChange(jobId: string, imageId: string) {
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const run = (change: ImageChange, done?: () => void) => {
    setError('')
    start(async () => {
      const result = await changeImage(jobId, imageId, change)
      if (result.error) setError(result.error)
      else done?.()
    })
  }
  return { pending, error, setError, run }
}

/** Chữ thay thế: bút chì để sửa ngay trên thẻ ảnh. */
export function ImageAlt({ jobId, imageId, alt, locked }: { jobId: string, imageId: string, alt: string, locked: string | null }) {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(alt)
  const { pending, error, setError, run } = useChange(jobId, imageId)
  const id = useId()
  const close = () => { setEditing(false); setValue(alt); setError('') }
  if (!editing) {
    return <div className={styles.alt}>
      <span>Chữ thay thế
        <button type="button" className={styles.altEdit} disabled={!!locked} title={locked ?? 'Sửa chữ thay thế'} aria-label="Sửa chữ thay thế"
          onClick={() => { setValue(alt); setEditing(true) }}><Pen14 aria-hidden="true" /></button>
      </span>
      <p>{alt || '—'}</p>
    </div>
  }
  const trimmed = value.replace(/\s+/g, ' ').trim()
  return <form className={styles.altForm} onSubmit={event => { event.preventDefault(); run({ kind: 'alt', alt: trimmed }, () => setEditing(false)) }}>
    <label htmlFor={id}>Chữ thay thế</label>
    <Textarea id={id} rows={3} value={value} maxLength={altMax} autoFocus disabled={pending} aria-invalid={!!error || undefined}
      onChange={event => setValue(event.target.value)}
      onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); close() } }} />
    <div className={styles.altFoot}>
      <small>{value.length}/{altMax}</small>
      <Button icon={<X />} size={32} variant="ghost" disabled={pending} onClick={close}>Hủy</Button>
      <Button icon={<Save />} size={32} type="submit" loading={pending} disabled={!trimmed || trimmed === alt}>Lưu</Button>
    </div>
    {error && <p className={styles.imageError} role="alert">{error}</p>}
  </form>
}

/** Đóng lại logo, khung của website cho mọi ảnh của bài. Không gọi AI nên không tốn tiền ảnh. */
export function RestampButton({ jobId, locked }: { jobId: string, locked: string | null }) {
  const [open, setOpen] = useState(false)
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  const [done, setDone] = useState<number | null>(null)
  const close = () => { if (!pending) { setOpen(false); setError('') } }
  return <>
    {done !== null && <span className={styles.restamped} role="status">{done ? `Đã đóng lại ${done} ảnh` : 'Không có ảnh nào cần đóng lại'}</span>}
    <Button size={32} variant="secondary" icon={<Refresh />} disabled={!!locked} title={locked ?? undefined}
      onClick={() => { setDone(null); setOpen(true) }}>Đóng lại logo, khung</Button>
    {open && <Dialog open width={480} onClose={close} dismissible={!pending} title="Đóng lại logo, khung cho ảnh của bài"
      actions={<>
        <Button icon={<ChevronLeft16 />} variant="secondary" disabled={pending} onClick={close}>Quay lại</Button>
        <Button icon={<Refresh />} loading={pending} onClick={() => start(async () => {
          const result = await restampAction(jobId)
          if (result.error) setError(result.error)
          else { setDone(result.changed ?? 0); setOpen(false) }
        })}>Đóng lại</Button>
      </>}>
      <div className="stack">
        <p>CRM áp dụng cài đặt logo và khung ảnh hiện tại của website cho các ảnh trong bài. CRM dùng lại ảnh gốc nên bạn không mất phí tạo ảnh mới. Nếu bạn đã tắt cả hai, ảnh sẽ trở về bản gốc.</p>
        <Notice>Mỗi ảnh có địa chỉ mới. Bài đã giao cần cập nhật ảnh trực tiếp trên website.</Notice>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Dialog>}
  </>
}

export interface ImageActionProps {
  jobId: string
  imageId: string
  name: string
  status: string
  prompt: string
  url: string | null
  fileName: string | null
  /** Lý do không sửa được ảnh lúc này (bài đang giao...). */
  locked: string | null
  /** Lý do không tạo lại được (key riêng, hết lượt...). */
  noRegenerate: string | null
  /** Credit sẽ giữ cho một lần tạo lại (gói Credit). */
  quote: string | null
  /** Credit đang giữ cho lần tạo lại này. */
  held: string | null
  left: number
  /** Bài đã chọn không dùng Credit mua thêm. */
  planOnly: boolean
}

const credit = (value: string) => Number(value).toLocaleString('vi-VN', { maximumFractionDigits: 2 })

export function ImageActions(props: ImageActionProps) {
  const { jobId, imageId, name, status, url, fileName, locked } = props
  const [dialog, setDialog] = useState<'regenerate' | 'remove' | null>(null)
  const [prompt, setPrompt] = useState(props.prompt)
  const { pending, error, setError, run } = useChange(jobId, imageId)
  const promptId = useId()
  const lower = name.toLowerCase()
  const close = () => { if (!pending) { setDialog(null); setError('') } }
  const open = (kind: 'regenerate' | 'remove') => { setPrompt(props.prompt); setError(''); setDialog(kind) }
  const download = url
    ? <a className="btn btn-32 btn-s btn-icon" href={url} download={fileName ?? true} aria-label={'Tải ' + lower} title={'Tải ' + lower}><Download15 /></a>
    : <Button size={32} variant="secondary" icon={<Download15 />} disabled aria-label={'Tải ' + lower} />

  let main
  if (status === 'queued') {
    main = <Button size={32} variant="secondary" loading={pending} onClick={() => run({ kind: 'cancel' })}>Hủy tạo lại</Button>
  } else if (status === 'generating') {
    main = <Button size={32} variant="secondary" disabled title="Ảnh đang được tạo nên không hủy được nữa">Đang tạo lại…</Button>
  } else if (status === 'removed') {
    main = <Button size={32} variant="secondary" loading={pending} disabled={!!locked} title={locked ?? undefined} onClick={() => run({ kind: 'restore' })}>Đưa lại vào bài</Button>
  } else {
    const reason = locked ?? props.noRegenerate
    main = <Button size={32} variant="secondary" disabled={!!reason} title={reason ?? undefined} onClick={() => open('regenerate')}>
      {url ? 'Sửa mô tả và tạo lại' : 'Sửa mô tả và tạo ảnh'}</Button>
  }
  const removable = status === 'ready' || status === 'failed'
  const length = prompt.trim().length

  return <>
    {status === 'queued' && props.held && <p className={styles.hold}>Giữ {credit(props.held)} Credit · hoàn lại nếu hủy</p>}
    {error && !dialog && <p className={styles.imageError} role="alert">{error}</p>}
    <div className={styles.imageActions}>
      {main}
      {download}
      <Button size={32} variant="secondary" icon={<Trash15 />} aria-label={`Bỏ ${lower} khỏi bài`}
        disabled={!removable || !!locked} title={locked ?? (removable ? `Bỏ ${lower} khỏi bài` : status === 'removed' ? 'Ảnh đã bỏ khỏi bài' : 'Ảnh đang tạo lại')}
        onClick={() => open('remove')} />
    </div>

    {dialog === 'regenerate' && <Dialog open width={520} onClose={close} dismissible={!pending} title={`Sửa mô tả và tạo lại ${lower}`}
      actions={<>
        <Button icon={<ChevronLeft16 />} variant="secondary" disabled={pending} onClick={close}>Quay lại</Button>
        <Button type="submit" form={promptId + 'f'} icon={<Refresh />} loading={pending}
          disabled={length < promptLimit.min || length > promptLimit.max}>Tạo lại ảnh</Button>
      </>}>
      <form id={promptId + 'f'} className="stack" onSubmit={event => {
        event.preventDefault()
        run({ kind: 'regenerate', prompt: prompt.trim() }, () => setDialog(null))
      }}>
        <Field label="Mô tả ảnh (tiếng Anh)" hint="Mô tả cảnh, chủ thể, góc chụp. Không yêu cầu chữ hay logo trong ảnh."
          counter={`${length}/${promptLimit.max}`}>
          <Textarea id={promptId} rows={6} value={prompt} maxLength={promptLimit.max} autoFocus disabled={pending}
            onChange={event => setPrompt(event.target.value)} />
        </Field>
        <Notice>
          {url ? 'Ảnh cũ vẫn nằm trong bài tới khi có ảnh mới. Tạo lỗi thì giữ ảnh cũ.' : 'Ảnh sẽ được thêm vào bài khi tạo xong.'}
          {props.quote && <> Tạm giữ <strong>{credit(props.quote)} Credit</strong>, có ảnh mới thì trừ theo giá của model, lỗi thì hoàn lại.{props.planOnly && ' Bài này đã chọn không dùng Credit mua thêm.'}</>}
          {' '}Còn {props.left} lần tạo lại cho ảnh này.
        </Notice>
        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </Dialog>}

    {dialog === 'remove' && <Dialog open width={450} onClose={close} dismissible={!pending} title={`Bỏ ${lower} khỏi bài`}
      actions={<>
        <Button icon={<ChevronLeft16 />} variant="secondary" disabled={pending} onClick={close}>Quay lại</Button>
        <Button variant="danger" loading={pending} onClick={() => run({ kind: 'remove' }, () => setDialog(null))}>Bỏ ảnh</Button>
      </>}>
      <div className="stack">
        <p>{name === 'Ảnh đại diện'
          ? 'Bài sẽ không còn ảnh đại diện khi xuất hoặc gửi về website.'
          : 'Ảnh không còn nằm trong nội dung khi xuất hoặc gửi về website.'} Bạn có thể đưa ảnh lại vào bài sau. Bài đã gửi trước đó trên website không đổi.</p>
        {error && <Notice tone="error">{error}</Notice>}
      </div>
    </Dialog>}
  </>
}
