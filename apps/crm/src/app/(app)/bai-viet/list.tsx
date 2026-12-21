'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Check16, ChevronRight16, Filter, Logo22, Search17, X13 } from '@/components/icons'
import { Button, Checkbox, DateRangePicker, Dialog, Drawer, Field, Select, StatusBadge, Table, TextInput } from '@/components/ui'
import { ArticleAction, MainAction } from '@/components/articles/actions'
import { credit, date, dateLabel, delivery, elapsed, href, language, number, sendState, shortId, source, stages, stalled, stamp, time, value, writeState, writing, type Params } from '@/components/articles/format'
import type { ArticleRow, Scope } from '@/server/articles'
import styles from './list.module.css'
import { useAppRouter } from '@/components/shell/navigation'

const quick = { running: 'Đang chạy', failed: 'Lỗi viết', delivery: 'Lỗi giao', scheduled: 'Chờ đến lịch' }
const special: Record<string, string> = { errors: 'Tất cả lỗi', overdue: 'Lịch đã quá giờ', recovery: 'Chờ phục hồi', cost: 'Chưa có chi phí', credit: 'Chờ đối soát' }
const sources: Record<string, string> = { preview: 'Viết ngay', scheduled: 'Lên lịch', rewrite: 'Viết lại', translation: 'Bản dịch' }
const options: Record<string, Record<string, string>> = {
  write: Object.fromEntries(Object.entries(writing).map(([k, v]) => [k, v[1]])),
  delivery: { none: 'Chưa gửi', ...Object.fromEntries(Object.entries(delivery).map(([k, v]) => [k, v[1]])) },
  source: sources,
}

