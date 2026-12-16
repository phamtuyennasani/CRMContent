'use client'

import { useState } from 'react'
import type { ListedModel, ModelTestResult } from '@crm/core'
import { defaultImageSize } from '@crm/core/image-size'
import { routes } from '@crm/core/mode'
import { ChevronDown, More } from '@/components/icons'
import { Badge, Button, ButtonLink, Card, Dialog, Field, Notice, Switch, Table, TextInput } from '@/components/ui'
import type { Model, Provider } from '@/server/providers'
import { checkModel, edit, loadModels, makeDefault, setEnabled } from '@/app/(app)/nha-cung-cap-api/actions'
import styles from '@/app/(app)/nha-cung-cap-api/providers.module.css'
import { dateTime, money, number } from './format'
import { useOperation } from './use-operation'
import { ModelPicker } from './wizard'
import { ImageSizeField } from './image-size-field'
import { useAppRouter } from '@/components/shell/navigation'

const titles = {
  model: 'Sửa model', deleteModel: 'Xóa model',
  deleteProvider: 'Xóa nhà cung cấp', test: 'Thử tạo ảnh', result: 'Kết quả kiểm tra', menu: 'Thao tác với model',
}

type Panel = { kind: 'deleteProvider' }
  | { kind: 'menu' | 'model' | 'deleteModel' | 'test', model: Model }
  | { kind: 'result', result: ModelTestResult }
  | { kind: 'pick', models: ListedModel[] }

function ModelPrice({ model }: { model: Model }) {
  const p = model.price
  if (!p) return <div className={styles.missing}><strong>Chưa có giá</strong><br />Không dùng được với gói Credit</div>
  if (p.mode === 'image') return money(p, p.imagePrice)
  if (p.mode === 'total') return 'Một giá ' + money(p, p.totalPrice)
  return <>In {money(p, p.inputPrice)} · Out {money(p, p.outputPrice)}</>
}

function Limits({ provider }: { provider: Provider }) {
  const { pending, run, error } = useOperation()
  const { maxConcurrency, requestsPerMinute, tokensPerMinute } = provider.limits
  const [saved, setSaved] = useState(false)
  return (
    <details className={styles.limits}>
      <summary><span><strong>Giới hạn</strong> · {number(maxConcurrency)} yêu cầu đồng thời · {number(requestsPerMinute)} yêu cầu/phút · {number(tokensPerMinute)} token/phút</span><ChevronDown /></summary>
      <form className="stack" onChange={() => setSaved(false)} onSubmit={event => {
        event.preventDefault()
        const data = new FormData(event.currentTarget)
        run(() => edit('limits', provider.code, data), () => setSaved(true))
      }}>
        <div className={styles.tiles}>
          <Field label="Yêu cầu đồng thời"><TextInput name="maxConcurrency" type="number" required min={1} max={1000} defaultValue={maxConcurrency} /></Field>
          <Field label="Yêu cầu/phút"><TextInput name="requestsPerMinute" type="number" required min={1} max={1000000} defaultValue={requestsPerMinute} /></Field>
          <Field label="Token/phút"><TextInput name="tokensPerMinute" type="number" required min={1} max={1000000000} defaultValue={tokensPerMinute} /></Field>
        </div>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="ui-actions">
          {saved && <span role="status">Đã lưu giới hạn</span>}
          <Button type="submit" size={32} variant="secondary" loading={pending}>Lưu giới hạn</Button>
        </div>
      </form>
    </details>
  )
}

