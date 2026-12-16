import { routes } from '@crm/core'
import { Globe26 } from '@/components/icons'
import { ButtonLink, Card, StatusBadge, Tabs } from '@/components/ui'
import { number, param, queryUrl, type Query } from '@/components/customers/format'
import { Articles, DetailHeader, writePath } from '@/components/customers/records'
import { Connection } from '@/components/sites/connection'
import { CopyButton } from '@/components/sites/controls'
import { SiteEditor } from '@/components/sites/editor'
import { Guide, widgetSnippet } from '@/components/sites/guide'
import { featureMetadata } from '@/server/session'
import { siteDetail } from '@/server/sites'
import common from '@/components/customers/records.module.css'
import styles from '../sites.module.css'

export const generateMetadata = featureMetadata('websites')

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>, searchParams: Promise<Query> }) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const tab = param(query.tab)
  const { site, companyAdmin, publicUrl } = await siteDetail(id)
  const path = `${routes.websites}/${site.id}`
  const { token, webhook } = site.connection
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
      description={token.issued ? 'Gắn đoạn mã dưới đây vào trang thêm/sửa bài, thay TOKEN_WEBSITE bằng token đã cấp.'
        : 'Cấp token ở tab Kết nối để dùng widget.'}
      actions={<CopyButton value={widgetSnippet(publicUrl)} />}>
      <p>Widget chỉ chạy trên {site.domain}. Bỏ apiContentLocal, apiImageLocal nếu website không có key AI riêng: biên tập viên sẽ viết bằng {companyAdmin ? 'Credit hoặc key lưu trong CRM' : 'key trong CRM'}.</p>
      <pre className={styles.snippet}>{widgetSnippet(publicUrl)}</pre>
    </Card>}
    {tab === 'huong-dan' && <Guide siteId={site.id} domain={site.domain} publicUrl={publicUrl} php={query.kit === 'php'} />}
    {tab === 'bai-viet' && <Articles customerId={site.customerId} siteId={site.id} path={path} cursor={param(query.sau)} />}
  </>
}
