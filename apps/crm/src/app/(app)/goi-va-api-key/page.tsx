import Link from 'next/link'
import { dayOf, routes, vietnamDay } from '@crm/core'
import { defaultImageSize } from '@crm/core/image-size'
import { Alert16, KeyLight, Plus } from '@/components/icons'
import { Badge, ButtonLink, Card, EmptyState, Notice, PageHeader, StatusBadge, Table, Topbar } from '@/components/ui'
import { day, number, pageNumber, unit, type Query } from '@/components/customers/format'
import { KeyActions, KeyEditor } from '@/components/customers/connections'
import { Pages, writePath } from '@/components/customers/records'
import { PlanSummary } from '@/components/customers/summary'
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
  if (item.status === 'reserved') return <span className={styles.held}>
    {item.pending_reason ? 'Chờ đối soát' : 'Đang giữ'}<br />{number(item.amount)} {unit(item.quota_mode)}
  </span>
  return <>{number(item.amount)} {unit(item.quota_mode)}</>
}

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const page = pageNumber(await searchParams)
  const { customer, balance, connections, history, allowed, research, imageGrant, images } = await ownPlan(page)
  return <>
    <Topbar items={[{ label: customer.name, href: routes.articles }, { label: 'Gói & API key' }]}
      actions={<ButtonLink href={writePath} icon={<Plus />}>Viết bài</ButtonLink>} />
    <PageHeader title="Gói & API key" description="Xem hạn mức còn lại và quản lý key AI riêng của bạn." />
    <PlanSummary balance={balance} allowed={allowed} />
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
              : imageGrant === 'credits' ? 'Mỗi ảnh trừ Credit theo giá ảnh của model.'
              : images ? `Còn ${number(images.remaining)}/${number(images.limit)} ảnh tháng này · đang giữ ${number(images.reserved)}.` : 'Không giới hạn số ảnh.'}</p>
          </div></header>
        </Card>
        <ResearchKeys keys={research.keys} companyAllowed={research.companyAllowed} enabled={research.enabled} />
      </section>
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
        <Pages page={page} more={history.length > 10} href={trang => `${routes.plan}?trang=${trang}`} />
      </Card>
    </div>
  </>
}
