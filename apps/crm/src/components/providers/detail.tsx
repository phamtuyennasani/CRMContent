'use client'

import { useEffect, useRef, useState } from 'react'
import type { ListedModel, ModelTestResult } from '@crm/core'
import { defaultImageSize } from '@crm/core/image-size'
import { routes } from '@crm/core/mode'
import { outlineTokenLimit, outlineTokenRange } from '@crm/core/outline-limit'
import {
  Activity, Alert16, Article, Check16Bold, Check20, ChevronDown, ChevronRight16, Clock16, Edit,
  Image32, More, Save, Sparkles20, Tag, Trash15, X,
} from '@/components/icons'
import { ActionDialog, Badge, Button, ButtonLink, Card, Dialog, Field, Notice, Switch, Table, TextInput } from '@/components/ui'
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
  deleteProvider: 'Xóa nhà cung cấp', test: 'Thử tạo ảnh',
}

type Panel = { kind: 'deleteProvider' }
  | { kind: 'menu' | 'model' | 'deleteModel' | 'test', model: Model }
  | { kind: 'result', model: Model, result: ModelTestResult }
  | { kind: 'pick', models: ListedModel[] }

function TestResultDialog({ provider, model, result, onClose }: {
  provider: string, model: Model, result: ModelTestResult, onClose: () => void
}) {
  const [imageError, setImageError] = useState(false)
  const { image, reply, latencyMs } = result
  return (
    <Dialog open width={452} onClose={onClose} title={
      <span className={styles.resultHeading}>
        <span className={styles.resultMark}><Check20 /></span>
        <span>Kiểm tra thành công<small>{provider}</small></span>
      </span>
    }>
      <dl className={styles.result}>
        <div><dt>Model</dt><dd>{model.name}</dd></div>
        <div><dt>Thời gian phản hồi</dt><dd className={styles.latency}><Clock16 />{number(latencyMs)} ms</dd></div>
        {!image && <div><dt>Phản hồi</dt><dd className={styles.reply}>{reply?.trim() || 'Không có nội dung'}</dd></div>}
      </dl>
      {image && (imageError
        ? <Notice tone="warning">Không tải được ảnh xem trước.</Notice>
        : <img className={styles.preview} alt={'Ảnh thử từ ' + model.name} referrerPolicy="no-referrer"
          onError={() => setImageError(true)}
          src={image.kind === 'base64' ? 'data:image/png;base64,' + image.data : image.url} />)}
    </Dialog>
  )
}

function ModelPrice({ model }: { model: Model }) {
  const p = model.price
  const cost = !p ? 'chưa nhập' : p.mode === 'image' ? money(p, p.imagePrice) : p.mode === 'total' ? money(p, p.totalPrice)
    : `In ${money(p, p.inputPrice)} · Out ${money(p, p.outputPrice)}`
  return <>
    {model.creditPrice ? <strong>{number(Number(model.creditPrice))} Credit</strong>
      : <div className={styles.missing}><strong>Chưa có giá Credit</strong><br />Không dùng được với gói Credit</div>}
    <small className={styles.cost}>Giá vốn: {cost}</small>
  </>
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
          <Button icon={<Save saved={saved && !error} />} type="submit" size={32} variant="secondary" loading={pending}>Lưu giới hạn</Button>
        </div>
      </form>
    </details>
  )
}

