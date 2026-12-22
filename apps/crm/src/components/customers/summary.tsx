import type { ReactNode } from 'react'
import type { Balance, ExtraCredits, ImageBalance, PeriodBalance, Plan } from '@crm/core'
import { planLabel } from '@crm/core'
import { Card, Meter } from '@/components/ui'
import { balance, date, dateTime, daysLeft, ending, number, packageQuota, unit, validity, vnd } from './format'
import styles from './summary.module.css'

export function CustomerAvatar({ name, large = false }: { name: string, large?: boolean }) {
  const words = (name.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [name]).slice(-2)
  const initials = words.map(word => Array.from(word)[0]).join('').toLocaleUpperCase('vi')
  return <span className={styles.avatar} aria-hidden="true" data-large={large}>{initials}</span>
}

/** ended: gói chưa bắt đầu hoặc đã hết hạn, phần còn lại không dùng được lúc này. */
function Period({ title, label, period, note, ended }: {
  title: string, label: string, period: Pick<PeriodBalance, 'limit' | 'used' | 'reserved' | 'remaining'>, note: string, ended?: boolean
}) {
  return <div className={styles.period}>
    <div>
      <strong>{title}</strong><span>{note}</span>
    </div>
    <p><b>{balance(period.remaining, 'down')}</b> / {number(period.limit)} {label} {ended ? 'chưa dùng' : 'còn lại'}</p>
    <Meter used={period.used} held={period.reserved} total={period.limit} label={title} />
    <small>Đã dùng {balance(period.used, 'up')} · đang giữ {balance(period.reserved, 'up')}</small>
  </div>
}

function Extra({ extra, action }: { extra: ExtraCredits, action?: ReactNode }) {
  return <div className={styles.period}>
    <div><strong>Credit mua thêm</strong>{action ?? <span>Không hết hạn</span>}</div>
    <p><b>{balance(extra.remaining, 'down')}</b> Credit còn lại</p>
    <Meter used={extra.used} held={extra.reserved} total={extra.bought} label="Credit mua thêm" />
    <small>{extra.reserved > 0 && `Đang giữ ${balance(extra.reserved, 'up')} · `}Dùng khi hết Credit của gói</small>
  </div>
}

/** Gói còn hiệu lực hay không, và còn bao lâu. */
function expiry(plan: Plan, active: boolean) {
  if (plan.kind !== 'articles' && plan.kind !== 'credits') return ''
  if (active) return `Còn ${number(daysLeft(plan.endsAt))} ngày · ${ending(plan)} ${date(plan.endsAt)}`
  return plan.startsAt > new Date() ? `Bắt đầu ${dateTime(plan.startsAt)}` : `Đã hết hạn ${date(plan.endsAt)}`
}

