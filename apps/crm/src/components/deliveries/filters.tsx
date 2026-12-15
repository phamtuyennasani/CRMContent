'use client'

import { useEffect, useRef, useState } from 'react'
import type { DeliveryStatus } from '@crm/core'
import { routes } from '@crm/core/mode'
import { Filter, Search17 } from '@/components/icons'
import { Button, ButtonLink, Chip, Field, Select, TextInput } from '@/components/ui'
import { number } from '@/components/providers/format'
import type { DeliveryData } from '@/server/deliveries'
import { events, statuses } from './status'
import styles from '@/app/(app)/giao-bai/deliveries.module.css'

export function DeliveryFilters({ filters, sites, customers, counts }: Pick<DeliveryData, 'filters' | 'sites' | 'customers' | 'counts'>) {
  const active = !!(filters.event || filters.khach || filters.website || filters.tu || filters.den)
  const [expanded, setExpanded] = useState(false)
  const [customer, setCustomer] = useState(filters.khach)
  const [site, setSite] = useState(filters.website)
  const wrap = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)

  // Hộp lọc đóng khi bấm Esc hoặc bấm ra ngoài.
  useEffect(() => {
    if (!expanded) return
    const keydown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setExpanded(false)
      trigger.current?.focus()
    }
    const pointerdown = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setExpanded(false)
    }
    document.addEventListener('keydown', keydown)
    document.addEventListener('pointerdown', pointerdown)
    return () => {
      document.removeEventListener('keydown', keydown)
      document.removeEventListener('pointerdown', pointerdown)
    }
  }, [expanded])
  return (
    <form action={routes.deliveries} method="get" className={styles.filters}>
      <TextInput name="q" type="search" maxLength={500} defaultValue={filters.q} icon={<Search17 />}
        aria-label="Tìm bài, ID bài hoặc mã yêu cầu" placeholder="Tìm bài, ID bài hoặc mã yêu cầu" />
      <button type="submit" name="status" value={filters.status} className="visually-hidden" tabIndex={-1}>Tìm kiếm</button>
      <div className={styles.chips}>
        <Chip name="status" type="submit" value="" selected={!filters.status} aria-current={!filters.status ? 'true' : undefined}>Tất cả</Chip>
        {(Object.keys(statuses) as DeliveryStatus[]).map(status => (
          <Chip key={status} name="status" type="submit" value={status} selected={filters.status === status}
            aria-current={filters.status === status ? 'true' : undefined}>
            {statuses[status]}{status !== 'delivered' && counts[status] > 0 && <strong>{number(counts[status])}</strong>}
          </Chip>
        ))}
      </div>
      <div className={styles.filterWrap} ref={wrap}>
        <Button ref={trigger} variant="secondary" icon={<Filter />} aria-controls="delivery-filters" aria-expanded={expanded}
          aria-label="Sự kiện, khách hàng, website, ngày" data-active={active} onClick={() => setExpanded(!expanded)}>
          <span className={styles.long}>Sự kiện, khách hàng, website, ngày</span><span className={styles.short}>Bộ lọc</span>
        </Button>
        <div hidden={!expanded} id="delivery-filters" role="group" aria-label="Bộ lọc nâng cao" className={styles.advanced}>
          <Field label="Sự kiện"><Select name="event" defaultValue={filters.event}>
            <option value="">Tất cả sự kiện</option>
            {Object.entries(events).map(([key, name]) => <option value={key} key={key}>{name}</option>)}
          </Select></Field>
          <Field label="Khách hàng"><Select name="khach" value={customer} onChange={event => { setCustomer(event.target.value); setSite('') }}>
            <option value="">Tất cả khách hàng</option>
            {customers.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select></Field>
          <Field label="Website"><Select name="website" value={site} onChange={event => setSite(event.target.value)}>
            <option value="">Tất cả website</option>
            {sites.filter(item => !customer || item.customer_id === customer).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </Select></Field>
          <Field label="Từ ngày"><TextInput type="date" name="tu" defaultValue={filters.tu} lang="vi" /></Field>
          <Field label="Đến ngày"><TextInput type="date" name="den" defaultValue={filters.den} lang="vi" /></Field>
          <div className="ui-actions">
            <ButtonLink variant="secondary" href={routes.deliveries}>Xóa bộ lọc</ButtonLink>
            <Button type="submit" name="status" value={filters.status}>Áp dụng</Button>
          </div>
        </div>
      </div>
    </form>
  )
}
