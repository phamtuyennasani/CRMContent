import Link from 'next/link'
import { routes } from '@crm/core/mode'
import { Send } from '@/components/icons'
import { PageTopbar } from '@/components/shell/page-topbar'
import { ButtonLink, EmptyState, Notice, PageHeader, Pagination, StatusBadge, Table } from '@/components/ui'
import { number } from '@/components/providers/format'
import { canRetry, DateStack, eventName, events, NextAttempt } from '@/components/deliveries/status'
import { delivery } from '@/components/articles/format'
import { DeliveryFilters } from '@/components/deliveries/filters'
import { DeliveryDrawer } from '@/components/deliveries/drawer'
import { deliveryData, type DeliveryQuery } from '@/server/deliveries'
import { featureMetadata } from '@/server/session'
import styles from './deliveries.module.css'

export const generateMetadata = featureMetadata('deliveries')

export default async function Page({ searchParams }: { searchParams: Promise<DeliveryQuery> }) {
  const params = await searchParams
  const { rows, detail, error, sites, customers, counts, page, offset, total, attempts, filters, retryMinutes } = await deliveryData(params)
  function href(extra: Record<string, string> = {}) {
    const search = new URLSearchParams()
    for (const [key, value] of Object.entries({ ...filters, trang: page > 1 ? String(page) : '', ...extra })) {
      if (value) search.set(key, value)
    }
    return routes.deliveries + (search.size ? '?' + search : '')
  }
  const filtered = Object.values(filters).some(Boolean)
  const end = offset + rows.length
  return (
    <>
      <PageTopbar title="Giao bài" />
      <div className={styles.page}>
        <PageHeader title="Giao bài" scene="flight"
          description={<>Theo dõi bài và thông báo lỗi gửi đến website. Mỗi bài được gửi tự động tối đa {attempts['article.ready']} lần, cách nhau {number(retryMinutes)} phút.</>} />
        <DeliveryFilters key={href()} filters={filters} sites={sites} customers={customers} counts={counts} />
        {error && <Notice tone="error">{error}</Notice>}
        {params.xong === 'gui' && <Notice>Đã đưa bài vào hàng đợi gửi lại.</Notice>}
        {params.xong === 'huy' && <Notice>Đã hủy lịch đăng và xóa lượt giao chưa gửi.</Notice>}
        <Table className={styles.table} role="table" aria-label="Danh sách lượt giao">
          <thead role="rowgroup"><tr role="row">
            <th scope="col" role="columnheader">Bài viết · Website</th>
            <th scope="col" role="columnheader" className={styles.state}>Sự kiện</th>
            <th scope="col" role="columnheader" className={styles.state}>Giao</th>
            <th scope="col" role="columnheader" className={styles.tries}>Số lần</th>
            <th scope="col" role="columnheader" className={styles.post}>ID bài</th>
            <th scope="col" role="columnheader" className={styles.schedule}>Lịch giao</th>
            <th scope="col" role="columnheader" className={styles.action}>Thao tác</th>
          </tr></thead>
          <tbody role="rowgroup">
            {rows.map(item => {
              const max = attempts[item.event]
              const link = href({ luot: item.id })
              const [tone, label] = delivery[item.status]
              return (
                <tr role="row" className={styles.record} key={item.id} aria-selected={item.id === detail?.id}>
                  <td role="cell" className={styles.title}><Link href={link} scroll={false}>{item.keyword}</Link><small>{item.siteDomain}</small></td>
                  <td role="cell" className={styles.state}><span className={styles.mobile} aria-hidden>Viết</span>{eventName(item)}</td>
                  <td role="cell" className={styles.state}><span className={styles.mobile} aria-hidden>Giao</span><StatusBadge status={tone}>{label}</StatusBadge></td>
                  <td role="cell" className={styles.tries}><span className={styles.mobile} aria-hidden>Số lần gửi</span>{number(item.attemptCount)}/{number(max)}
                    {item.httpStatus != null && <small className={item.status === 'failed' ? styles.error : undefined}>HTTP {item.httpStatus}</small>}</td>
                  <td role="cell" className={styles.post}><span className={styles.mobile} aria-hidden>ID bài</span>{item.idPost ?? '—'}</td>
                  <td role="cell" className={styles.schedule}>
                    {item.deliveredAt && <><small>Đã giao lúc</small><DateStack date={item.deliveredAt} /></>}
                    {item.status === 'pending' && item.nextAttemptAt && <small>Lần thử tiếp</small>}
                    {(item.status === 'pending' || item.status === 'failed') && <NextAttempt item={item} max={max} />}
                    {!item.deliveredAt && item.status !== 'pending' && item.status !== 'failed' && <span className={styles.muted}>—</span>}
                  </td>
                  <td role="cell" className={styles.action}>{canRetry(item)
                    ? <ButtonLink size={32} variant={item.attemptCount >= max ? 'primary' : 'secondary'}
                      href={href({ luot: item.id, gui: '1' })} scroll={false}>Gửi lại</ButtonLink>
                    : <ButtonLink size={32} variant="ghost" aria-label={'Chi tiết lượt giao ' + item.keyword} href={link} scroll={false}>Chi tiết</ButtonLink>}</td>
                </tr>
              )
            })}
            {!rows.length && <tr role="row"><td role="cell" colSpan={7}>
              {filtered ? <EmptyState title="Không có lượt giao phù hợp" variant="filtered"
                actions={<ButtonLink href={routes.deliveries} variant="secondary">Xóa bộ lọc</ButtonLink>} />
                : <EmptyState icon={<Send />} title="Chưa có lượt giao" description="Lượt gửi bài và báo lỗi viết sẽ xuất hiện ở đây." />}
            </td></tr>}
          </tbody>
        </Table>
        {total > 0 && <div className={styles.pager}><Pagination summary={'Hiển thị ' + number(offset + 1) + '–' + number(end) + ' trên ' + number(total)}
          previous={page > 1 ? href({ trang: String(page - 1) }) : null}
          next={end < total ? href({ trang: String(page + 1) }) : null} /></div>}
        {detail && <DeliveryDrawer key={detail.id} item={detail} max={attempts[detail.event]} returnTo={href()} retry={params.gui === '1'} />}
      </div>
    </>
  )
}
