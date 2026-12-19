'use client'

import { useState } from 'react'
import type { Purpose } from '@crm/core'
import { routes } from '@crm/core/mode'
import { Article, Edit, Image32, Plus16, Save, X } from '@/components/icons'
import { Badge, Button, ButtonLink, Card, Dialog, Notice, Select, Switch } from '@/components/ui'
import { edit, makeDefault, setEnabled } from '@/app/(app)/nha-cung-cap-api/actions'
import type { ModelChoice, ProviderConnection } from '@/server/providers'
import { ProviderBadge } from './provider-status'
import { useOperation } from './use-operation'
import { ConnectionFields } from './wizard'
import styles from '@/app/(app)/nha-cung-cap-api/providers.module.css'

function Connection({ provider: p, active }: { provider: ProviderConnection, active: boolean }) {
  const [editing, setEditing] = useState(false)
  const [saved, setSaved] = useState(false)
  const { pending, run, error, clear } = useOperation()
  const task = p.purpose === 'image' ? 'tạo ảnh' : 'viết bài'
  const title = 'Cập nhật API ' + task
  const close = () => { clear(); setEditing(false) }
  return <div className={styles.connection}>
    <div className={styles.row}>
      <div className={styles.name}><strong>{p.name}</strong><ProviderBadge status={p.status} /></div>
      <Switch checked={p.enabled} aria-label={'Bật API ' + task + ' của ' + p.name} disabled={pending}
        onChange={() => { setSaved(false); run(() => setEnabled('provider', p.code, !p.enabled), clear) }} />
    </div>
    <dl className={styles.address}>
      <dt>Base URL</dt><dd>{p.baseUrl}</dd>
      <dt>API key</dt><dd><code>••••••••{p.suffix}</code></dd>
    </dl>
    <div className={styles.controls}>
      <Button size={32} variant="secondary" icon={<Edit />} aria-label={title + ' của ' + p.name} disabled={pending} onClick={() => { clear(); setSaved(false); setEditing(true) }}>
        {title}
      </Button>
      <ButtonLink size={32} variant="secondary" aria-label={'Quản lý model của ' + p.name} aria-current={active ? 'location' : undefined}
        href={routes.providers + '?ncc=' + encodeURIComponent(p.code) + '#model'}>
        Quản lý model
      </ButtonLink>
    </div>
    {saved && <span role="status" className={styles.success}>Đã cập nhật API {task}.</span>}
    {!editing && error && <Notice tone="error">{error}</Notice>}
    {editing && <Dialog open title={title} width={500} onClose={close} dismissible={!pending} actions={<>
      <Button icon={<X />} variant="secondary" disabled={pending} onClick={close}>Hủy</Button>
      <Button icon={<Save />} type="submit" form={'edit-' + p.code} loading={pending}>Lưu thay đổi</Button>
    </>}>
      <form className="stack" id={'edit-' + p.code} onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        run(() => edit('provider', p.code, data), () => { close(); setSaved(true) })
      }}>
        <ConnectionFields provider={p} />
        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </Dialog>}
  </div>
}

export function ApiGroup({ purpose, connections, choices, addHref, activeCode }: {
  purpose: Purpose, connections: ProviderConnection[], choices: ModelChoice[], addHref: string, activeCode: string | undefined
}) {
  const [draft, setDraft] = useState('')
  const { pending, run, error, clear } = useOperation()
  const current = choices.find(item => item.isDefault) ?? choices[0]
  const selected = choices.find(item => item.code === draft) ?? current
  const image = purpose === 'image'
  const task = image ? 'tạo ảnh' : 'viết bài'
  return <Card className={styles.api} aria-label={'API ' + task}
    title={<span className={styles.apiTitle}>{image ? <Image32 /> : <Article />}API {task}</span>}
    actions={connections.length ? <ButtonLink size={32} variant="secondary" href={addHref} scroll={false}
      icon={<Plus16 />} aria-label={'Thêm API ' + task}>Thêm</ButtonLink> : <Badge>Chưa kết nối</Badge>}>
    {connections.map(p => <Connection key={p.code} provider={p} active={p.code === activeCode} />)}
    {!connections.length ? <div className={styles.setup}>
      <p>{image ? 'Kết nối nhà cung cấp để tạo ảnh đại diện và ảnh trong bài viết.'
        : 'Kết nối nhà cung cấp để lập dàn ý, viết nội dung và phân tích từ khóa.'}</p>
      <ButtonLink href={addHref} scroll={false} icon={<Plus16 />}>Kết nối API {task}</ButtonLink>
    </div> : selected ? <div className={styles.defaultModel}>
      <label className={styles.apiLabel} htmlFor={'default-' + purpose}>Model {task} mặc định</label>
      <div className={styles.apiChoice}>
        <Select id={'default-' + purpose} value={selected.code} disabled={pending}
          onChange={e => { clear(); setDraft(e.target.value) }}>
          {choices.map(item => <option key={item.code} value={item.code}>{item.label}</option>)}
        </Select>
        {(selected.code !== current?.code || !current?.isDefault) &&
          <Button icon={<Save />} loading={pending} onClick={() => run(() => makeDefault(selected.code), () => setDraft(''))}>Lưu mặc định</Button>}
      </div>
      {selected.missing && <Notice tone="warning">Nhà cung cấp không còn liệt kê model này. Mở Quản lý model để chọn model khác.</Notice>}
      {error && <Notice tone="error">{error}</Notice>}
    </div> : <p className={styles.defaultModel}>Chưa có model {task} đang bật.</p>}
  </Card>
}