/** topup: nút thêm Credit của công ty. Khách chỉ thấy thẻ Credit mua thêm khi đã từng mua. */
export function PlanSummary({ balance, images, allowed, modelsByCode, grants, topup, renewal, upcoming }: {
  balance: Balance, images: ImageBalance | null, allowed?: { text: string[], image: string[] }, modelsByCode?: Map<string, string>
  grants?: { images: boolean, imageMonthlyLimit: number | null, research: boolean }, topup?: ReactNode
  /** Công tắc tự gia hạn, chỉ quản trị thấy. */
  renewal?: ReactNode
  /** Gói nối tiếp, để khách biết đã được gia hạn. */
  upcoming?: { name: string, startsAt: Date } | null
}) {
  const { plan, total, day } = balance
  const label = unit(plan.kind)
  const articles = plan.kind === 'articles'
  const subscribed = plan.kind === 'articles' || plan.kind === 'credits' ? plan : null
  const note = expiry(plan, balance.active)
  const ended = !balance.active
  const periods = [
    total && { title: articles ? 'Bài trong gói' : 'Credit của gói', label, period: total, note, ended },
    images && { title: images.monthly ? 'Ảnh tháng này' : 'Ảnh trong gói', label: 'ảnh', period: images, note: images.monthly ? `Cấp lại ${date(images.resetsAt)}` : note, ended },
    day && balance.active ? { title: articles ? 'Bài hôm nay' : 'Hôm nay', label, period: day, note: date(new Date()), ended } : null,
  ].filter(item => item !== null)
  const extra = plan.kind === 'credits' && (topup || balance.extra.bought > 0) && <Extra extra={balance.extra} action={topup} />
  const count = periods.length + (extra ? 1 : 0)
  const names = (codes: string[]) => codes.map(code => modelsByCode?.get(code) ?? code).join(', ')
  const models = plan.kind === 'articles' ? names(plan.models) : plan.kind === 'credits' ? 'Mọi model có giá Credit'
    : plan.kind === 'own' ? 'Theo key riêng' : plan.kind === 'none' ? 'Theo gói đăng ký' : 'Tất cả đang bật'
  if (allowed) return <section className={styles.banner} data-periods={count} aria-label="Gói của bạn">
    <div>
      <span className={styles.eyebrow}>Gói của bạn</span>
      <h2>{subscribed?.name ?? planLabel[plan.kind]}</h2>
      {subscribed ? <p>{packageQuota(subscribed)} · {number(subscribed.days)} ngày{day && ` · tối đa ${number(day.limit)} ${label}/ngày`}</p>
        : <p>{plan.kind === 'own' ? 'Khách tự trả phí viết bài qua key riêng.' : plan.kind === 'none' ? 'Liên hệ công ty để đăng ký gói.' : 'Không trừ lượt viết bài.'}</p>}
      {plan.kind !== 'own' && plan.kind !== 'none' && <p>Hiệu lực · {validity(plan)}</p>}
      {subscribed && !balance.active && <p><strong>{subscribed.startsAt > new Date() ? 'Gói chưa tới ngày bắt đầu' : 'Gói đã hết hạn. Liên hệ công ty để gia hạn.'}</strong></p>}
      {subscribed?.autoRenew && <p>Tự gia hạn · chu kỳ mới từ {dateTime(subscribed.endsAt)}</p>}
      {upcoming && <p>Gói tiếp theo · {upcoming.name}, từ {dateTime(upcoming.startsAt)}</p>}
      {([['Model viết bài', allowed.text], ['Model tạo ảnh', allowed.image]] as const).map(([label, list]) =>
        list.length > 0 && <p key={label} className={styles.models}>{label}<br /><code>{list.join(' · ')}</code></p>)}
      {!allowed.text.length && plan.kind !== 'own' && plan.kind !== 'none' && <p>Chưa có model viết bài phù hợp.</p>}
      {plan.kind === 'credits' && <p className={styles.buy}>Cần thêm Credit? Liên hệ công ty để mua thêm.</p>}
    </div>
    {periods.map(item => <Period key={item.title} {...item} />)}
    {extra}
  </section>
  return <div className={styles.summary} data-periods={count}>
    {!total && <Card title={planLabel[plan.kind]}>
      {plan.kind === 'own' ? 'Khách tự trả phí AI qua key riêng. Không theo dõi hạn mức.' : plan.kind === 'none' ? 'Bấm Đăng ký gói để cấp Credit hoặc số bài cho khách.' : 'Dùng key hệ thống, vẫn ghi chi phí AI.'}
    </Card>}
    {periods.map(item => <Card key={item.title}><Period {...item} /></Card>)}
    {extra && <Card>{extra}</Card>}
    <Card className={styles.details}>
      <dl>
        {subscribed && <div><dt>Gói</dt><dd>{subscribed.name} · {number(subscribed.days)} ngày</dd></div>}
        <div><dt>{articles ? 'Model viết bài' : 'Model được dùng'}</dt><dd>{models}</dd></div>
        {articles && <div><dt>Model tạo ảnh</dt><dd>{names(plan.imageModels) || 'Chưa chọn'}</dd></div>}
        <div><dt>Độ dài tối đa</dt><dd>{plan.kind !== 'own' && plan.maxLength !== null ? `${number(plan.maxLength)} từ` : 'Theo hệ thống'}</dd></div>
        <div><dt>Thời gian</dt><dd>{validity(plan)}</dd></div>
        {renewal && <div><dt>Tự gia hạn</dt><dd>{renewal}</dd></div>}
        {plan.kind === 'credits' && <div><dt>Giá bán 1 Credit</dt><dd>{vnd(plan.creditValueVnd)}</dd></div>}
        {grants && <div><dt>Tạo ảnh bằng API công ty</dt><dd>{!grants.images || (plan.kind === 'articles' && plan.imageLimit === 0) ? 'Không' : plan.kind === 'credits' ? 'Trừ Credit theo model ảnh'
          : plan.kind === 'articles' ? 'Trừ vào số ảnh của gói' : plan.kind === 'none' ? 'Theo gói đăng ký' : grants.imageMonthlyLimit ? `${number(grants.imageMonthlyLimit)} ảnh/tháng` : 'Không giới hạn'}</dd></div>}
        {grants && <div><dt>API tìm kiếm công ty</dt><dd>{grants.research ? 'Được dùng' : 'Không'}</dd></div>}
      </dl>
    </Card>
  </div>
}
