'use client'

import { useState } from 'react'
import type { ListedModel, Purpose } from '@crm/core'
import { routes } from '@crm/core/mode'
import { Check13, Check16, Check16Bold, Key, Plus, Search17, X } from '@/components/icons'
import { Button, Checkbox, Dialog, Field, Notice, PasswordInput, TextInput } from '@/components/ui'
import { connect, saveModels } from '@/app/(app)/nha-cung-cap-api/actions'
import type { ProviderConnection } from '@/server/providers'
import { useOperation } from './use-operation'
import { ImageSizeField } from './image-size-field'
import { number } from './format'
import styles from '@/app/(app)/nha-cung-cap-api/providers.module.css'
import { useAppRouter } from '@/components/shell/navigation'

type Source = { name: string, code: string, models: ListedModel[] }

function Steps({ step, purpose }: { step: number, purpose: Purpose }) {
  const labels = ['Kết nối', purpose === 'image' ? 'Model tạo ảnh' : 'Model viết bài']
  return <ol className={styles.steps}>
    {labels.map((label, index) => (
      <li key={label} aria-current={index === step ? 'step' : undefined}>
        <span data-done={index < step}>{index < step ? <Check13 /> : index + 1}</span>{label}
      </li>
    ))}
  </ol>
}

export function ConnectionFields({ provider }: { provider?: ProviderConnection }) {
  const [address, setAddress] = useState(provider?.baseUrl ?? '')
  const keepKey = !!provider && address.trim().replace(/\/+$/, '') === provider.baseUrl
  return <>
    <Field label="Tên nhà cung cấp" required>
      <TextInput name="name" defaultValue={provider?.name} maxLength={160} autoComplete="off" />
    </Field>
    <Field label="Base URL" required>
      <TextInput name="baseUrl" type="url" maxLength={500} placeholder="https://api.example.com/v1"
        value={address} onChange={event => setAddress(event.target.value)} />
    </Field>
    <Field label={provider ? 'API key mới' : 'API key'} required={!keepKey}
      hint={keepKey ? 'Để trống để giữ key hiện tại.' : provider ? 'Nhập key cho Base URL mới.' : 'Sau khi lưu, bạn chỉ thấy 4 ký tự cuối của key.'}>
      <PasswordInput name="apiKey" autoComplete="new-password" maxLength={1000}
        placeholder={keepKey ? '••••••••' + provider.suffix : undefined} />
    </Field>
  </>
}

export function NewProvider({ returnTo, purpose }: { returnTo: string, purpose: Purpose }) {
  const router = useAppRouter()
  const [source, setSource] = useState<Source>()
  const { pending, run, error } = useOperation()
  const close = () => router.replace(source ? routes.providers + '?ncc=' + encodeURIComponent(source.code) : returnTo, { scroll: false })

  if (source) return <ModelPicker source={source} purpose={purpose} close={close} connecting />

  const title = purpose === 'image' ? 'Kết nối API tạo ảnh' : 'Kết nối API viết bài'

  return (
    <div className={styles.wizard}>
      <Dialog open width={620} title={title} onClose={close} dismissible={!pending} actions={<>
        <Button icon={<X />} variant="ghost" disabled={pending} onClick={close}>Hủy</Button>
        <Button icon={<Key />} type="submit" form="connect-provider" loading={pending}>Kết nối</Button>
      </>}>
        <Steps step={0} purpose={purpose} />
        <form id="connect-provider" className="stack" onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          run(() => connect(purpose, data), result => setSource({
            name: String(data.get('name')).trim(), code: result.code, models: result.models.map(id => ({ id, saved: {} })),
          }))
        }}>
          <p className={styles.hint}>Dùng API tương thích OpenAI. CRM lấy danh sách model từ /models
            {purpose === 'image' ? ' và không tạo ảnh thử.' : ' để bạn chọn model viết bài.'}</p>
          <ConnectionFields />
          {error && <Notice tone="error">{error}</Notice>}
        </form>
      </Dialog>
    </div>
  )
}

export function ModelPicker({ source, purpose, close, connecting }: {
  source: Source, purpose: Purpose, close: () => void, connecting?: boolean
}) {
  const { pending, run, error } = useOperation()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [size, setSize] = useState('')
  const text = purpose === 'text'
  const group = text ? 'viết bài' : 'tạo ảnh'
  const filtered = source.models.filter(item => item.id.toLowerCase().includes(query.trim().toLowerCase()))
  return (
    <div className={styles.wizard}>
      <Dialog open width={620} title={'Chọn model ' + group}
        onClose={close} dismissible={!pending} actions={<>
          <Button icon={!connecting && <X />} variant="ghost" disabled={pending} onClick={close}>{connecting ? 'Chọn sau' : 'Hủy'}</Button>
          <Button icon={connecting ? <Check16 /> : <Plus />} disabled={!selected.length} loading={pending} onClick={() =>
            run(() => saveModels(source.code, purpose, selected, size), close)}>
            {connecting ? 'Hoàn tất' : 'Thêm model'}
          </Button>
        </>}>
        {connecting && <Steps step={1} purpose={purpose} />}
        <div className={styles.picker}>
          <p className={styles.connected}><Check16Bold />Đã kết nối {source.name} · lấy về {number(source.models.length)} model</p>
          <p>Chọn model dùng để <strong>{group}</strong>. Nhà cung cấp không cho biết loại model nên bạn tự chọn đúng nhóm.</p>
          {!text && <ImageSizeField value={size} onChange={event => setSize(event.target.value)} />}
          <div className={styles.row}>
            <TextInput type="search" icon={<Search17 />} aria-label="Tìm model" placeholder="Tìm model"
              value={query} onChange={event => setQuery(event.target.value)} />
            <strong className={styles.selected} aria-live="polite">Đã chọn {number(selected.length)}</strong>
          </div>
          <div className={styles.choices}>
            {filtered.map(({ id, saved }) => (
              <Checkbox key={id} checked={!!saved[purpose] || selected.includes(id)} disabled={!!saved[purpose] || pending}
                onChange={event => setSelected(event.target.checked ? [...selected, id] : selected.filter(code => code !== id))}>
                {id}{saved[purpose] && ' · Đã thêm'}
              </Checkbox>
            ))}
            {!filtered.length && <p>Không tìm thấy model phù hợp.</p>}
          </div>
          <span className={styles.hint}>{number(filtered.length)} trên {number(source.models.length)} model{query.trim() && ' khớp “' + query.trim() + '”'}</span>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      </Dialog>
    </div>
  )
}
