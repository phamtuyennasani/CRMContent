import Link from 'next/link'
import { redirect } from 'next/navigation'
import { PageTopbar } from '@/components/shell/page-topbar'
import { ButtonLink, EmptyState, Notice, PageHeader, Pagination, Tabs } from '@/components/ui'
import { credit, date, href, number, value, type Params } from '@/components/articles/format'
import { LiveUpdates } from '@/components/articles/live'
import { activeJob, articleContext, pageSize, readArticles } from '@/server/articles'
import { featureMetadata } from '@/server/session'
import { Filters, Rows } from './list'

export const generateMetadata = featureMetadata('articles')

export default async function ArticlesPage({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await articleContext()
  const params = await searchParams
  if (value(params.tao) === '1') redirect(href('/bai-viet/moi', params, { tao: '' }))
  const now = new Date()
  const { scope, counts, articles, total, groupIds, page, balance } = await readArticles(ctx, params, now)
  const link = (updates: Params) => href('/bai-viet', params, { page: '', ...updates })
  const grouped = value(params.group) === '1'
  const offset = (page - 1) * pageSize
  const unit = balance?.unit === 'credits' ? 'Credit' : 'bài'
  const month = balance?.month
  const fmt = (n: number, round?: 'down' | 'up') => balance?.unit === 'credits' ? credit(n, round) : number(n)
  const description = grouped ? 'Các phiên bản và bản dịch của cùng một bài'
    : `${number(total)} lần viết${scope.companyAdmin ? ' · ' + number(scope.customers.length) + ' khách hàng' : ''} · Mới nhất trước`
  return <>
    <PageTopbar title="Bài viết" />
    <LiveUpdates active={articles.some(activeJob)} />
    <PageHeader title="Bài viết" description={description} actions={
      <Tabs label="Cách hiển thị" current={link({ group: grouped ? '1' : '' })} items={[
        { label: 'Từng lần viết', href: link({ group: '' }) }, { label: 'Nhóm theo bài gốc', href: link({ group: '1' }) },
      ]} />
    } />
    {month && <Notice><Link href="/goi-va-api-key"><strong>{fmt(month.remaining, 'down')} / {fmt(month.limit)} {unit} còn lại</strong></Link>
      {' · '}{fmt(month.used, 'up')} đã dùng · {fmt(month.reserved, 'up')} đang giữ · Cấp lại {date(month.resetsAt)}</Notice>}
    <Filters key={JSON.stringify(params)} scope={scope} params={params} counts={counts} now={now} />
    <Rows user={ctx.session.userId} rows={articles} groups={groupIds} now={now} company={ctx.env.mode === 'company'} admin={ctx.companyAdmin} />
    {!total ? !scope.sites.length ? <EmptyState title="Thêm website đầu tiên" description="Kết nối website để bắt đầu viết bài."
      actions={<ButtonLink href="/website">Thêm website</ButtonLink>} />
      : Object.keys(params).some(k => k !== 'group' && value(params[k]))
        ? <EmptyState variant="filtered" title="Không tìm thấy bài phù hợp" actions={<ButtonLink href="/bai-viet" variant="secondary">Xóa lọc</ButtonLink>} />
        : <EmptyState title="Chưa có bài viết" actions={<ButtonLink href="/bai-viet/moi">Viết bài đầu tiên</ButtonLink>} />
      : <Pagination summary={`Hiển thị ${number(offset + 1)}–${number(Math.min(offset + pageSize, total))} · ${number(total)} ${grouped ? 'nhóm' : 'bài'}`}
        previous={page > 1 ? link({ page: String(page - 1) }) : null} next={offset + pageSize < total ? link({ page: String(page + 1) }) : null} />}
  </>
}
