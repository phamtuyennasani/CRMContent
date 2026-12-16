import type { Balance, PeriodBalance } from '@crm/core'
import { planLabel } from '@crm/core'
import { Card, Meter } from '@/components/ui'
import { balance, date, number, unit, validity, vnd } from './format'
import styles from './summary.module.css'

export function CustomerAvatar({ name, large = false }: { name: string, large?: boolean }) {
  const words = (name.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [name]).slice(-2)
  const initials = words.map(word => Array.from(word)[0]).join('').toLocaleUpperCase('vi')
  return <span className={styles.avatar} aria-hidden="true" data-large={large}>{initials}</span>
}

function Period({ label, period, monthly }: {
  label: string, period: PeriodBalance, monthly?: boolean
}) {
  const title = monthly ? 'Tháng này' : 'Hôm nay'
  const reset = date(period.resetsAt)
  return <div className={styles.period}>
    <div>
      <strong>{title}</strong><span>{monthly ? `Cấp lại ${reset}` : date(new Date())}</span>
    </div>
    <p><b>{balance(period.remaining, 'down')}</b> / {number(period.limit)} {label} còn lại</p>
    <Meter used={period.used} held={period.reserved} total={period.limit} label={title} />
    <small>Đã dùng {balance(period.used, 'up')} · đang giữ {balance(period.reserved, 'up')}</small>
  </div>
}

export function PlanSummary({ balance, allowed, modelsByCode, grants }: {
  balance: Balance, allowed?: string[], modelsByCode?: Map<string, string>
  grants?: { images: boolean, imageMonthlyLimit: number | null, research: boolean }
}) {
  const { plan, month, day } = balance
  const label = unit(plan.kind)
  const models = plan.kind === 'articles' ? plan.models.map(code => modelsByCode?.get(code) ?? code).join(', ') : plan.kind === 'credits' ? 'Tất cả có giá'
    : plan.kind === 'own' ? 'Theo key riêng' : 'Tất cả đang bật'
  if (allowed) return <section className={styles.banner} aria-label="Gói của bạn">
    <div>
      <span className={styles.eyebrow}>Gói của bạn</span>
      <h2>{planLabel[plan.kind]}</h2>
      {month && day ? <p>{number(month.limit)} {label}/tháng · {number(day.limit)} {label}/ngày</p>
        : <p>{plan.kind === 'own' ? 'Khách tự trả phí viết bài qua key riêng.' : 'Không trừ lượt viết bài.'}</p>}
      {plan.kind !== 'own' && <p>Hiệu lực · {validity(plan)}</p>}
      {!balance.active && <p><strong>Gói chưa có hiệu lực hoặc đã hết hạn</strong></p>}
      {allowed.length > 0 && <p className={styles.models}>Model được phép<br /><code>{allowed.join(' · ')}</code></p>}
      {!allowed.length && plan.kind !== 'own' && <p>Chưa có model viết bài phù hợp.</p>}
    </div>
    {month && <Period period={month} label={label} monthly />}
    {day && <Period period={day} label={label} />}
  </section>
  return <div className={styles.summary}>
    {month && day ? <>
      <Card><Period period={month} label={label} monthly /></Card>
      <Card><Period period={day} label={label} /></Card>
    </> : <Card title={planLabel[plan.kind]} className={styles.noLimit}>
      {plan.kind === 'own' ? 'Khách tự trả phí AI qua key riêng. Không theo dõi hạn mức.' : 'Dùng key hệ thống, vẫn ghi chi phí AI.'}
    </Card>}
    <Card className={styles.details}>
      <dl>
        <div><dt>Model được phép</dt><dd>{models}</dd></div>
        <div><dt>Độ dài tối đa</dt><dd>{plan.kind !== 'own' && plan.maxLength ? `${number(plan.maxLength)} từ` : 'Theo hệ thống'}</dd></div>
        <div><dt>Hiệu lực</dt><dd>{validity(plan)}</dd></div>
        {plan.kind === 'credits' && <div><dt>1 Credit</dt><dd>{vnd(plan.creditValueVnd)}</dd></div>}
        {grants && <div><dt>Tạo ảnh bằng API công ty</dt><dd>{!grants.images ? 'Không' : plan.kind === 'credits' ? 'Trừ Credit theo giá ảnh'
          : grants.imageMonthlyLimit ? `${number(grants.imageMonthlyLimit)} ảnh/tháng` : 'Không giới hạn'}</dd></div>}
        {grants && <div><dt>API tìm kiếm công ty</dt><dd>{grants.research ? 'Được dùng' : 'Không'}</dd></div>}
      </dl>
    </Card>
  </div>
}
