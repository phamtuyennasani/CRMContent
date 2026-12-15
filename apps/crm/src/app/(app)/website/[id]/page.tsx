import { routes } from '@crm/core'
import { Globe26 } from '@/components/icons'
import { ButtonLink, Card, StatusBadge, Tabs } from '@/components/ui'
import { number, param, queryUrl, type Query } from '@/components/customers/format'
import { Articles, DetailHeader, writePath } from '@/components/customers/records'
import { Connection } from '@/components/sites/connection'
import { WidgetForm } from '@/components/sites/controls'
import { SiteEditor } from '@/components/sites/editor'
import { Guide } from '@/components/sites/guide'
import { featureMetadata } from '@/server/session'
import { siteDetail } from '@/server/sites'
import common from '@/components/customers/records.module.css'
import styles from '../sites.module.css'

export const generateMetadata = featureMetadata('websites')

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>, searchParams: Promise<Query> }) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const tab = param(query.tab)
  const { site, permission, companyAdmin, publicUrl } = await siteDetail(id, tab === 'widget')
  const path = `${routes.websites}/${site.id}`
  const { token, signingKey, webhook } = site.connection
  const widgetReady = token.issued && !!signingKey.fingerprint
  const sections = [
    { label: 'Kết nối', href: path },
    { label: 'Widget', href: `${path}?tab=widget` },
    { label: 'Hướng dẫn tích hợp', href: `${path}?tab=huong-dan` },
    { label: `Bài viết · ${number(site.articles)}`, href: `${path}?tab=bai-viet` },
  ]
  const selected = sections.find(section => section.href === `${path}?tab=${tab}`)?.href ?? path
  return <>
    <DetailHeader path={routes.websites} root="Website" name={site.name} crumb={site.domain}
      icon={<span className={styles.icon}><Globe26 /></span>} actions={<>
        <SiteEditor site={site} companyAdmin={companyAdmin} />
        <ButtonLink href={queryUrl(writePath, { site: site.id })}>Viết bài cho website</ButtonLink>
      </>}>
      <span>{site.domain}{companyAdmin && ` · ${site.customerName}`}</span>
      {webhook === 'ready' ? <StatusBadge status="success">Sẵn sàng nhận bài</StatusBadge> :
        <StatusBadge status="attention">Chưa sẵn sàng nhận bài</StatusBadge>}
    </DetailHeader>
    <div className={common.tabs}><Tabs label="Chi tiết website" items={sections} current={selected} /></div>
    {selected === path && <Connection site={site} companyAdmin={companyAdmin} />}
    {tab === 'widget' && <Card title={`Widget trên ${site.domain}`} className={styles.widget}
      description={widgetReady ? 'Đã cấp token và đăng ký khóa ký. Có thể tích hợp widget trên website.'
        : 'Cấp token và đăng ký khóa ký ở tab Kết nối để dùng widget.'}
      actions={<ButtonLink variant="secondary" href={`${path}?tab=huong-dan`}>Hướng dẫn tích hợp</ButtonLink>}>
      {permission && <WidgetForm id={site.id} permission={permission} />}
    </Card>}
    {tab === 'huong-dan' && <Guide siteId={site.id} domain={site.domain} publicUrl={publicUrl} php={query.kit === 'php'} />}
    {tab === 'bai-viet' && <Articles customerId={site.customerId} siteId={site.id} path={path} cursor={param(query.sau)} />}
  </>
}
