import Link from 'next/link'
import { planLabel, routes, vietnamDay } from '@crm/core'
import { Badge, ButtonLink, EmptyState, Notice, StatusBadge, Table, Tabs } from '@/components/ui'
import { CustomerEditor } from '@/components/customers/editor'
import { credits, dateTime, number, pageNumber, param, queryUrl, usd, vnd, type Query } from '@/components/customers/format'
import { Ledger } from '@/components/customers/ledger'
import { Articles, CursorLinks, DetailHeader, Pages, writePath } from '@/components/customers/records'
import { CustomerAvatar, PlanSummary } from '@/components/customers/summary'
import { TopupButton } from '@/components/customers/topup'
import { TopupHistory } from '@/components/customers/topup-history'
import { PaymentHistory } from '@/components/customers/payment-history'
import { AutoRenew, SubscribeButton } from '@/components/customers/subscribe'
import { SubscriptionHistory } from '@/components/customers/subscription-history'
import { SiteTable } from '@/components/sites/table'
import { customerCosts, customerDetail, customerOptions, customerPackages, customerPaymentList, customerTopups, ledger, pageSize } from '@/server/customers'
import { featureMetadata } from '@/server/session'
import common from '@/components/customers/records.module.css'
import styles from '../customers.module.css'

export const generateMetadata = featureMetadata('customers')

async function Topups({ id, path, page, action }: { id: string, path: string, page: number, action: React.ReactNode }) {
  const items = await customerTopups(id, page)
  return <>
    {action && <div className={styles.actions}>{action}</div>}
    <TopupHistory items={items.slice(0, pageSize)} />
    <Pages page={page} more={items.length > pageSize} href={trang => queryUrl(path, { tab: 'mua-them', trang })} />
  </>
}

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
  const [customer, options, subscriptions] = await Promise.all([customerDetail(id), customerOptions(), customerPackages(id, pageNumber(query))])
  const path = `${routes.customers}/${customer.id}`
  const tab = param(query.tab)
  const cursor = param(query.sau).slice(0, 500)
  const { plan, balance } = customer
  const extra = balance.extra
  const topup = <TopupButton customerId={customer.id} price={plan.kind === 'credits' ? plan.creditValueVnd : null} remaining={extra.remaining} />
  const sections = [
    { label: `Website · ${number(customer.sites)}`, href: `${path}?tab=website` },
    { label: `Bài viết · ${number(customer.articles)}`, href: `${path}?tab=bai-viet` },
    { label: 'Lịch sử hạn mức', href: path },
    { label: 'Gói đã đăng ký', href: `${path}?tab=goi` },
    ...(plan.kind === 'credits' || extra.bought > 0 ? [{ label: 'Credit mua thêm', href: `${path}?tab=mua-them` }] : []),
    { label: 'Chi phí AI', href: `${path}?tab=chi-phi` },
  ]
  const selected = sections.find(section => section.href === `${path}?tab=${tab}`)?.href ?? path
  const renewal = 'name' in plan && subscriptions.open.length > 0 && <AutoRenew customerId={customer.id} open={subscriptions.open} now={new Date()} />
  const history = selected === path ? await ledger(customer.id, cursor) : null
  return <>
    <DetailHeader path={routes.customers} root="Khách hàng" crumb={customer.name} name={customer.name}
      icon={<CustomerAvatar name={customer.name} large />} actions={<>
        <SubscribeButton customerId={customer.id} packages={options.packages} open={subscriptions.open}
          other={plan.kind === 'own' || plan.kind === 'unlimited' ? planLabel[plan.kind] : undefined} />
        <CustomerEditor customer={customer} options={options} />
        {customer.sites ? <ButtonLink href={queryUrl(writePath, { customer: customer.id })}>Viết bài cho khách</ButtonLink>
          : <ButtonLink href={queryUrl(routes.websites, { customer: customer.id })}>Thêm website</ButtonLink>}
      </>}>
      <Badge className={styles.badge ?? ''}>{'name' in plan ? plan.name : planLabel[plan.kind]}</Badge>
      {customer.login ? <StatusBadge status={customer.login.enabled ? 'success' : 'attention'}>
        {customer.login.enabled ? 'Cho phép đăng nhập' : 'Đã khóa'} · {customer.login.username}
      </StatusBadge> : <StatusBadge status="neutral">Chưa có tài khoản</StatusBadge>}
      {[customer.email, customer.phone].filter(Boolean).join(' · ')}
    </DetailHeader>
    <PlanSummary balance={balance} topup={topup} renewal={renewal} images={customer.images} modelsByCode={new Map([...options.models, ...options.imageModels].map(model => [model.code, model.name]))}
      grants={{ images: customer.allowImages, imageMonthlyLimit: customer.imageMonthlyLimit, research: customer.allowResearch }} />
    <div className={styles.notices}>
      {subscriptions.debt && <Notice tone="warning">Khách còn nợ <strong>{vnd(subscriptions.debt.amount)}</strong>{subscriptions.debt.cycles > 1 && ` của ${number(subscriptions.debt.cycles)} chu kỳ`}.
        {tab !== 'goi' && <> <Link href={`${path}?tab=goi`}>Ghi nhận thanh toán</Link></>}</Notice>}
      {'name' in plan && !balance.active && <Notice tone="warning">
        {plan.startsAt > new Date() ? `Gói ${plan.name} bắt đầu lúc ${dateTime(plan.startsAt)}. Khách chưa viết bài được trước lúc đó.`
          : `Gói ${plan.name} đã hết hạn lúc ${dateTime(plan.endsAt)}. Đăng ký gói mới để khách viết tiếp.`}
        {extra.remaining > 0 && plan.kind === 'credits' && ' Credit mua thêm vẫn được giữ và dùng tiếp khi có gói mới.'}</Notice>}
      {balance.active && subscriptions.open.filter(item => item.startsAt > new Date() && !item.renewed).map(item => <Notice key={item.id}>Gói tiếp theo: <strong>{item.name}</strong>, từ {dateTime(item.startsAt)} đến {dateTime(item.endsAt)}.</Notice>)}
      {plan.kind !== 'credits' && extra.remaining > 0 && <Notice tone="warning">Khách còn {credits(extra.remaining)} Credit mua thêm. Dùng tiếp được khi có gói Theo Credit.</Notice>}
    </div>
    {customer.notes && <p className={styles.notes}><strong>Ghi chú</strong> · {customer.notes}</p>}
    <div className={common.tabs}><Tabs items={sections} current={selected} label="Chi tiết khách hàng" /></div>
    {tab === 'website' && <SiteTable customerId={customer.id} path={selected} cursor={cursor} />}
    {tab === 'bai-viet' && <Articles customerId={customer.id} path={path} cursor={cursor} />}
    {selected === `${path}?tab=mua-them` && <Topups id={customer.id} path={path} page={pageNumber(query)} action={plan.kind !== 'credits' && topup} />}
    {tab === 'goi' && <>
      <SubscriptionHistory items={subscriptions.items.slice(0, pageSize)} customerId={customer.id} first={pageNumber(query) === 1} today={vietnamDay(new Date())} />
      <Pages page={pageNumber(query)} more={subscriptions.items.length > pageSize} href={trang => queryUrl(path, { tab: 'goi', trang })} />
      <PaymentHistory items={await customerPaymentList(customer.id)} />
    </>}
    {tab === 'chi-phi' && <Costs id={customer.id} path={path} page={pageNumber(query)} />}
    {history && <>
      <Ledger key={cursor} items={history.items} customerId={customer.id} />
      <CursorLinks base={path} cursor={cursor} next={history.nextCursor} />
    </>}
  </>
}
