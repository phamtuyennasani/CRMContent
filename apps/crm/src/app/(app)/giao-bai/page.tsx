import Link from 'next/link'
import { routes } from '@crm/core/mode'
import { MoreBold, Send } from '@/components/icons'
import { PageTopbar } from '@/components/shell/page-topbar'
import { ButtonLink, EmptyState, Notice, PageHeader, Pagination, Table } from '@/components/ui'
import { number } from '@/components/providers/format'
import { canRetry, DateStack, DeliveryBadge, events, NextAttempt } from '@/components/deliveries/status'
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
        <PageHeader title="Giao bài"
          description={<>Mỗi lượt gửi bài hoặc báo lỗi về website. Hệ thống tự gửi tối đa {attempts['article.ready']} lần, cách nhau {number(retryMinutes)} phút.</>} />
        <DeliveryFilters key={href()} filters={filters} sites={sites} customers={customers} counts={counts} />
        {error && <Notice tone="error">{error}</Notice>}
        {params.xong === 'gui' && <Notice>Đã đưa bài vào hàng đợi gửi lại.</Notice>}
        {params.xong === 'huy' && <Notice>Đã hủy lịch đăng và xóa lượt giao chưa gửi.</Notice>}
        <Table className={styles.table} aria-label="Danh sách lượt giao">
          <thead><tr>
            <th>Bài viết</th><th>Sự kiện</th><th>Trạng thái</th><th>Website</th><th>Số lần</th><th>HTTP</th>
            <th>ID bài</th><th>Đã giao lúc</th><th>Lần thử tiếp</th><th>Thao tác</th>
          </tr></thead>
          <tbody>
            {rows.map(item => {
              const max = attempts[item.event]
              const link = href({ luot: item.id })
              return (
                <tr key={item.id} aria-selected={item.id === detail?.id}>
                  <td><Link href={link} scroll={false}>{item.keyword}</Link></td>
                  <td>{events[item.event]}</td>
                  <td><DeliveryBadge status={item.status} /></td>
                  <td>{item.siteDomain}</td>
                  <td>{number(item.attemptCount)}/{number(max)}</td>
                  <td className={item.status === 'failed' && item.httpStatus ? styles.error : ''}>{item.httpStatus ?? '—'}</td>
                  <td title={item.idPost === null ? undefined : String(item.idPost)}>{item.idPost ?? '—'}</td>
                  <td>{item.deliveredAt ? <DateStack date={item.deliveredAt} /> : <span className={styles.muted}>—</span>}</td>
                  <td><NextAttempt item={item} max={max} /></td>
                  <td>{canRetry(item)
                    ? <ButtonLink size={32} variant={item.attemptCount >= max ? 'primary' : 'secondary'}
                      href={href({ luot: item.id, gui: '1' })} scroll={false}>Gửi lại</ButtonLink>
                    : <ButtonLink size={32} variant="ghost" icon={<MoreBold />} aria-label={'Chi tiết lượt giao ' + item.keyword} href={link} scroll={false} />}</td>
                </tr>
              )
            })}
            {!rows.length && <tr><td colSpan={10}>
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