export function ProviderDetail({ provider: p, company }: { provider: Provider, company: boolean }) {
  const router = useAppRouter()
  const [panel, setPanel] = useState<Panel>()
  const menuTrigger = useRef<HTMLButtonElement | null>(null)
  const [message, setMessage] = useState('')
  const [checking, setChecking] = useState<'check' | 'refresh' | { code: string }>()
  const [changing, setChanging] = useState(false)
  const { pending, error, run, clear } = useOperation()
  const model = panel && 'model' in panel ? panel.model : undefined
  const modal = panel && panel.kind !== 'pick' && panel.kind !== 'result' && panel.kind !== 'menu' ? panel.kind : undefined
  const deleting = modal === 'deleteProvider' || modal === 'deleteModel'
  const text = p.purpose === 'text'
  const title = text ? 'Model viết bài' : 'Model tạo ảnh'
  const task = text ? 'viết bài' : 'tạo ảnh'
  const close = () => { clear(); setPanel(undefined) }
  const open = (next: Panel) => { clear(); setMessage(''); setPanel(next) }

  // Chờ đóng cả hộp thoại con và nút ba chấm được bật lại.
  useEffect(() => {
    if (panel || pending || !menuTrigger.current) return
    menuTrigger.current.focus({ preventScroll: true })
    menuTrigger.current = null
  }, [panel, pending])

  function refresh(action: 'check' | 'refresh') {
    setMessage('')
    setChanging(false)
    setChecking(action)
    run(() => loadModels(p.code), models => {
      if (action === 'check') setMessage('Đã kết nối · ' + number(models.length) + ' model')
      else open({ kind: 'pick', models })
    })
  }

  function test(item: Model, confirmed = false) {
    if (item.purpose === 'image' && !confirmed) return open({ kind: 'test', model: item })
    setChanging(false)
    setChecking({ code: item.code })
    setMessage('')
    run(() => checkModel(item.code, confirmed), result => open({ kind: 'result', model: item, result }))
  }

  function toggle(item: Model) {
    setChanging(true)
    setChecking({ code: item.code })
    setMessage('')
    run(() => setEnabled('model', item.code, !item.enabled), close)
  }

  const creditHref = (item: Model) => routes.pricing + '?model=' + encodeURIComponent(item.code)
  const costHref = (item: Model) => routes.pricing + '?tab=von&them=1&model=' + encodeURIComponent(item.code)
  const checkingModel = typeof checking === 'object' ? checking.code : undefined
  const connectionAction = checking === 'check' || checking === 'refresh'
  const checkingConnection = pending && connectionAction
  const connectionError = !panel && connectionAction ? error : ''
  const failed = !checkingConnection && (connectionError || (!message && p.lastErrorCode))
  return (
    <div className={'stack ' + styles.detail} id="model">
      <Card className={styles.models} title={title + ' · ' + p.name}
        description={(checkingConnection || connectionError || message || p.lastCheckedAt) && <span className={styles.checkInfo}>
          <span role={connectionError ? 'alert' : 'status'} className={failed ? styles.error : message ? styles.success : undefined}>
            {failed ? <Alert16 /> : message && <Check16Bold />}
            {checkingConnection ? 'Đang kiểm tra kết nối…' : connectionError || message || (failed ? 'Lỗi kết nối' : 'Đã kiểm tra')}
          </span>
          {!checkingConnection && p.lastCheckedAt && <time dateTime={p.lastCheckedAt.toISOString()}>{dateTime(p.lastCheckedAt)}</time>}
        </span>}
        actions={<>
          <Button size={32} disabled={pending} loading={pending && checking === 'check'} variant="secondary"
            onClick={() => refresh('check')}>Kiểm tra kết nối</Button>
          <Button variant="secondary" size={32} disabled={pending} loading={pending && checking === 'refresh'}
            onClick={() => refresh('refresh')}>Chọn model</Button>
        </>}>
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
              const missingPrice = company && !item.creditPrice
              return (
                <tr role="row" key={item.code} data-warning={missingPrice}>
                  <td role="cell"><strong>{item.name}</strong>
                    {item.isDefault && <Badge className={styles.default}>Mặc định</Badge>}
                    {item.missing && <Badge>Không còn trong danh sách</Badge>}
                    {item.outlineTokens && <Badge>Dàn ý {number(item.outlineTokens)} token</Badge>}
                  </td>
                  <td role="cell"><code>{item.upstreamModel}</code></td>
                  {!text && <td role="cell"><span className={styles.mobile} aria-hidden>Kích thước</span>{(item.imageSize ?? defaultImageSize).replace('x', '×')}</td>}
                  {company && <td role="cell"><span className={styles.mobile} aria-hidden>{text ? 'Giá / 1 triệu token' : 'Giá mỗi ảnh'}</span><ModelPrice model={item} /></td>}
                  <td role="cell"><Switch checked={item.enabled} aria-label={'Bật model ' + item.name} disabled={pending} onChange={() => toggle(item)} /></td>
                  <td role="cell"><div className={styles.tools}>
                    {missingPrice ? <ButtonLink size={32} href={creditHref(item)}>Đặt giá</ButtonLink>
                      : <Button variant="secondary" size={32} icon={text ? <Activity width={16} height={16} /> : <Sparkles20 width={16} height={16} />}
                        loading={pending && !changing && checkingModel === item.code} disabled={pending} onClick={() => test(item)}>
                        {text ? 'Kiểm tra' : 'Thử tạo ảnh'}
                      </Button>}
                    <Button size={32} icon={<More />} variant="ghost" disabled={pending} aria-haspopup="dialog" aria-label={'Thao tác với ' + item.name}
                      onClick={event => {
                        menuTrigger.current = event.currentTarget
                        open({ kind: 'menu', model: item })
                      }} />
                  </div>
                    {!panel && error && checkingModel === item.code && <p className={styles.error} role="alert">{error}</p>}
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
      {panel?.kind === 'result' && <TestResultDialog provider={p.name} model={panel.model} result={panel.result} onClose={close} />}
      {panel?.kind === 'menu' && model && <ActionDialog subject="model" name={model.name}
        icon={text ? <Article /> : <Image32 width={24} height={24} />} subtitle={p.name + (model.isDefault ? ' · Mặc định' : '')}
        onClose={close} dismissible={!pending} feedback={error && <Notice tone="error">{error}</Notice>}
        remove={<Button variant="ghost" icon={<Trash15 />} disabled={pending} onClick={() => open({ kind: 'deleteModel', model })}>Xóa model</Button>}>
        <Button variant="ghost" icon={<Edit />} disabled={pending} onClick={() => open({ kind: 'model', model })}>
          <span>Sửa model</span><ChevronRight16 />
        </Button>
        {!model.isDefault && <Button variant="ghost" icon={<Check20 />} loading={pending && checkingModel !== model.code}
          disabled={!model.enabled || !p.enabled || pending} onClick={() => {
            setChecking(undefined)
            run(() => makeDefault(model.code), close)
          }}>
          <span>Đặt làm mặc định</span>
        </Button>}
        <Button variant="ghost" icon={text ? <Activity /> : <Sparkles20 />} disabled={pending}
          loading={pending && checkingModel === model.code} onClick={() => test(model)}>
          <span>{text ? 'Kiểm tra model' : 'Thử tạo ảnh'}</span>
          {!text && <small>Có tính phí</small>}
          <ChevronRight16 />
        </Button>
        {company && ([['Đặt giá Credit', creditHref(model)], ['Nhập giá vốn AI', costHref(model)]] as const).map(([label, href]) =>
          <ButtonLink key={label} variant="ghost" icon={<Tag />} href={href}
            aria-disabled={pending} tabIndex={pending ? -1 : undefined} onClick={event => { if (pending) event.preventDefault() }}>
            <span>{label}</span><ChevronRight16 />
          </ButtonLink>)}
      </ActionDialog>}
      {modal && <Dialog open title={titles[modal]} width={452} onClose={close} dismissible={!pending}
        actions={<>
          <Button icon={<X />} variant="secondary" disabled={pending} onClick={close}>Hủy</Button>
          <Button icon={deleting ? <Trash15 /> : modal === 'test' ? <Sparkles20 /> : <Save />}
            loading={pending} form="provider-edit" type="submit" variant={deleting ? 'danger' : 'primary'}>
            {deleting ? 'Xóa' : modal === 'test' ? 'Thử tạo ảnh' : 'Lưu thay đổi'}
          </Button>
        </>}>
        <form className="stack" id="provider-edit" key={modal} onSubmit={event => {
          event.preventDefault()
          if (modal === 'test' && model) return test(model, true)
          if (modal === 'test') return
          const data = new FormData(event.currentTarget)
          run(() => edit(modal, model?.code ?? p.code, data), () => {
            close()
            if (modal === 'deleteProvider') router.replace(routes.providers)
          })
        }}>
          {modal === 'model' && model && <>
            <Field label="Tên hiển thị" required><TextInput name="name" defaultValue={model.name} maxLength={160} /></Field>
            {model.purpose === 'image' && <ImageSizeField defaultValue={model.imageSize ?? ''} />}
            {model.purpose === 'text' && <Field label="Giới hạn token dàn ý"
              hint={`Để trống để dùng mặc định ${number(outlineTokenLimit)}. Model suy luận tính cả token suy luận vào giới hạn này, nên cần mức cao hơn, ví dụ 8.192.`}>
              <TextInput name="outlineTokens" type="number" inputMode="numeric" min={outlineTokenRange.min} max={outlineTokenRange.max} step={1}
                placeholder={String(outlineTokenLimit)} defaultValue={model.outlineTokens ?? ''} />
            </Field>}
          </>}
          {modal === 'deleteProvider' && <p>Xóa API {task} của <strong>{p.name}</strong> và tất cả model {task} trên kết nối này? Không thể hoàn tác.</p>}
          {modal === 'deleteModel' && <p>Xóa model <strong>{model?.name}</strong>? Không thể hoàn tác.</p>}
          {modal === 'test' && <Notice tone="warning">Thử {model?.name} sẽ tạo một ảnh thật và nhà cung cấp sẽ tính phí. Bạn muốn tiếp tục?</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
        </form>
      </Dialog>}
    </div>
  )
}
