import { keywordFees, keywordUsage, readKeywordSettings } from '@crm/core'
import { Card, StatTile } from '@/components/ui'
import { number } from '@/components/settings/format'
import { runtime } from '@/server/runtime'
import { requirePage } from '@/server/session'
import { KeywordSettingsForm, UsageScope } from './form'
import grid from '../settings.module.css'

export default async function KeywordSettingsPage({ searchParams }: { searchParams: Promise<{ customer?: string }> }) {
  await requirePage('keywords')
  const { db } = await runtime()
  const customers = await db.selectFrom('customers').select(['id', 'name']).orderBy('name').execute()
  const { customer } = await searchParams
  const customerId = customers.find(c => c.id === customer)?.id
  const now = new Date()
  const [view, usage, fees] = await Promise.all([
    readKeywordSettings(db), keywordUsage(db, now, customerId), keywordFees(db, { month: now, customerId }),
  ])
  const month = now.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', month: 'numeric' })
  const count = (value: number, limit: number) => number(value) + (customerId ? ' / ' + number(limit) : '') + ' lượt'
  return <KeywordSettingsForm view={view} key={view.revision}>
    <Card title="Mức sử dụng" description="Số lượt đã dùng và đang giữ theo giờ Việt Nam. Phí AI tính theo lượt gọi trong tháng."
      actions={<UsageScope customers={customers} selected={customerId ?? ''} />}>
      <div className={grid.three + ' ' + grid.tiles}>
        <StatTile label="Hôm nay" value={count(usage.today, view.values.dailyLimit)} />
        <StatTile label={'Tháng ' + month} value={count(usage.month, view.values.monthlyLimit)} />
        <StatTile label="Phí AI tháng này" value={fees.total > 0 && fees.total < 1 ? 'Dưới 1 ₫' : number(fees.total) + ' ₫'}
          description={fees.pending ? number(fees.pending) + ' lượt chưa xác định phí' : undefined} />
      </div>
    </Card>
  </KeywordSettingsForm>
}
