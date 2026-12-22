'use client'

import { useState, type ReactNode } from 'react'
import type { PriceListItem } from '@crm/core'
import { routes } from '@crm/core/mode'
import { Plus, Search17, Tag, X } from '@/components/icons'
import { Button, Checkbox, Dialog, EmptyState, Notice, PageHeader, Select, StatusBadge, Table, TextInput } from '@/components/ui'
import { money, number, priceDate } from '@/components/providers/format'
import { useOperation } from '@/components/providers/use-operation'
import type { PricingData } from '@/server/providers'
import { removePrices } from './actions'
import { PriceDrawer } from './price-drawer'
import common from '@/components/customers/records.module.css'
import styles from './pricing.module.css'
import { useAppRouter } from '@/components/shell/navigation'

const methods = { split: 'In / Out', total: 'Một giá', image: 'Mỗi ảnh' }
const status = {
  current: <StatusBadge status="success">Đang áp dụng</StatusBadge>,
  upcoming: <StatusBadge status="wait">Sắp áp dụng</StatusBadge>,
  old: <StatusBadge status="neutral">Giá cũ</StatusBadge>,
}

function Source({ url }: { url: string | null }) {
  if (!url || !/^https?:\/\//i.test(url)) return '—'
  try {
    return <a href={url} target="_blank" rel="noreferrer" title={url}>{new URL(url).hostname}</a>
  } catch {
    return '—'
  }
}

export function PriceList({ data, initial, tabs }: { data: PricingData, initial: string | null, tabs: ReactNode }) {
  const router = useAppRouter()
  const [query, setQuery] = useState('')
  const [provider, setProvider] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [drawer, setDrawer] = useState<PriceListItem | 'new' | null>(initial !== null ? 'new' : null)
  const [confirm, setConfirm] = useState(false)
  const [message, setMessage] = useState('')
  const { pending, error, run, clear } = useOperation()
  const models = new Map(data.models.map(model => [model.code, model]))
  const codeOf = (row: PriceListItem) => {
    const model = models.get(row.modelCode)
    return model?.providerCode === row.providerCode ? model.upstreamModel : row.modelCode
  }
  const rows = data.prices.filter(item => (!provider || item.providerCode === provider)
    && [item.modelCode, codeOf(item)].some(code => code.toLowerCase().includes(query.trim().toLowerCase())))
  const copy = selected.length === 1 ? rows.find(row => row.id === selected[0]) : null
  const close = () => {
    setDrawer(null)
    if (initial !== null) router.replace(routes.pricing + '?tab=von', { scroll: false })
  }
  const toggle = (id: string) => setSelected(old => old.includes(id) ? old.filter(item => item !== id) : [...old, id])
  return (
    <div className={styles.page}>
      <PageHeader title="Bảng giá" description="Giá vốn là tiền công ty trả nhà cung cấp, dùng cho báo cáo chi phí AI. Để đổi giá, thêm phiên bản mới và chọn ngày hiệu lực."
        actions={<Button icon={<Plus />} onClick={() => setDrawer('new')}>Thêm phiên bản giá</Button>} />
      <div className={common.tabs}>{tabs}</div>
      <div className={common.filter}>
        <TextInput icon={<Search17 />} type="search" aria-label="Lọc theo mã model" placeholder="Lọc theo mã model" value={query}
          onChange={event => { setQuery(event.target.value); setSelected([]) }} />
        <Select aria-label="Lọc nhà cung cấp" value={provider} onChange={event => { setProvider(event.target.value); setSelected([]) }}>
          <option value="">Tất cả nhà cung cấp</option>
          {data.providers.map(item => <option key={item.code} value={item.code}>{item.name}</option>)}
        </Select>
        {selected.length > 0 && <div className="ui-actions">
          {copy && <Button variant="secondary" disabled={models.get(copy.modelCode)?.providerCode !== copy.providerCode}
            onClick={() => setDrawer(copy)}>Tạo từ bản đã chọn</Button>}
          <Button variant="danger" onClick={() => { clear(); setConfirm(true) }}>Xóa ({number(selected.length)})</Button>
        </div>}
      </div>
      {message && <Notice>{message}</Notice>}
      <Table role="table" aria-label="Phiên bản giá" className={`${common.table} ${common.selectable} ${styles.table}`}>
        <thead role="rowgroup"><tr role="row">
          <th scope="col" role="columnheader"><Checkbox aria-label="Chọn tất cả phiên bản giá" checked={!!rows.length && selected.length === rows.length}
            disabled={!rows.length} indeterminate={selected.length > 0 && selected.length < rows.length}
            onChange={event => setSelected(event.target.checked ? rows.map(row => row.id) : [])}>
              <span aria-hidden className={common.mobile}>Chọn tất cả ({number(rows.length)})</span>
            </Checkbox></th>
          <th scope="col" role="columnheader">Model</th>
          <th scope="col" role="columnheader">Nhà cung cấp</th>
          <th scope="col" role="columnheader">Hiệu lực từ</th>
          <th scope="col" role="columnheader">Cách tính</th>
          <th scope="col" role="columnheader" className="num">Giá In</th>
          <th scope="col" role="columnheader" className="num">Giá Out / chung</th>
          <th scope="col" role="columnheader">Nguồn</th>
          <th scope="col" role="columnheader">Trạng thái</th>
        </tr></thead>
        <tbody role="rowgroup">
          {rows.map(row => (
            <tr role="row" key={row.id} data-state={row.state} aria-selected={selected.includes(row.id)}>
              <td role="cell" className={common.action}><Checkbox checked={selected.includes(row.id)} onChange={() => toggle(row.id)}
                aria-label={'Chọn ' + codeOf(row) + ' hiệu lực ' + priceDate(row.effectiveAt)} /></td>
              <td role="cell" className={common.lead} title={codeOf(row)}><code>{codeOf(row)}</code></td>
              <td role="cell" title={row.providerName ?? 'Đã xóa'}><span className={common.mobile} aria-hidden>Nhà cung cấp</span>{row.providerName ?? 'Đã xóa'}</td>
              <td role="cell" title={priceDate(row.effectiveAt)}><span className={common.mobile} aria-hidden>Hiệu lực từ</span>{priceDate(row.effectiveAt)}</td>
              <td role="cell"><span className={common.mobile} aria-hidden>Cách tính</span>{methods[row.mode]}</td>
              <td role="cell" className="num"><span className={common.mobile} aria-hidden>Giá In</span>{money(row, row.inputPrice)}</td>
              <td role="cell" className="num"><span className={common.mobile} aria-hidden>Giá Out / chung</span>{money(row, row.outputPrice ?? row.totalPrice ?? row.imagePrice)}{row.mode === 'image' && '/ảnh'}</td>
              <td role="cell"><span className={common.mobile} aria-hidden>Nguồn</span><Source url={row.sourceUrl} /></td>
              <td role="cell"><span className={common.mobile} aria-hidden>Trạng thái</span>{status[row.state]}</td>
            </tr>
          ))}
          {!rows.length && <tr role="row"><td role="cell" colSpan={9}>
            {query || provider ? <EmptyState variant="filtered" title="Không tìm thấy phiên bản giá phù hợp" />
              : <EmptyState icon={<Tag />} title="Chưa có phiên bản giá" description="Thêm phiên bản giá cho model viết bài hoặc tạo ảnh." />}
          </td></tr>}
        </tbody>
      </Table>
      <p className={styles.note}>Giá tính trên 1 triệu token hoặc mỗi ảnh. Giá USD quy đổi theo tỷ giá lúc nhập. Chọn một dòng để tạo phiên bản mới từ giá đó.</p>
      {data.prices.length === 2000 && <Notice>Danh sách hiển thị tối đa 2.000 phiên bản giá.</Notice>}
      {drawer && <PriceDrawer data={data} copy={drawer === 'new' ? null : drawer} initial={initial} provider={provider}
        close={close} saved={() => { setSelected([]); setMessage('Đã lưu phiên bản giá.'); close() }} />}
      {confirm && <Dialog open title="Xóa phiên bản giá" onClose={() => setConfirm(false)} dismissible={!pending} width={420} actions={<>
        <Button icon={<X />} variant="secondary" disabled={pending} onClick={() => setConfirm(false)}>Hủy</Button>
        <Button variant="danger" loading={pending} onClick={() => run(() => removePrices(selected), count => {
          setMessage('Đã xóa ' + number(count) + ' phiên bản giá.')
          setSelected([])
          setConfirm(false)
        })}>Xóa</Button>
      </>}>
        Xóa {number(selected.length)} phiên bản giá đã chọn? Thao tác này có thể thay đổi giá đang áp dụng và không thể hoàn tác.
        {error && <Notice tone="error">{error}</Notice>}
      </Dialog>}
    </div>
  )
}
