import { planLabel, routes } from '@crm/core'
import { Badge, ButtonLink, EmptyState, Notice, StatusBadge, Table, Tabs } from '@/components/ui'
import { CustomerEditor } from '@/components/customers/editor'
import { dateTime, number, pageNumber, param, queryUrl, usd, type Query } from '@/components/customers/format'
import { Ledger } from '@/components/customers/ledger'
import { Articles, CursorLinks, DetailHeader, Pages, writePath } from '@/components/customers/records'
import { CustomerAvatar, PlanSummary } from '@/components/customers/summary'
import { SiteTable } from '@/components/sites/table'
import { customerCosts, customerDetail, customerOptions, ledger, pageSize } from '@/server/customers'
import { featureMetadata } from '@/server/session'
import common from '@/components/customers/records.module.css'
import styles from '../customers.module.css'

export const generateMetadata = featureMetadata('customers')

async function Costs({ id, path, page }: { id: string, path: string, page: number }) {
  const calls = await customerCosts(id, page)
  const labels = { draft: 'Viết bài', image: 'Tạo ảnh', image_plan: 'Mô tả ảnh', keyword: 'Từ khóa', outline: 'Dàn ý', seo_repair: 'Sửa SEO' }
  return <>
    {calls.length ? <Table role="table" aria-label="Chi phí AI" className={common.table}>
      <thead role="rowgroup"><tr role="row">
        <th scope="col" role="columnheader">Bài</th>
        <th scope="col" role="columnheader">Thời gian</th>
        <th scope="col" role="columnheader">Giai đoạn</th>
        <th scope="col" role="columnheader">Model</th>
        <th scope="col" role="columnheader" className="num">Chi phí (USD)</th>
      </tr></thead>
      <tbody role="rowgroup">{calls.slice(0, pageSize).map(call => <tr role="row" key={call.id}>
        <td role="cell" className={common.lead}><strong>{call.keyword ?? '—'}</strong></td>
        <td role="cell"><span className={common.mobile} aria-hidden>Thời gian</span>{dateTime(call.requested_at)}</td>
        <td role="cell"><span className={common.mobile} aria-hidden>Giai đoạn</span>{labels[call.stage]}</td>
        <td role="cell"><span className={common.mobile} aria-hidden>Model</span>{call.model_code}</td>
        <td role="cell" className="num"><span className={common.mobile} aria-hidden>Chi phí (USD)</span>{call.key_mode === 'own' ? 'Key riêng' : call.cost_usd == null ? 'Chưa có dữ liệu'
          : `${call.cost_source === 'estimated' ? 'Ước tính ' : ''}${usd(call.cost_usd)}`}</td>
      </tr>)}</tbody>
    </Table> : <EmptyState title="Chưa có lần gọi AI nào" />}
    <Pages page={page} more={calls.length > pageSize} href={trang => queryUrl(path, { tab: 'chi-phi', trang })} />
  </>
}

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>, searchParams: Promise<Query> }) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const [customer, options] = await Promise.all([customerDetail(id), customerOptions()])
  const path = `${routes.customers}/${customer.id}`
  const tab = param(query.tab)
  const cursor = param(query.sau).slice(0, 500)
  const sections = [
    { label: `Website · ${number(customer.sites)}`, href: `${path}?tab=website` },
    { label: `Bài viết · ${number(customer.articles)}`, href: `${path}?tab=bai-viet` },
    { label: 'Lịch sử hạn mức', href: path },
    { label: 'Chi phí AI', href: `${path}?tab=chi-phi` },
  ]
  const selected = sections.find(section => section.href === `${path}?tab=${tab}`)?.href ?? path
  const history = selected === path ? await ledger(customer.id, cursor) : null
  return <>
    <DetailHeader path={routes.customers} root="Khách hàng" crumb={customer.name} name={customer.name}
      icon={<CustomerAvatar name={customer.name} large />} actions={<>
        <CustomerEditor customer={customer} options={options} />
        {customer.sites ? <ButtonLink href={queryUrl(writePath, { customer: customer.id })}>Viết bài cho khách</ButtonLink>
          : <ButtonLink href={queryUrl(routes.websites, { customer: customer.id })}>Thêm website</ButtonLink>}
      </>}>
      <Badge className={styles.badge ?? ''}>{planLabel[customer.plan.kind]}</Badge>
      {customer.login ? <StatusBadge status={customer.login.enabled ? 'success' : 'attention'}>
        {customer.login.enabled ? 'Cho phép đăng nhập' : 'Đã khóa'} · {customer.login.username}
      </StatusBadge> : <StatusBadge status="neutral">Chưa có tài khoản</StatusBadge>}
      {[customer.email, customer.phone].filter(Boolean).join(' · ')}
    </DetailHeader>
    <PlanSummary balance={customer.balance} modelsByCode={new Map(options.models.map(model => [model.code, model.name]))}
      grants={{ images: customer.allowImages, imageMonthlyLimit: customer.imageMonthlyLimit, research: customer.allowResearch }} />
    {!customer.balance.active && <Notice tone="warning">Gói chưa có hiệu lực hoặc đã hết hạn.</Notice>}
    {customer.notes && <p className={styles.notes}><strong>Ghi chú</strong> · {customer.notes}</p>}
    <div className={common.tabs}><Tabs items={sections} current={selected} label="Chi tiết khách hàng" /></div>
    {tab === 'website' && <SiteTable customerId={customer.id} path={selected} cursor={cursor} />}
    {tab === 'bai-viet' && <Articles customerId={customer.id} path={path} cursor={cursor} />}
    {tab === 'chi-phi' && <Costs id={customer.id} path={path} page={pageNumber(query)} />}
    {history && <>
      <Ledger key={cursor} items={history.items} customerId={customer.id} />
      <CursorLinks base={path} cursor={cursor} next={history.nextCursor} />
    </>}
  </>
}