export function Filters({ scope, params, counts, now }: {
  scope: Scope, params: Params, counts: Record<keyof typeof quick, number>, now: Date
}) {
  const router = useAppRouter()
  const [open, setOpen] = useState(false)
  const [customer, setCustomer] = useState(value(params.customer))
  const [search, setSearch] = useState(value(params.q))
  const path = '/bai-viet'
  const link = (updates: Params) => href(path, params, { page: '', ...updates })
  const status = value(params.status)
  const sites = scope.sites.filter(s => !scope.companyAdmin || !customer || s.customer_id === customer)
  const siteIds = Array.isArray(params.site) ? params.site : [value(params.site)]
  const active = scope.sites.filter(s => siteIds.includes(s.id))
  const from = value(params.from)
  const to = value(params.to)
  const chips: [string | undefined, Params][] = [
    [active.length ? 'Website: ' + active.map(s => s.domain).join(', ') : '', { site: '' }],
    [scope.customers.find(c => c.id === value(params.customer))?.name, { customer: '' }],
    [options.write?.[value(params.write)], { write: '' }], [options.delivery?.[value(params.delivery)], { delivery: '' }],
    [sources[value(params.source)], { source: '' }], [special[status], { status: '' }],
    [from || to ? dateLabel(from) === date(new Date(now.getTime() - 13 * 86400000)) && dateLabel(to) === date(now)
      ? '14 ngày qua' : [from && 'Từ ' + dateLabel(from), to && 'Đến ' + dateLabel(to)].filter(Boolean).join(' ') : '', { from: '', to: '' }],
  ]
  const used = chips.filter(([label]) => !!label)
  function applyFilters(element: HTMLFormElement, range?: { from: string, to: string }) {
    const form = new FormData(element)
    const changes = Object.fromEntries(Array.from(form, ([key, val]) => [key, String(val)]))
    const changedStatus = changes.write !== value(params.write) || changes.delivery !== value(params.delivery)
    router.push(link({ ...changes, ...range, site: form.getAll('site').map(String), q: search.trim(), status: changedStatus ? '' : status }))
    setOpen(false)
  }
  return <div className={styles.filters}>
    <div className={styles.line}>
      <form onSubmit={e => { e.preventDefault(); router.push(link({ q: search.trim() })) }}>
        <TextInput type="search" aria-label="Tìm tiêu đề, từ khóa hoặc mã bài" icon={<button aria-label="Tìm bài viết" type="submit"><Search17 /></button>} value={search} maxLength={500}
          placeholder="Tìm bài viết" onChange={e => {
            setSearch(e.target.value)
            if (!e.target.value && params.q) router.replace(link({ q: '' }))
          }} />
      </form>
      <nav className={styles.quick} aria-label="Lọc theo trạng thái bài">
        <Link className="chip" aria-current={!status ? 'page' : undefined} href={link({ status: '' })}>Tất cả</Link>
        {(Object.keys(quick) as (keyof typeof quick)[]).map(key =>
          <Link className="chip" key={key} href={link({ status: key })}
            data-errors={(key === 'failed' || key === 'delivery') && counts[key] > 0 || undefined} aria-current={key === status ? 'page' : undefined}>
            {quick[key]} <b>{number(Number(counts[key]))}</b>
          </Link>)}
      </nav>
      <Button variant="secondary" icon={<Filter />} onClick={() => { setCustomer(value(params.customer)); setOpen(true) }}>Bộ lọc{used.length > 0 && <span>{used.length}</span>}</Button>
    </div>
    {(used.length > 0 || params.q) && <div className={styles.chips} data-button-group>
      {used.map(([label, update], i) => <Link key={i} href={link(update)} aria-label={'Bỏ lọc ' + label}>{label}<X13 /></Link>)}
      <Link href={href(path, { group: params.group })}>Xóa lọc</Link>
    </div>}
    {open && <Drawer title="Bộ lọc thêm" open onClose={() => setOpen(false)}
      actions={<><Button variant="secondary" onClick={() => { setOpen(false); router.push(href(path, { group: params.group })) }}>Xóa lọc</Button>
        <Button icon={<Check16 />} type="submit" form="filters">Áp dụng</Button></>}>
      <form id="filters" className="stack" onSubmit={e => { e.preventDefault(); applyFilters(e.currentTarget) }}>
        {scope.companyAdmin && <Field label="Khách hàng"><Select name="customer" value={customer} onChange={e => setCustomer(e.target.value)}>
          <option value="">Tất cả khách hàng</option>
          {scope.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select></Field>}
        <fieldset><legend>Website</legend>
          {sites.map(s => <Checkbox key={s.id} name="site" value={s.id} defaultChecked={siteIds.includes(s.id)}>{s.domain}</Checkbox>)}
          {!sites.length && 'Chưa có website.'}
        </fieldset>
        {['write', 'delivery', 'source'].map((key, i) => <Field label={['Trạng thái viết', 'Trạng thái giao', 'Nguồn'][i]} key={key}>
          <Select name={key} defaultValue={value(params[key])}><option value="">Tất cả</option>
            {Object.entries(options[key]!).map(([v, name]) => <option value={v} key={v}>{name}</option>)}
          </Select>
        </Field>)}
        <Field label="Khoảng ngày"><DateRangePicker names={['from', 'to']} defaultValue={{ from, to }} /></Field>
        <Button variant="secondary" onClick={e => {
          const localDay = (days: number) => new Date(now.getTime() + 25_200_000 - days * 86_400_000).toISOString().slice(0, 10)
          if (e.currentTarget.form) applyFilters(e.currentTarget.form, { from: localDay(13), to: localDay(0) })
        }}>14 ngày qua</Button>
      </form>
    </Drawer>}
  </div>
}

function Cost({ row, admin }: { row: ArticleRow, admin: boolean }) {
  const own = row.key_mode === 'own'
  if (!admin) {
    const textCharge = row.quota_mode === 'credits' ? credit(Number(row.amount), 'up') + ' Credit' + (own ? ' cho ảnh' : '') : number(Number(row.amount)) + ' bài'
    const imageCharge = number(Number(row.imageAmount)) + ' ảnh'
    const charges = [
      row.quotaStatus === 'used' && textCharge,
      row.imageQuotaStatus === 'used' && imageCharge,
    ].filter(Boolean)
    const held = [row.quotaStatus === 'reserved' && textCharge, row.imageQuotaStatus === 'reserved' && imageCharge].filter(Boolean)
    if (!charges.length && !held.length && !row.unsettled) return own && !row.imageQuotaStatus && !row.quotaStatus ? 'Key riêng' : 'Không trừ'
    return <>{charges.join(' · ')}
      {(row.unsettled || !!held.length) && <small className={styles.wait}>{row.unsettled ? 'Chờ đối soát' : 'Đang giữ'} {held.join(' · ')}</small>}</>
  }
  if (own && row.cost === undefined && (!row.generate_images || row.image_provider_code === 'own')) return <>Key riêng</>
  if (row.cost == null) return <>{row.cost === null ? 'Chưa có giá' : 'Chưa phát sinh'}</>
  return <>{number(row.cost)} ₫</>
}

function Cover({ url }: { url: string | null }) {
  const [missing, setMissing] = useState(false)
  return <span className={styles.cover} aria-hidden="true">
    {url && !missing
      ? <img src={url} alt="" loading="lazy" width={80} height={56} onError={() => setMissing(true)} />
      : <Logo22 />}
  </span>
}

function articleTitle(row: ArticleRow) {
  return row.articleTitle?.trim() || row.keyword
}

function ArticleName({ row, group = false, showCustomer = true }: { row: ArticleRow, group?: boolean, showCustomer?: boolean }) {
  const title = articleTitle(row)
  return <span className={styles.identity}>
    <Cover key={row.coverUrl} url={row.coverUrl} />
    <span className={styles.copy}>
      <strong title={title === row.keyword ? title : title + ' · Từ khóa: ' + row.keyword}>{title}</strong>
      <span className={styles.meta}>
        <span title={row.domain}>{row.domain}</span>
        {!group && <code>{shortId(row.id)}</code>}
        {showCustomer && row.customer && <span className={styles.customer} title={row.customer}>{row.customer}</span>}
      </span>
    </span>
  </span>
}

function Score({ score }: { score: number | null }) {
  return <span className={styles.score}>
    {score == null ? <><span className="visually-hidden">Chưa chấm SEO</span><span aria-hidden>—</span></> : <>
      <svg width="20" height="20" viewBox="0 0 20 20" fill="none" strokeWidth="2.5" aria-hidden="true">
        <circle cx="10" cy="10" r="8" stroke="var(--line)" />
        <circle cx="10" cy="10" r="8" stroke="var(--accent)" strokeLinecap="round"
          pathLength="100" strokeDasharray={`${score} 100`} transform="rotate(-90 10 10)" />
      </svg>
      <span><span className="visually-hidden">SEO </span><span aria-hidden className={styles.scoreLabel}>SEO </span>{score}<span className={styles.scale}>/100</span></span>
    </>}
  </span>
}

function VersionStatus({ row, now }: { row: ArticleRow, now: Date }) {
  const showDelivery = row.status === 'ready' && (row.delivery || row.publication_canceled_at || row.delivery_history_removed_at || row.needsReview)
  const [tone, label] = showDelivery ? sendState(row) : writeState(row, now)
  return <StatusBadge status={tone}>{label}</StatusBadge>
}

function VersionLink({ row, now }: { row: ArticleRow, now: Date }) {
  const kind = row.is_translation || row.retry_of_job_id || row.mode === 'rewrite' ? source(row) : 'Bản gốc'
  return <Link className={styles.entry} href={'/bai-viet/' + row.id}>
    <ArticleName row={row} />
    <span className={styles.version}>{language(row.locale)}
      <small>{kind}{row.translation_of_job_id && ' từ ' + shortId(row.translation_of_job_id)}</small>
    </span>
    <Score score={row.seoScore} />
    <span className={styles.progress}><VersionStatus row={row} now={now} /></span>
    <time dateTime={row.created_at.toISOString()}>{date(row.created_at)} <small>{time(row.created_at)}</small></time>
    <ChevronRight16 className={styles.chevron} />
  </Link>
}

function Versions({ rows, now }: { rows: ArticleRow[], now: Date }) {
  const latest = rows[0]!
  if (rows.length === 1) return <VersionLink row={latest} now={now} />
  const original = rows.find(r => !r.is_translation && r.mode !== 'rewrite' && !r.retry_of_job_id) ?? latest
  const languages = new Set(rows.map(row => row.locale))
  // Giống bộ lọc Lỗi viết, bỏ qua lần lỗi đã được viết lại.
  const retried = new Set(rows.filter(row => row.status !== 'canceled').map(row => row.retry_of_job_id))
  const errors = rows.filter(row => (row.status === 'failed' && !retried.has(row.id))
    || (row.status === 'ready' && sendState(row)[0] === 'error')).length
  return <details className={styles.versions}>
    <summary className={styles.entry}>
      <ArticleName row={original} group />
      <span className={styles.version}>{number(rows.length)} phiên bản
        <small>{languages.size === 1 ? language(latest.locale) : number(languages.size) + ' ngôn ngữ'}</small>
      </span>
      <Score score={latest.seoScore} />
      <span className={styles.progress}>{errors
        ? <StatusBadge status="error">{number(errors)} bản lỗi</StatusBadge>
        : <><VersionStatus row={latest} now={now} /><small>Bản mới nhất</small></>}</span>
      <time dateTime={latest.created_at.toISOString()}>{date(latest.created_at)} <small>{time(latest.created_at)}</small></time>
      <ChevronRight16 className={styles.chevron} />
    </summary>
    {rows.map(row => <VersionLink key={row.id} row={row} now={now} />)}
  </details>
}

function GroupedRows({ rows, groups, now }: { rows: ArticleRow[], groups: string[], now: Date }) {
  const byGroup = new Map<string, ArticleRow[]>()
  for (const row of rows) {
    const versions = byGroup.get(row.group_id)
    if (versions) versions.push(row)
    else byGroup.set(row.group_id, [row])
  }
  return <div className={styles.library}>
    <div className={styles.columns} aria-hidden="true">
      <span>Bài viết</span><span>Phiên bản</span><span>SEO</span><span>Trạng thái</span><span>Ngày tạo</span>
    </div>
    <ul aria-label="Bài viết theo nhóm">
      {groups.map(id => {
        const versions = byGroup.get(id)
        return versions && <li key={id}><Versions rows={versions} now={now} /></li>
      })}
    </ul>
  </div>
}

export function Rows({ rows, groups, now, company, admin, user }: {
  rows: ArticleRow[], groups: string[] | null, now: Date, company: boolean, admin: boolean, user: string
}) {
  const [selected, setSelected] = useState<string[]>([])
  const [warning, setWarning] = useState(false)
  const storage = 'crm:selection:' + user
  useEffect(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(storage) || '[]')
      if (Array.isArray(saved)) setSelected(saved.filter(id => typeof id === 'string').slice(0, 100))
    } catch { /* Vẫn chọn được bài trong trang hiện tại. */ }
  }, [storage])
  function remember(ids: string[]) {
    setSelected(ids)
    try { sessionStorage.setItem(storage, JSON.stringify(ids)) } catch { /* Trình duyệt tắt lưu trữ. */ }
  }
  if (groups) return <GroupedRows rows={rows} groups={groups} now={now} />
  const visible = new Map(rows.map(row => [row.id, row]))
  const checked = selected.filter(id => visible.has(id)).length
  const hidden = selected.length - checked
  const selection = <ul className={styles.selection} aria-label="Bài đã chọn">
    {selected.map(id => {
      const row = visible.get(id)
      return <li key={id}><code>{shortId(id)}</code>
        {row ? <span>{articleTitle(row)}<small>{row.domain}{row.needsReview && !row.delivery && ' · Cần duyệt'}</small></span> : <span>Ngoài trang này</span>}
      </li>
    })}
  </ul>
  function update(ids: string[], add: boolean) {
    const next = add ? [...new Set([...selected, ...ids])] : selected.filter(id => !ids.includes(id))
    if (next.length > 100) setWarning(true)
    else remember(next)
  }
  return <>
    {selected.length > 0 && <div className={styles.bulk}>
      <strong role="status">Đã chọn {selected.length} bài{hidden > 0 && ` · ${hidden} bài ngoài trang này`}</strong>
      <span>Chọn được qua nhiều trang, tối đa 100</span>
      <ArticleAction operation="send" ids={selected} selection={selection} size={32} variant="primary" onComplete={ids => update(ids, false)}
        message="Chỉ gửi khi đã kiểm tra cảnh báo trong mục Biên tập của từng bài đã chọn, kể cả bài ngoài trang này. Website có thể đăng ngay khi nhận." />
      <ArticleAction operation="copy" ids={selected} size={32} />
      <ArticleAction operation="delete" ids={selected} selection={selection} size={32} onComplete={ids => update(ids, false)} />
      <Button variant="ghost" size={32} onClick={() => remember([])}>Bỏ chọn</Button>
    </div>}
    <Dialog title="Đã đạt giới hạn chọn bài" open={warning} onClose={() => setWarning(false)}>Mỗi lần chỉ chọn tối đa 100 bài.</Dialog>
    {!!rows.length && <Table className={styles.table} role="table" aria-label="Các lần viết bài">
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader" className={styles.select}><Checkbox aria-label="Chọn tất cả bài trên trang" checked={checked === rows.length} indeterminate={checked > 0 && checked < rows.length}
          onChange={e => update(rows.map(r => r.id), e.target.checked)}><span className={styles.mobile}>Chọn tất cả trên trang</span></Checkbox></th>
        <th scope="col" role="columnheader">Bài viết</th><th scope="col" role="columnheader" className={styles.state}>Viết</th><th scope="col" role="columnheader" className={styles.state}>Giao</th>
        <th scope="col" role="columnheader" className={styles.account}>{admin ? 'Khách hàng · Model' : 'Model'}</th>
        <th scope="col" role="columnheader" className={styles.when}>Thời gian</th>
        {company && <th scope="col" role="columnheader" className={styles.cost}>Chi phí</th>}
        <th scope="col" role="columnheader" className={styles.action}>Thao tác</th>
      </tr></thead>
      <tbody role="rowgroup">{rows.map(row => {
        const [writeTone, writeLabel] = writeState(row, now)
        const [sendTone, sendLabel] = sendState(row)
        const step = stages[row.writing_stage ?? '']?.[0]
        return <tr role="row" key={row.id} aria-selected={selected.includes(row.id)}>
          <td role="cell" className={styles.select}><Checkbox checked={selected.includes(row.id)} aria-label={'Chọn bài ' + articleTitle(row) + ' ' + shortId(row.id)} onChange={e => update([row.id], e.target.checked)} /></td>
          <td role="cell" className={styles.title}><Link href={'/bai-viet/' + row.id}><ArticleName row={row} showCustomer={false} /></Link>
            <small>{language(row.locale)}{row.languages.length > 0 && ' + ' + row.languages.map(language).join(', ')}
              {row.seoScore != null && ' · SEO ' + row.seoScore + '/100'}</small>
            <small className={styles.compact}>{[row.customer, row.model_code].filter(Boolean).join(' · ')}</small>
          </td>
          <td role="cell" className={styles.state}><span aria-hidden className={styles.mobile}>Viết</span><StatusBadge status={writeTone}>{writeLabel}</StatusBadge>
            {row.status === 'writing' && (stalled(row, now) ? <small>Worker dừng giữa chừng</small>
              : <small>{step && `Bước ${step}/5 · `}{elapsed(row.started_at, now)}</small>)}
            {row.status === 'failed' && <small className={styles.error}>{row.error_message}</small>}
          </td>
          <td role="cell" className={styles.state}><span aria-hidden className={styles.mobile}>Giao</span><StatusBadge status={sendTone}>{sendLabel}</StatusBadge>
            {row.delivery === 'failed' ? <small className={styles.error}>{[row.http_status ? 'HTTP ' + row.http_status : row.deliveryError, 'Đã gửi ' + row.attempts + ' lần'].filter(Boolean).join(' · ')}</small>
              : row.id_post != null ? <small>ID bài {String(row.id_post)}</small>
              : row.delivery_history_removed_at || row.publication_canceled_at ? null
              : row.auto_deliver && row.scheduled_at && !row.delivery ? <small>Tự gửi lúc {time(row.scheduled_at)}</small>
              : !row.webhook && !row.delivery && row.status === 'ready' && <small className={styles.wait}>Website chưa có webhook</small>}
          </td>
          <td role="cell" className={styles.account}>{admin ? <>{row.customer}<small>{row.model_code}</small></> : row.model_code}</td>
          <td role="cell" className={styles.when}>{source(row)}<small>{row.scheduled_at && 'Hẹn '}{stamp(row.scheduled_at ?? row.created_at)}</small></td>
          {company && <td role="cell" className={styles.cost}><span aria-hidden className={styles.mobile}>Chi phí</span><Cost row={row} admin={admin} /></td>}
          <td role="cell" className={styles.action}><MainAction row={row} admin={admin} /></td>
        </tr>
      })}</tbody>
    </Table>}
  </>
}
