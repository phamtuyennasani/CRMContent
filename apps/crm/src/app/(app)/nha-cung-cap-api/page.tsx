import Link from 'next/link'
import { routes } from '@crm/core/mode'
import { Plus, Cpu } from '@/components/icons'
import { ButtonLink, EmptyState, PageHeader, Topbar } from '@/components/ui'
import { ProviderBadge } from '@/components/providers/provider-status'
import { number } from '@/components/providers/format'
import { ProviderDetail } from '@/components/providers/detail'
import { NewProvider } from '@/components/providers/wizard'
import { providerData } from '@/server/providers'
import { featureMetadata } from '@/server/session'
import styles from './providers.module.css'

export const generateMetadata = featureMetadata('providers')

export default async function Page({ searchParams }: { searchParams: Promise<{ ncc?: string, them?: string }> }) {
  const query = await searchParams
  const { providers, provider, company } = await providerData(query.ncc)
  const selected = provider ? routes.providers + '?ncc=' + encodeURIComponent(provider.code) : routes.providers
  return (
    <>
      <Topbar items={[{ label: 'Bàn biên tập', href: '/' }, { label: 'Nhà cung cấp API' }]}
        actions={<ButtonLink href={provider ? routes.articles + '/moi' : routes.providers + '?them=1'} variant="secondary">Viết bài</ButtonLink>} />
      <PageHeader title="Nhà cung cấp API" description="Mọi nhà cung cấp tương thích OpenAI. Chỉ cần tên, Base URL và API key."
        actions={<ButtonLink icon={<Plus />} href={selected + (provider ? '&' : '?') + 'them=1'} scroll={false}>Thêm nhà cung cấp</ButtonLink>} />
      {provider ? (
        <div className={styles.layout}>
          <nav className={styles.list} aria-label="Nhà cung cấp">
            {providers.map(item => {
              const { text, image } = item.enabledModels
              return (
                <Link key={item.code} href={routes.providers + '?ncc=' + encodeURIComponent(item.code)} scroll={false}
                  aria-current={item.code === provider.code ? 'page' : undefined} data-disabled={!item.enabled}>
                  <span className={styles.row}><strong>{item.name}</strong><ProviderBadge status={item.status} /></span>
                  <span>{item.baseUrl}</span>
                  {item.status === 'active' && <span className={styles.count}>
                    {[text && number(text) + ' model viết', image && number(image) + ' model ảnh'].filter(Boolean).join(' · ') || 'Chưa bật model nào'}
                  </span>}
                  {item.status === 'key_error' && <span className={styles.error}>Key bị từ chối. Thay key rồi kiểm tra lại.</span>}
                  {item.status === 'error' && <span className={styles.error}>Kiểm tra lại kết nối với nhà cung cấp.</span>}
                </Link>
              )
            })}
          </nav>
          <ProviderDetail key={provider.code} provider={provider} company={company} />
        </div>
      ) : <EmptyState icon={<Cpu />} title="Chưa có nhà cung cấp API"
        description="Thêm nhà cung cấp để chọn model viết bài và tạo ảnh." />}
      {query.them === '1' && <NewProvider returnTo={selected} />}
    </>
  )
}
