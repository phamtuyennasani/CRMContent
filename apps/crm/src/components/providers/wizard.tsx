'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ListedModel, Purpose } from '@crm/core'
import { routes } from '@crm/core/mode'
import { Check16Bold, Check13, Search17 } from '@/components/icons'
import { Button, Checkbox, Dialog, Field, Notice, PasswordInput, TextInput } from '@/components/ui'
import { connect, saveModels } from '@/app/(app)/nha-cung-cap-api/actions'
import { useOperation } from './use-operation'
import { number } from './format'
import styles from '@/app/(app)/nha-cung-cap-api/providers.module.css'

type Source = { name: string, code: string, models: ListedModel[] }

function Steps({ step }: { step: number }) {
  return <ol className={styles.steps}>
    {['Kết nối', 'Model viết bài', 'Model tạo ảnh'].map((label, index) => (
      <li key={label} aria-current={index === step ? 'step' : undefined}>
        <span data-done={index < step}>{index < step ? <Check13 /> : index + 1}</span>{label}
      </li>
    ))}
  </ol>
}

export function NewProvider({ returnTo }: { returnTo: string }) {
  const router = useRouter()
  const [source, setSource] = useState<Source>()
  const [purpose, setPurpose] = useState<Purpose>('text')
  const { pending, run, error } = useOperation()
  const close = () => router.replace(source ? routes.providers + '?ncc=' + encodeURIComponent(source.code) : returnTo, { scroll: false })

  if (source) return <ModelPicker key={purpose} source={source} purpose={purpose} close={close}
    next={purpose === 'text' ? () => setPurpose('image') : close} />

  return (
    <div className={styles.wizard}>
      <Dialog open width={620} title="Thêm nhà cung cấp" onClose={close} dismissible={!pending} actions={<>
        <Button variant="ghost" disabled={pending} onClick={close}>Hủy</Button>
        <Button type="submit" form="connect-provider" loading={pending}>Kết nối</Button>
      </>}>
        <Steps step={0} />
        <form id="connect-provider" className="stack" onSubmit={event => {
          event.preventDefault()
          const data = new FormData(event.currentTarget)
          run(() => connect(data), result => setSource({
            name: String(data.get('name')).trim(), code: result.code, models: result.models.map(id => ({ id, saved: {} })),
          }))
        }}>
          <Field label="Tên nhà cung cấp" required><TextInput name="name" maxLength={160} autoComplete="off" /></Field>
          <Field label="Base URL" required><TextInput name="baseUrl" type="url" maxLength={500} placeholder="https://api.example.com/v1" /></Field>
          <Field label="API key" required hint="Sau khi lưu, bạn chỉ thấy 4 ký tự cuối của key.">
            <PasswordInput name="apiKey" autoComplete="new-password" maxLength={1000} />
          </Field>
          {error && <Notice tone="error">{error}</Notice>}
        </form>
      </Dialog>
    </div>
  )
}

export function ModelPicker({ source, purpose, close, next }: {
  source: Source, purpose: Purpose, close: () => void, next?: () => void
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
      <Dialog open width={620} title={next ? 'Thêm nhà cung cấp' : 'Chọn model ' + group}
        onClose={close} dismissible={!pending} actions={<>
          <Button variant="ghost" disabled={pending} onClick={next ?? close}>{next ? 'Bỏ qua nhóm này' : 'Hủy'}</Button>
          <Button disabled={!selected.length} loading={pending} onClick={() =>
            run(() => saveModels(source.code, purpose, selected, size), next ?? close)}>
            {next ? (text ? 'Tiếp: model tạo ảnh' : 'Hoàn tất') : 'Thêm model'}
          </Button>
        </>}>
        {next && <Steps step={text ? 1 : 2} />}
        <div className={styles.picker}>
          <p className={styles.connected}><Check16Bold />Đã kết nối {source.name} · lấy về {number(source.models.length)} model</p>
          <p>Chọn model dùng để <strong>{group}</strong>. Nhà cung cấp không cho biết loại model nên bạn tự chọn đúng nhóm.</p>
          {!text && <Field label="Kích thước ảnh (tùy chọn)">
            <TextInput value={size} placeholder="1536x1024" onChange={event => setSize(event.target.value)} />
          </Field>}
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
