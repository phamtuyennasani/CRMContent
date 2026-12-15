import Link from 'next/link'
import { Check12Light, Check16, ChevronLeft, ChevronRight18, Clock12, Clock16, Edit, Edit12 } from '@/components/icons'
import { ButtonLink, Card, EmptyState, Pagination, StatusBadge, Tabs } from '@/components/ui'
import { PageTopbar } from '@/components/shell/page-topbar'
import { dateLabel, fullDay, href, number, sendState, shiftDay, time, weekdays, writeState, type Params } from '@/components/articles/format'
import { LiveUpdates } from '@/components/articles/live'
import { ScopeFilters } from '@/components/articles/scope'
import { featureMetadata } from '@/server/session'
import { activeJob, articleContext } from '@/server/articles'
import { blank, readCalendar, type Metrics } from '@/server/calendar'
import styles from './calendar.module.css'

export const generateMetadata = featureMetadata('calendar')

const labels = ['Lên lịch', 'Đã viết', 'Đã giao']
const metrics: (keyof Metrics)[] = ['scheduled', 'written', 'delivered']
const icons = [<Clock16 key="clock" />, <Edit key="edit" />, <Check16 key="check" />]
const smallIcons = [<Clock12 key="clock" />, <Edit12 key="edit" />, <Check12Light key="check" />]

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Params> }) {
  const ctx = await articleContext('calendar')
  const params = await searchParams
  const { today, day, monthStart, nextMonthStart, daily, hour, cells, counts, total, items, scope, n, page } = await readCalendar(ctx, params)
  const path = '/lich'
  const now = new Date()
  const link = (updates: Params) => href(path, params, { hour: '', page: '', ...updates })
  const monthView = link({ view: '' })
  const dayView = link({ view: 'day', day })
  const month = Number(day.slice(5, 7))
  const days = daily ? Array.from({ length: 24 }, (_, i) => day + ' ' + String(i).padStart(2, '0')) : cells
  const previous = daily ? shiftDay(day, -1) : shiftDay(monthStart, -1).slice(0, 8) + '01'
  const next = daily ? shiftDay(day, 1) : nextMonthStart
  const unit = daily ? 'ngày' : 'tháng'

  return (
    <>
      <PageTopbar title="Lịch" />
      <LiveUpdates active={items.some(activeJob)} />
      <div className={styles.toolbar}>
        <div className={styles.group}>
          <h1>{daily ? dateLabel(day) : `Tháng ${month}/${day.slice(0, 4)}`}</h1>
          <ButtonLink variant="secondary" href={link({ day: previous })} icon={<ChevronLeft />} aria-label={`Xem ${unit} trước`} />
          <ButtonLink variant="secondary" href={link({ day: next })} icon={<ChevronRight18 />} aria-label={`Xem ${unit} sau`} />
          <ButtonLink variant="secondary" href={link({ day: today })}>Hôm nay</ButtonLink>
        </div>
        <div className="ui-actions">
          <Tabs label="Chế độ xem lịch" current={daily ? dayView : monthView} items={[
            { label: 'Tháng', href: monthView }, { label: 'Ngày', href: dayView },
          ]} />
          <ScopeFilters scope={scope} path={path} params={params} />
        </div>
      </div>
      <div className={styles.stats}>
        {metrics.map((key, i) => <div key={key} className={styles.stat}>
          <span className={styles[key]}>{icons[i]}</span>
          <div>{i === 0 && (daily ? 'Trong ngày · ' : `Tháng ${month} · `)}{labels[i]}<strong>{number(total[key])}</strong></div>
        </div>)}
        <p>Lên lịch tính theo giờ hẹn. Đã viết theo giờ hoàn tất. Đã giao theo giờ giao thành công đầu tiên.</p>
      </div>
      <div className={styles.layout}>
        <nav className={daily ? styles.hours : styles.grid} aria-label={daily ? 'Chọn giờ' : 'Chọn ngày'}>
          {!daily && weekdays.map(label => <strong key={label}>{label}</strong>)}
          {days.map(key => {
            const period = key.slice(11)
            const current = daily ? hour === period : day === key
            const outside = key.slice(0, 7) !== day.slice(0, 7)
            const values = counts[key] ?? blank()
            const title = daily ? period + ':00' : dateLabel(key)
            return <Link key={key} scroll={false} prefetch={false}
              href={link(daily ? { hour: current ? '' : period } : { day: key })}
              aria-current={current ? 'date' : undefined} data-outside={outside}
              aria-label={[title + (key === today ? ' (Hôm nay)' : ''), ...metrics.map((metric, i) => labels[i] + ' ' + number(values[metric]))].join(', ')}>
              <b>{daily ? title : Number(key.slice(8))}{key === today && <span>Hôm nay</span>}</b>
              {!outside && metrics.map((metric, i) => values[metric] > 0 &&
                <span className={styles[metric]} key={metric}>{smallIcons[i]}{number(values[metric])}</span>)}
            </Link>
          })}
        </nav>
        <Card className={styles.detail}>
          <p>{hour ? `Bài lúc ${hour}:00` : 'Bài trong ngày'}</p>
          <h2>{fullDay(day)}</h2>
          {items.map(item => {
            const [status, label] = item.delivery ? sendState(item) : writeState(item, now)
            return <Link key={item.id} className={styles.item} href={'/bai-viet/' + item.id}>
              <div>{time(item.eventTime)}<StatusBadge status={status}>{label}</StatusBadge></div>
              {item.keyword}<small>{item.domain}{item.id_post != null && ' · ID bài ' + String(item.id_post)}</small>
            </Link>
          })}
          {!items.length && <EmptyState title={hour ? 'Chưa có bài trong giờ này' : 'Chưa có bài trong ngày'} icon={null} />}
          {!daily && n > 0 && <Link className={styles.all} href={dayView}>Xem {number(n)} bài của ngày này</Link>}
          {hour && <Link className={styles.all} href={dayView}>Xem cả ngày</Link>}
          {daily && n > 25 && <Pagination summary={`${number(n)} bài`}
            previous={page > 1 ? href(path, params, { page: String(page - 1) }) : null}
            next={page * 25 < n ? href(path, params, { page: String(page + 1) }) : null} />}
        </Card>
      </div>
    </>
  )
}
