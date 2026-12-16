'use client'

import { Select } from '@/components/ui'
import type { Scope } from '@/server/articles'
import { href, type Params, value } from './format'
import { useAppRouter } from '@/components/shell/navigation'

export function ScopeFilters({ scope, path, params }: { scope: Scope, path: string, params: Params }) {
  const router = useAppRouter()
  const customer = scope.companyAdmin ? value(params.customer) : ''
  return (
    <>
      {scope.companyAdmin && <div style={{ width: 200, maxWidth: '100%' }}>
        <Select aria-label="Khách hàng" value={customer}
          onChange={e => router.push(href(path, params, { customer: e.target.value, site: '', page: '' }))}>
          <option value="">Tất cả khách hàng</option>
          {scope.customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </div>}
      <div style={{ width: 220, maxWidth: "100%" }}>
        <Select aria-label="Website" value={value(params.site)}
          onChange={e => router.push(href(path, params, { site: e.target.value, page: '' }))}>
          <option value="">Tất cả website</option>
          {scope.sites.filter(s => !customer || customer === s.customer_id).map(s =>
            <option key={s.id} value={s.id}>{s.domain}</option>)}
        </Select>
      </div>
    </>
  )
}
