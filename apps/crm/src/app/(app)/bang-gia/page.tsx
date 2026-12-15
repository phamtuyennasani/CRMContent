import { routes } from '@crm/core/mode'
import { ButtonLink, Topbar } from '@/components/ui'
import { pricingData } from '@/server/providers'
import { featureMetadata } from '@/server/session'
import { PriceList } from './price-list'

export const generateMetadata = featureMetadata('pricing')

export default async function Page({ searchParams }: { searchParams: Promise<{ them?: string, model?: string }> }) {
  const [data, query] = await Promise.all([pricingData(), searchParams])
  const initial = data.models.find(model => model.code === query.model)
  return (
    <>
      <Topbar items={[{ label: 'Bàn biên tập', href: '/' }, { label: 'Bảng giá' }]}
        actions={<ButtonLink href={routes.articles + '/moi'} variant="secondary">Viết bài</ButtonLink>} />
      <PriceList key={query.them + '-' + initial?.code} data={data} initial={query.them === '1' ? initial?.code ?? '' : null} />
    </>
  )
}
