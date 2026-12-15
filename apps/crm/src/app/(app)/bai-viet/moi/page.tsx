import { randomUUID } from 'node:crypto'
import { ButtonLink, EmptyState, Topbar } from '@/components/ui'
import { articleContext, readScope, writerOptions } from '@/server/articles'
import { value, type Params } from '@/components/articles/format'
import { CreateForm } from './form'

export const metadata = { title: 'Viết bài mới' }

export default async function CreateArticlePage({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await articleContext()
  const scope = await readScope(ctx)
  const params = await searchParams
  const site = scope.sites.find(s => s.id === value(params.site ?? params.siteId))
    ?? scope.sites.find(s => s.customer_id === value(params.customer)) ?? scope.sites[0]
  if (!site) return <>
    <Topbar items={[{ label: 'Bài viết', href: '/bai-viet' }, { label: 'Viết bài mới' }]} />
    <EmptyState title="Thêm website đầu tiên" description="Thêm nơi nhận trước khi tạo bài viết."
      actions={<ButtonLink href="/website">Thêm website</ButtonLink>} />
  </>
  const now = new Date()
  const options = await writerOptions(ctx, site.customer_id, now)
  return <CreateForm key={JSON.stringify([site.id, params.analysis, params.keyword, params.locale])}
    scope={scope} initial={options} siteId={site.id} request={randomUUID()} user={ctx.session.userId}
    analysis={ctx.companyAdmin && value(params.site) === site.id ? value(params.analysis) : ''}
    keyword={value(params.keyword ?? params.tuKhoa).slice(0, 500)} locale={value(params.locale ?? params.language) || 'vi'} now={now} />
}
