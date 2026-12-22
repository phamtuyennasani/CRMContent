import Link from 'next/link'
import { dayOf, routes, vietnamDay } from '@crm/core'
import { defaultImageSize } from '@crm/core/image-size'
import { Alert16, KeyLight, Plus } from '@/components/icons'
import { Badge, ButtonLink, Card, EmptyState, Notice, PageHeader, StatusBadge, Table, Topbar } from '@/components/ui'
import { credits, date, day, number, pageNumber, param, queryUrl, unit, vnd, type Query } from '@/components/customers/format'
import { KeyActions, KeyEditor } from '@/components/customers/connections'
import { Pages, writePath } from '@/components/customers/records'
import { PlanSummary } from '@/components/customers/summary'
import { signed } from '@/components/customers/topup-history'
import { ResearchKeys } from '@/components/customers/research-keys'
import { ownPlan } from '@/server/customers'
import { featureMetadata } from '@/server/session'
import styles from './plan.module.css'

export const generateMetadata = featureMetadata('plan')

type History = Awaited<ReturnType<typeof ownPlan>>['history']

function Usage({ item }: { item: History[number] }) {
  if (item.key_mode === 'own' && !item.quota_mode) return <span className={styles.own}>Key riêng</span>
  if (!item.quota_mode || item.amount == null) return 'Không trừ'
  if (item.status === 'released') return <span className="muted">Đã hoàn</span>
  const extra = Number(item.extra_amount) > 0 && <small>gồm {credits(item.extra_amount!)} mua thêm</small>
  if (item.status === 'reserved') return <span className={styles.held}>
    {item.pending_reason ? 'Chờ đối soát' : 'Đang giữ'}<br />{credits(item.amount)} {unit(item.quota_mode)}{extra}
  </span>
  return <>{credits(item.amount)} {unit(item.quota_mode)}{extra}</>
}

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams
  const page = pageNumber(query)
  const topupPage = pageNumber({ trang: param(query.mua) })
  const { customer, balance, connections, history, allowed, research, imageGrant, images, topups, upcoming } = await ownPlan(page, topupPage)
  const extra = balance.extra.remaining
  return <>
    <Topbar items={[{ label: customer.name, href: routes.articles }, { label: 'Gói & API key' }]}
      actions={<ButtonLink href={writePath} icon={<Plus />}>Viết bài</ButtonLink>} />
    <PageHeader title="Gói & API key" description="Xem hạn mức còn lại và quản lý key AI riêng của bạn." />
    <PlanSummary balance={balance} images={images} allowed={allowed} upcoming={upcoming} />
    {extra > 0 && (balance.plan.kind !== 'credits' || !balance.active) && <Notice>Bạn còn {credits(extra)} Credit mua thêm. {balance.plan.kind === 'credits' ? 'Dùng tiếp được khi có gói mới.' : 'Dùng tiếp được khi có gói Theo Credit.'}</Notice>}
    <div className={styles.columns}>
      <section className={styles.keys}>
        <header>
          <div><h2>API key riêng</h2><p>Chỉ phần dùng key hệ thống mới tính vào hạn mức, kể cả ảnh của bài viết bằng key riêng.</p></div>
          <KeyEditor />
        </header>
        {connections.map(connection => <Card key={connection.id} className={styles.key}>
          <header>
            <div>
              <h3>{connection.name}</h3>
              <p>{connection.baseUrl} · <code aria-label="API key đã ẩn">••••••••</code></p>
            </div>
            <StatusBadge status="success">Đã lưu</StatusBadge>
          </header>
          <div className={styles.chips}>
            {connection.isDefault && <Badge className={styles.defaultKey}>Mặc định {connection.purpose === 'text' ? 'viết bài' : 'tạo ảnh'}</Badge>}
            <code>{connection.model}</code>
            {connection.purpose === 'image' && <span>{(connection.imageSize ?? defaultImageSize).replace('x', '×')}</span>}
          </div>
          <KeyActions connection={connection} />
        </Card>)}
        {!connections.length && <EmptyState title="Chưa có API key riêng" icon={<KeyLight />}
          description="Thêm key và chọn model viết bài hoặc tạo ảnh." />}
        <Notice tone="warning" icon={<Alert16 />}>Key không hiện lại sau khi lưu. Widget trên website dùng ngay key mặc định mới.</Notice>
        <Card className={styles.key}>
          <header><div><h3>Tạo ảnh bằng API của công ty</h3>
            <p>{imageGrant === 'none' ? 'Chưa được cấp. Thêm key tạo ảnh riêng để tạo ảnh cho bài viết.'
              : !allowed.image.length ? 'Chưa có model ảnh dùng được. Liên hệ công ty hoặc thêm key tạo ảnh riêng.'
              : imageGrant === 'credits' ? 'Mỗi ảnh tạo được trừ Credit theo giá của model.'
              : images ? `Còn ${number(images.remaining)}/${number(images.limit)} ảnh ${images.monthly ? 'tháng này' : 'của gói'} · đang giữ ${number(images.reserved)}.` : 'Không giới hạn số ảnh.'}</p>
          </div></header>
        </Card>
        <ResearchKeys keys={research.keys} companyAllowed={research.companyAllowed} enabled={research.enabled} />
      </section>
      <div className={styles.side}>
      <Card className={styles.history} title="Lịch sử sử dụng">
        {history.length ? <Table role="table" aria-label="Lịch sử sử dụng">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Bài</th>
            <th scope="col" role="columnheader">Ngày</th>
            <th scope="col" role="columnheader">Đã trừ</th>
          </tr></thead>
          <tbody role="rowgroup">{history.slice(0, 10).map(item => {
            const iso = item.quota_day ? dayOf(item.quota_day) : vietnamDay(item.scheduled_at ?? item.created_at)
            return <tr role="row" key={`${item.id}-${item.charge_key}`}>
              <td role="cell">{item.keyword ? <Link href={`${routes.articles}/${item.id}`}>{item.keyword}</Link> : 'Bài đã xóa'}
                {item.charge_key?.startsWith('image:') ? ' · Tạo lại ảnh'
                  : (item.charge_key === 'images' || (item.key_mode === 'own' && item.quota_mode === 'credits')) && ' · Ảnh của bài'}</td>
              <td role="cell"><span aria-hidden className={styles.mobile}>Ngày</span><time dateTime={iso} title={day(iso)}>{day(iso).slice(0, 5)}</time></td>
              <td role="cell"><span aria-hidden className={styles.mobile}>Đã trừ</span><Usage item={item} /></td>
            </tr>
          })}</tbody>
        </Table> : <p className={styles.empty}>Chưa có lịch sử sử dụng.</p>}
        <Pages page={page} more={history.length > 10} href={trang => queryUrl(routes.plan, { trang, mua: topupPage > 1 ? topupPage : '' })} />
      </Card>
      {(topups.length > 0 || topupPage > 1) && <Card className={styles.history} title="Credit đã mua thêm">
        <Table role="table" aria-label="Credit đã mua thêm">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Ngày</th>
            <th scope="col" role="columnheader">Credit</th>
            <th scope="col" role="columnheader">Số tiền</th>
          </tr></thead>
          <tbody role="rowgroup">{topups.slice(0, 10).map(item => <tr role="row" key={item.id}>
            <td role="cell">{date(item.createdAt)}{item.credits < 0 && ' · Điều chỉnh giảm'}</td>
            <td role="cell"><span aria-hidden className={styles.mobile}>Credit</span>{signed(item.credits, credits(item.credits))}</td>
            <td role="cell"><span aria-hidden className={styles.mobile}>Số tiền</span>{vnd(item.amountVnd)}</td>
          </tr>)}</tbody>
        </Table>
        <Pages page={topupPage} more={topups.length > 10} href={mua => queryUrl(routes.plan, { trang: page > 1 ? page : '', mua })} />
      </Card>}
      </div>
    </div>
  </>
}
