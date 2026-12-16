import { homePath, routes } from '@crm/core'
import { PageHeader } from '@/components/ui'
import { Filter } from '@/components/customers/filter'
import { param, queryUrl, type Query } from '@/components/customers/format'
import { ListBar } from '@/components/customers/records'
import { SiteEditor } from '@/components/sites/editor'
import { SiteTable } from '@/components/sites/table'
import { featureMetadata } from '@/server/session'
import { siteAccess, siteOptions } from '@/server/sites'
import common from '@/components/customers/records.module.css'

export const generateMetadata = featureMetadata('websites')

export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const [query, { companyAdmin, scope, personal }, customers] = await Promise.all([searchParams, siteAccess(), siteOptions()])
  const q = param(query.q).trim().slice(0, 160)
  const customer = customers.find(item => item.id === query.customer)?.id ?? ''
  return <>
    <ListBar title="Website" home={homePath(scope.mode, personal ? 'customer' : 'admin')} />
    <div className={common.list}>
      <PageHeader title="Website" description="Hoàn tất 3 bước đầu để gửi bài và hẹn giờ đăng. Bước 4 dành cho liên kết nội bộ."
        actions={<SiteEditor customers={customers} customerId={customer} companyAdmin={companyAdmin} />} />
      <Filter search={q} placeholder="Tìm theo tên hoặc tên miền" label="Tất cả khách hàng" name="customer" value={customer} options={customers} />
      <SiteTable showCustomer={companyAdmin} customerId={customer} q={q} cursor={param(query.sau)} path={queryUrl(routes.websites, { q, customer })} />
    </div>
  </>
}
