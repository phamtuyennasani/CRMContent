import { routes } from '@crm/core/mode'
import { ButtonLink, Tabs, Topbar } from '@/components/ui'
import { creditPricingData, pricingData } from '@/server/providers'
import { featureMetadata } from '@/server/session'
import { CreditPriceList } from './credit-prices'
import { PriceList } from './price-list'

export const generateMetadata = featureMetadata('pricing')

export default async function Page({ searchParams }: { searchParams: Promise<{ tab?: string, them?: string, model?: string }> }) {
  const query = await searchParams
  const costs = query.tab === 'von'
  const path = costs ? routes.pricing + '?tab=von' : routes.pricing
  const tabs = <Tabs label="Loại giá" current={path} items={[
    { label: 'Giá Credit', href: routes.pricing }, { label: 'Giá vốn AI', href: routes.pricing + '?tab=von' },
  ]} />
  return (
    <>
      <Topbar items={[{ label: 'Bàn biên tập', href: '/' }, { label: 'Bảng giá' }]}
        actions={<ButtonLink href={routes.articles + '/moi'} variant="secondary">Viết bài</ButtonLink>} />
      {costs ? <Costs tabs={tabs} model={query.them === '1' ? query.model ?? '' : null} />
        : <Credits tabs={tabs} model={query.model ?? null} />}
    </>
  )
}

async function Credits({ tabs, model }: { tabs: React.ReactNode, model: string | null }) {
  const data = await creditPricingData()
  const initial = data.models.find(item => item.code === model)?.code ?? null
  return <CreditPriceList data={data} initial={initial} tabs={tabs} />
}

async function Costs({ tabs, model }: { tabs: React.ReactNode, model: string | null }) {
  const data = await pricingData()
  const initial = data.models.find(item => item.code === model)?.code
  return <PriceList key={`${model !== null}-${initial}`} data={data} initial={model === null ? null : initial ?? ''} tabs={tabs} />
}
