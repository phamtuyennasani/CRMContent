'use client'

import { useId, useState } from 'react'
import type { CustomerConnection } from '@crm/core'
import { ChevronLeft16, Key, Plus16, Save, Search17, X } from '@/components/icons'
import { ImageSizeField } from '@/components/providers/image-size-field'
import { Button, Checkbox, Dialog, Field, Notice, PasswordInput, Select, TextInput } from '@/components/ui'
import { connectionAction, defaultAction, removeAction, testAction } from '@/app/(app)/goi-va-api-key/actions'
import { Confirm, Feedback, useMutation } from './forms'
import styles from '@/app/(app)/goi-va-api-key/plan.module.css'

function KeyForm({ connection, close }: { connection: CustomerConnection | undefined, close: () => void }) {
  const form = useId()
  const [purpose, setPurpose] = useState(connection?.purpose ?? 'text')
  const [models, setModels] = useState<string[]>([])
  const { result, pending, submit } = useMutation(connectionAction.bind(null, connection?.id ?? null), response => {
    if (response.models) setModels(response.models)
    else close()
  })
  const ready = !!models.length
  return <Dialog open title={connection ? 'Thay API key hoặc model' : 'Thêm API key'} width={500} dismissible={!pending}
    onClose={close} actions={<>
      <Button icon={<X />} variant="secondary" disabled={pending} onClick={close}>Hủy</Button>
      {ready && <Button icon={<ChevronLeft16 />} variant="secondary" disabled={pending} onClick={() => setModels([])}>Quay lại</Button>}
      <Button icon={ready ? <Save /> : <Key />} type="submit" form={form} loading={pending}>{ready ? 'Lưu API key' : 'Kết nối'}</Button>
    </>}>
    <form className="stack" id={form} onSubmit={submit}>
      {connection && <Notice tone="warning">Nhập lại API key để chọn model. Sau khi lưu, bạn cần cấp lại quyền cho widget.</Notice>}
      <Field label="Tên nhà cung cấp" required>
        <TextInput name="name" maxLength={160} defaultValue={connection?.name} />
      </Field>
      <Field label="Base URL" required hint="Địa chỉ API tương thích OpenAI, thường kết thúc bằng /v1.">
        <TextInput name="baseUrl" type="url" maxLength={500} readOnly={ready || pending} defaultValue={connection?.baseUrl} autoComplete="off" />
      </Field>
      <Field label="API key" required>
        <PasswordInput name="apiKey" maxLength={1000} autoComplete="new-password" readOnly={ready || pending} spellCheck={false} />
      </Field>
      {ready && <>
        {connection ? <input type="hidden" name="purpose" value={purpose} /> :
          <Field label="Loại model">
            <Select name="purpose" value={purpose} onChange={e => setPurpose(e.target.value === 'image' ? 'image' : 'text')}>
              <option value="text">Viết bài</option><option value="image">Tạo ảnh</option>
            </Select>
          </Field>}
        <Field label={purpose === 'text' ? 'Model viết bài' : 'Model tạo ảnh'} required>
          <Select name="model" defaultValue={connection?.model && models.includes(connection.model) ? connection.model : ''}>
            <option value="">Chọn model</option>
            {models.map(model => <option key={model} value={model}>{model}</option>)}
          </Select>
        </Field>
        {purpose === 'image' && <ImageSizeField defaultValue={connection?.imageSize ?? ''} />}
      </>}
      <Feedback result={result} />
    </form>
  </Dialog>
}

export function KeyEditor({ connection, choose = false }: { connection?: CustomerConnection, choose?: boolean }) {
  const [open, setOpen] = useState(false)
  return <>
    <Button variant="secondary" icon={!connection && <Plus16 />} size={connection ? 32 : 40} onClick={() => setOpen(true)}>
      {connection ? (choose ? 'Chọn model' : 'Thay key') : 'Thêm API key'}
    </Button>
    {open && <KeyForm connection={connection} close={() => setOpen(false)} />}
  </>
}

function Test({ connection, close }: { connection: CustomerConnection, close: () => void }) {
  const id = useId()
  const { pending, result, submit } = useMutation(testAction.bind(null, connection.id))
  return <Dialog open title="Kiểm tra API key" width={440} dismissible={!pending} onClose={close} actions={<>
    <Button icon={<X />} disabled={pending} variant="secondary" onClick={close}>{result.message ? 'Đóng' : 'Hủy'}</Button>
    {!result.message && <Button icon={<Search17 />} type="submit" form={id} loading={pending}>Kiểm tra</Button>}
  </>}>
    <form className="stack" id={id} onSubmit={submit}>
      {!result.message && <Checkbox name="confirm" required>
        Tôi đồng ý {connection.purpose === 'image' ? 'tạo một ảnh thật' : 'gửi yêu cầu thử'} bằng {connection.model}. Nhà cung cấp có thể tính phí vào key này.
      </Checkbox>}
      <Feedback result={result} />
    </form>
  </Dialog>
}

export function KeyActions({ connection }: { connection: CustomerConnection }) {
  const [testing, setTesting] = useState(false)
  const { result, pending, submit } = useMutation(defaultAction.bind(null, connection.id))
  return <>
    <div className={styles.actions}>
      {connection.isDefault ? <KeyEditor connection={connection} choose /> :
        <form onSubmit={submit}>
          <Button size={32} variant="secondary" type="submit" loading={pending}>
            Đặt mặc định {connection.purpose === 'text' ? 'viết bài' : 'tạo ảnh'}
          </Button>
        </form>}
      <KeyEditor connection={connection} />
      <Confirm title="Xóa API key?" label="Xóa" action={removeAction.bind(null, connection.id)}>
        Xóa key của {connection.name} sẽ thu hồi quyền dùng key này của widget. Bạn cần nhập lại key nếu muốn sử dụng sau này.
      </Confirm>
      <Button size={32} className={styles.test} variant="ghost" onClick={() => setTesting(true)}>Kiểm tra</Button>
    </div>
    {testing && <Test connection={connection} close={() => setTesting(false)} />}
    <Feedback result={result} />
  </>
}
