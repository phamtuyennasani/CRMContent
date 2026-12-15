import { routes } from '@crm/core/mode'
import { ButtonLink, PageHeader, Topbar } from '@/components/ui'
import { ApiGroup } from '@/components/providers/api-group'
import { ProviderDetail } from '@/components/providers/detail'
import { NewProvider } from '@/components/providers/wizard'
import { providerData } from '@/server/providers'
import { featureMetadata } from '@/server/session'
import styles from './providers.module.css'

export const generateMetadata = featureMetadata('providers')

export default async function Page({ searchParams }: { searchParams: Promise<{ ncc?: string, them?: string }> }) {
  const query = await searchParams
  const { connections, provider, company, choices } = await providerData(query.ncc)
  const selected = provider ? routes.providers + '?ncc=' + encodeURIComponent(provider.code) : routes.providers
  const add = selected + (provider ? '&' : '?') + 'them='
  const group = query.them === 'image' ? 'image' : query.them === 'text' || query.them === '1' ? 'text' : undefined
  return (
    <>
      <Topbar items={[{ label: 'Bàn biên tập', href: '/' }, { label: 'Nhà cung cấp API' }]}
        actions={<ButtonLink href={choices.text.length ? routes.articles + '/moi' : add + 'text'} variant="secondary">Viết bài</ButtonLink>} />
      <PageHeader title="Nhà cung cấp API" description="Mỗi API có nhà cung cấp, Base URL, API key và model mặc định riêng." />
      <div className="stack">
        <div className={styles.groups}>
          {(['text', 'image'] as const).map(purpose =>
            <ApiGroup key={purpose} purpose={purpose} connections={connections.filter(item => item.purpose === purpose)}
              choices={choices[purpose]} activeCode={provider?.code} addHref={add + purpose} />)}
        </div>
        {provider && <ProviderDetail key={provider.code} provider={provider} company={company} />}
      </div>
      {group && <NewProvider key={group} returnTo={selected} purpose={group} />}
    </>
  )
}