export function ProviderDetail({ provider: p, company }: { provider: Provider, company: boolean }) {
  const router = useAppRouter()
  const [panel, setPanel] = useState<Panel>()
  const [message, setMessage] = useState('')
  const [checking, setChecking] = useState('')
  const [changing, setChanging] = useState(false)
  const { pending, error, run, clear } = useOperation()
  const model = panel && 'model' in panel ? panel.model : undefined
  const modal = panel && panel.kind !== 'pick' ? panel.kind : undefined
  const deleting = modal === 'deleteProvider' || modal === 'deleteModel'
  const text = p.purpose === 'text'
  const title = text ? 'Model viết bài' : 'Model tạo ảnh'
  const task = text ? 'viết bài' : 'tạo ảnh'
  const close = () => { clear(); setPanel(undefined) }
  const open = (next: Panel) => { clear(); setMessage(''); setPanel(next) }

  function refresh(action: 'check' | 'refresh') {
    setMessage('')
    setChanging(false)
    setChecking(action)
    run(() => loadModels(p.code), models => {
      if (action === 'check') setMessage('Đã kết nối ' + p.name + ' · lấy về ' + number(models.length) + ' model')
      else open({ kind: 'pick', models })
    })
  }

  function test(item: Model, confirmed = false) {
    if (item.purpose === 'image' && !confirmed) return open({ kind: 'test', model: item })
    setChanging(false)
    setChecking(item.code)
    setMessage('')
    run(() => checkModel(item.code, confirmed), result => open({ kind: 'result', result }))
  }

  function toggle(item: Model) {
    setChanging(true)
    setChecking(item.code)
    setMessage('')
    run(() => setEnabled('model', item.code, !item.enabled), close)
  }

  const priceHref = (item: Model) => routes.pricing + '?them=1&model=' + encodeURIComponent(item.code)
  const image = panel?.kind === 'result' ? panel.result.image : null
  return (
    <div className={'stack ' + styles.detail} id="model">
      <Card className={styles.models} title={title + ' · ' + p.name}
        description={p.lastCheckedAt && <span className={p.lastErrorCode ? styles.error : undefined}>
          {p.lastErrorCode ? 'Lỗi kết nối' : 'Đã kiểm tra'} · {dateTime(p.lastCheckedAt)}
        </span>}
        actions={<>
          <Button size={32} disabled={pending} loading={pending && checking === 'check'} variant="secondary"
            onClick={() => refresh('check')}>Kiểm tra kết nối</Button>
          <Button variant="secondary" size={32} disabled={pending} loading={pending && checking === 'refresh'}
            onClick={() => refresh('refresh')}>Chọn model</Button>
        </>}>
        {!panel && error && !p.models.some(item => item.code === checking) && <Notice tone="error">{error}</Notice>}
        {message && <Notice>{message}</Notice>}
        <Table role="table" aria-label={title} className={styles.table} data-purpose={p.purpose}>
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Tên hiển thị</th>
            <th scope="col" role="columnheader">Mã model</th>
            {!text && <th scope="col" role="columnheader">Kích thước yêu cầu</th>}
            {company && <th scope="col" role="columnheader">{text ? 'Giá / 1 triệu token' : 'Giá mỗi ảnh'}</th>}
            <th scope="col" role="columnheader">Bật</th>
            <th scope="col" role="columnheader">Thao tác</th>
          </tr></thead>
          <tbody role="rowgroup">
            {p.models.map(item => {
              const missingPrice = company && !item.price
              return (
                <tr role="row" key={item.code} data-warning={missingPrice}>
                  <td role="cell"><strong>{item.name}</strong>
                    {item.isDefault && <Badge className={styles.default}>Mặc định</Badge>}
                    {item.missing && <Badge>Không còn trong danh sách</Badge>}
                  </td>
                  <td role="cell"><code>{item.upstreamModel}</code></td>
                  {!text && <td role="cell"><span className={styles.mobile} aria-hidden>Kích thước</span>{(item.imageSize ?? defaultImageSize).replace('x', '×')}</td>}
                  {company && <td role="cell"><span className={styles.mobile} aria-hidden>{text ? 'Giá / 1 triệu token' : 'Giá mỗi ảnh'}</span><ModelPrice model={item} /></td>}
                  <td role="cell"><Switch checked={item.enabled} aria-label={'Bật model ' + item.name} disabled={pending} onChange={() => toggle(item)} /></td>
                  <td role="cell"><div className={styles.tools}>
                    {missingPrice ? <ButtonLink size={32} href={priceHref(item)}>Nhập giá</ButtonLink>
                      : <Button variant="secondary" size={32} loading={pending && !changing && checking === item.code} disabled={pending} onClick={() => test(item)}>
                        {text ? 'Kiểm tra' : 'Thử tạo ảnh'}
                      </Button>}
                    <Button size={32} icon={<More />} variant="ghost" disabled={pending} aria-label={'Thao tác với ' + item.name}
                      onClick={() => open({ kind: 'menu', model: item })} />
                  </div>
                    {!panel && error && checking === item.code && <p className={styles.error} role="alert">{error}</p>}
                  </td>
                </tr>
              )
            })}
            {!p.models.length && <tr role="row"><td role="cell" className={styles.empty} colSpan={4 + Number(company) + Number(!text)}>Chưa chọn model {text ? 'viết bài' : 'tạo ảnh'}.</td></tr>}
          </tbody>
        </Table>
        {!text && <p className={styles.note}>Thử tạo ảnh sẽ tạo một ảnh thật và có tính phí. Hệ thống hỏi lại trước khi chạy.</p>}
      </Card>
      <Limits provider={p} />
      <div className="ui-actions"><Button variant="ghost" size={32} className={styles.quiet} onClick={() => open({ kind: 'deleteProvider' })}>Xóa nhà cung cấp API {task}</Button></div>

      {panel?.kind === 'pick' && <ModelPicker source={{ name: p.name, code: p.code, models: panel.models }} purpose={p.purpose} close={close} />}
      {modal && <Dialog open title={titles[modal]} width={452} onClose={close} dismissible={!pending}
        actions={modal === 'menu' || modal === 'result' ? null : <>
          <Button variant="secondary" disabled={pending} onClick={close}>Hủy</Button>
          <Button loading={pending} form="provider-edit" type="submit" variant={deleting ? 'danger' : 'primary'}>
            {deleting ? 'Xóa' : modal === 'test' ? 'Thử tạo ảnh' : 'Lưu thay đổi'}
          </Button>
        </>}>
        <form className="stack" id="provider-edit" key={modal} onSubmit={event => {
          event.preventDefault()
          if (modal === 'test' && model) return test(model, true)
          if (modal === 'result' || modal === 'menu' || modal === 'test') return
          const data = new FormData(event.currentTarget)
          run(() => edit(modal, model?.code ?? p.code, data), () => {
            close()
            if (modal === 'deleteProvider') router.replace(routes.providers)
          })
        }}>
          {modal === 'model' && model && <>
            <Field label="Tên hiển thị" required><TextInput name="name" defaultValue={model.name} maxLength={160} /></Field>
            {model.purpose === 'image' && <ImageSizeField defaultValue={model.imageSize ?? ''} />}
          </>}
          {modal === 'menu' && model && <>
            <strong>{model.name}</strong>
            <Button variant="secondary" onClick={() => open({ kind: 'model', model })}>Sửa model</Button>
            {!model.isDefault && <Button variant="secondary" loading={pending && checking !== model.code}
              disabled={!model.enabled || !p.enabled || pending} onClick={() => {
                setChecking('')
                run(() => makeDefault(model.code), close)
              }}>Đặt làm mặc định</Button>}
            <Button variant="secondary" disabled={pending} loading={pending && checking === model.code} onClick={() => test(model)}>
              {model.purpose === 'text' ? 'Kiểm tra model' : 'Thử tạo ảnh'}
            </Button>
            {company && <ButtonLink variant="secondary" href={priceHref(model)}>Nhập giá</ButtonLink>}
            <Button variant="danger" disabled={pending} onClick={() => open({ kind: 'deleteModel', model })}>Xóa model</Button>
          </>}
          {modal === 'deleteProvider' && <p>Xóa API {task} của <strong>{p.name}</strong> và tất cả model {task} trên kết nối này? Không thể hoàn tác.</p>}
          {modal === 'deleteModel' && <p>Xóa model <strong>{model?.name}</strong>? Không thể hoàn tác.</p>}
          {modal === 'test' && <Notice tone="warning">Thử {model?.name} sẽ tạo một ảnh thật và nhà cung cấp sẽ tính phí. Bạn muốn tiếp tục?</Notice>}
          {panel?.kind === 'result' && <>
            <p>Kiểm tra thành công · {number(panel.result.latencyMs)} ms</p>
            {panel.result.reply && <p>{panel.result.reply}</p>}
            {image && <img className={styles.preview} alt="Ảnh thử từ model" referrerPolicy="no-referrer"
              src={image.kind === 'base64' ? 'data:image/png;base64,' + image.data : image.url} />}
          </>}
          {error && <Notice tone="error">{error}</Notice>}
        </form>
      </Dialog>}
    </div>
  )
}
