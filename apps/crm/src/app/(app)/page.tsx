import Form from 'next/form'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { canUse, featureLabel, homePath, openAlerts, vietnamDay } from '@crm/core'
import { ArrowUpRight, Bell, Check16, Clock14, Plus, Warning17 } from '@/components/icons'
import { Button, ButtonLink, Card, DateRangePicker, EmptyState, Field, Notice, PageHeader, StatTile, StatusBadge, Table, Tabs, Topbar } from '@/components/ui'
import { ArticleAction } from '@/components/articles/actions'
import { DashboardChart } from '@/components/articles/dashboard-chart'
import { DashboardSearch } from '@/components/articles/dashboard-controls'
import { date, dateLabel, elapsed, fullDay, href, number, stages, time, value, writeState, type Params } from '@/components/articles/format'
import { LiveUpdates } from '@/components/articles/live'
import { ScopeFilters } from '@/components/articles/scope'
import styles from '@/components/articles/dashboard.module.css'
import { articleContext } from '@/server/articles'
import { readDashboard, type DashboardData } from '@/server/dashboard'
import { runtime } from '@/server/runtime'
import { featureMetadata, getSession } from '@/server/session'

export const generateMetadata = featureMetadata('overview')

const issues = [
  ['failed', 'Lỗi viết', 'error', 'Bài viết lỗi chưa được thử lại'],
  ['delivery', 'Lỗi giao', 'error', 'Website chưa nhận được bài'],
  ['recovery', 'Chờ phục hồi', 'attention', 'Worker dừng giữa chừng'],
  ['credit', 'Chờ đối soát', 'attention', 'Cần chốt số Credit đã dùng'],
  ['cost', 'Chưa có chi phí', 'neutral', 'Chưa xác định được phí AI'],
] as const

function Running({ data, now, link }: { data: DashboardData, now: Date, link: string }) {
  const { running, active, waiting } = data
  const counts = [['Chờ viết', active.queued], ['Đang viết', active.writing], ['Chờ giao', active.pending], ['Đang giao', active.sending]] as const
  return <Card className={styles.running} title="Tiến độ xuất bản" actions={<Link href={link}>Xem tất cả</Link>}>
    <div className={styles.active}>
      {counts.map(([label, n], i) => <div key={label} data-active={n > 0} data-wait={i === 0 || i === 2}>
        <span>{label}</span>
        <strong>{number(n)}</strong>
      </div>)}
    </div>
    {waiting && <div className={styles.waiting}>
      <Clock14 /><div>Chờ lâu nhất · {number(Math.floor((now.getTime() - waiting.available_at.getTime()) / 60000))} phút
        <Link href={'/bai-viet/' + waiting.id}>{waiting.keyword}</Link>
      </div>
    </div>}
    {running.length ? <Table className="stack-table" aria-label="Bài đang viết" role="table">
      <thead role="rowgroup"><tr role="row">
        <th role="columnheader">Bài đang viết</th>
        <th role="columnheader">Bước hiện tại</th>
        <th role="columnheader" className="num">Đã chạy</th>
      </tr></thead>
      <tbody role="rowgroup">{running.map(row => {
        const step = stages[row.writing_stage ?? '']?.[0] ?? 1
        return <tr key={row.id} role="row">
          <td role="cell"><Link href={'/bai-viet/' + row.id}>{row.keyword}</Link>
            <small>{row.domain}{data.scope.companyAdmin && ' · ' + row.customer}</small>
          </td>
          <td role="cell"><div className={styles.stage}><span className="pulse-dot" />{writeState(row, now)[1]}
            {row.writing_stage === 'images' && ` (${row.images}/${Number(row.image_cover) + row.inline_images})`}</div>
            <div className={styles.progress} role="progressbar" aria-label="Bước viết bài" aria-valuenow={step} aria-valuemin={0} aria-valuemax={5}>
              {[1, 2, 3, 4, 5].map(n => <span key={n} data-done={n <= step} aria-current={step === n ? 'step' : undefined} />)}
            </div>
          </td>
          <td role="cell" className="num"><span className="cell-label" aria-hidden>Đã chạy</span>{elapsed(row.started_at, now)}</td>
        </tr>
      })}</tbody>
    </Table> : !waiting && <p className={styles.idle}>Hiện không có bài đang viết</p>}
  </Card>
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { env } = await runtime()
  const session = await getSession()
  if (!session) redirect('/login')
  if (!canUse(env.mode, session.role, 'overview')) redirect(homePath(env.mode, session.role))
  const ctx = await articleContext('overview')
  const params = await searchParams
  const now = new Date()
  const [data, alerts] = await Promise.all([readDashboard(ctx, params, now), openAlerts(ctx.db)])
  const { scope, active, range, checklist } = data
  const company = ctx.companyAdmin
  const count = Object.values(data.issues).reduce((a, b) => a + b, 0)
  const live = active.writing + active.sending
  const period = value(params.period)
  const filters = { site: params.site, customer: params.customer }
  const list = (status: string) => href('/bai-viet', { ...filters, status })
  const tabs = [['today', 'Hôm nay'], ['', '14 ngày qua'], ['month', 'Tháng này'], ['custom', 'Tùy chọn']].map(([key, label]) =>
    ({ label, href: href('/', { ...filters, period: key, chart: params.chart }) }))
  const cumulative = value(params.chart) === 'sum'
  const money = number(data.cost) + ' ₫'
  const start = dateLabel(range.from)
  const end = dateLabel(range.until)
  const caption = range.days === 1 ? end : (start.slice(6) === end.slice(6) ? start.slice(0, 5) : start) + ' – ' + end
  const bucket = Math.ceil(range.days / 60)
  const interval = bucket === 1 ? 'Theo ngày' : `Mỗi ${number(bucket)} ngày`
  const labels = [interval, 'Lũy kế'].map((label, i) => ({ label, href: href('/', params, { chart: i ? 'sum' : '' }) }))

  return <div className={styles.dashboard}>
    <Topbar items={[{ label: 'Bàn biên tập', href: '/' }, { label: featureLabel(env.mode, 'overview') }]} actions={<>
      {company && live > 0 && <span className="live-label"><span className="pulse-dot" />Trực tiếp</span>}
      <DashboardSearch company={company} />
      <ButtonLink href="#can-xu-ly" aria-label={`${number(count)} việc cần xử lý`} variant="secondary" icon={<Bell />} />
      <ButtonLink href="/bai-viet/moi" icon={<Plus />}>Viết bài</ButtonLink>
    </>} />
    <LiveUpdates active={live + active.queued + active.pending > 0} />
    <PageHeader title="Tổng quan xuất bản" scene="lake"
      description={<>{fullDay(vietnamDay(now))} · <a href="#can-xu-ly" className={count ? styles.red : ''}>{number(count)} việc cần xử lý</a>{live > 0 && ` · ${number(live)} bài đang chạy`}</>} />
    <div className={styles.filters}>
      <Tabs label="Khoảng ngày" items={tabs} current={tabs.find((_, i) => ['today', '', 'month', 'custom'][i] === period)?.href ?? tabs[1]!.href} />
      <ScopeFilters scope={scope} path="/" params={params} />
      {period === 'custom' && <Form action="/" scroll={false}>
        <input type="hidden" name="period" value="custom" />
        {cumulative && <input type="hidden" name="chart" value="sum" />}
        {Object.entries(filters).map(([k, v]) => <input type="hidden" key={k} name={k} value={value(v)} />)}
        <Field label="Khoảng ngày"><DateRangePicker names={['from', 'to']} defaultValue={{ from: range.from, to: range.until }} required /></Field>
        <Button icon={<Check16 />} type="submit">Áp dụng</Button>
      </Form>}
    </div>
    <div className={styles.sections}>
      {alerts.map(alert => <Notice tone="error" key={alert.name}><strong>{alert.title}</strong> từ {time(alert.openedAt)} ngày {date(alert.openedAt)}. {alert.detail}</Notice>)}
      {!!checklist.length && <Card title="Bắt đầu">
        <ol className="checklist">{checklist.map(step => <li key={step.href + step.label}>{step.label}
          {step.done ? <span className="status-done">Đã xong</span> : <ButtonLink variant="secondary" size={32} href={step.href}>Làm ngay</ButtonLink>}
        </li>)}</ol>
      </Card>}
      {count ? <Card id="can-xu-ly" className={styles.issues} title={<><span><Warning17 /></span>Cần xử lý</>}
        actions="Mọi thời điểm">
        <div>{issues.slice(0, company ? 5 : 3).map(([key, label, tone, text]) =>
          <Link href={list(key)} key={key} data-tone={data.issues[key] ? tone : 'neutral'} title={text}>
            <span>{label} <ArrowUpRight /></span>
            <strong>{number(data.issues[key])}</strong>
            <small>{text}</small>
          </Link>)}</div>
      </Card> : <div id="can-xu-ly" className={styles.clean}>{!alerts.length && <><Check16 />Không có việc cần xử lý</>}</div>}
      <div className={styles.pair}>
        <Running data={data} now={now} link={list('running')} />
        <Card title="Chỉ số trong kỳ" actions={caption}>
          <div className={styles.metrics}>
            <StatTile label="Bài đã viết" value={data.writtenCount} /><StatTile label="Bài đã giao" value={data.delivered} />
            {company && <>
              <StatTile highlighted label="Chi phí AI của hệ thống" value={money}
                description={data.unknown ? `Chưa tính ${number(data.unknown)} lần gọi chờ chi phí`
                  : 'Gồm phí viết và tạo ảnh, kể cả bài đã xóa'} />
              <StatTile label="Khách hàng" value={data.customerCount} />
            </>}
            <StatTile label="Website" value={data.sites.length} />
          </div>
        </Card>
      </div>
      <div className={styles.charts}>
        <Card title="Sản lượng bài viết" description={`${number(data.writtenCount)} bài · ${caption}`}
          actions={<Tabs label="Cách tính sản lượng" current={labels[Number(cumulative)]!.href} items={labels} />}>
          <DashboardChart data={data} cumulative={cumulative} />
        </Card>
        {company ? <Card title="Chi phí AI" description={`${interval} · Key hệ thống`} actions={<h3>{money}</h3>}>
          <DashboardChart data={data} cost />
        </Card> : <Card title="Số bài theo website" actions={caption}>
          {data.sites.map(s => <div className={styles.line} key={s.id}>{s.domain}<strong>{number(Number(data.perSite.find(p => p.domain === s.domain)?.n ?? 0))} bài</strong></div>)}
          {!data.sites.length && <EmptyState title="Chưa có website" />}
        </Card>}
      </div>
      <div className={styles.lists}>
        <Card title="Lịch sắp tới" actions={<Link href={href('/lich', filters)}>Mở lịch</Link>}>
          {!data.upcoming.length && <EmptyState title="Chưa có bài được lên lịch" icon={null} />}
          {data.upcoming.map(row => <Link key={row.id} className={styles.line} href={'/bai-viet/' + row.id}>
            <time><strong>{time(row.scheduled_at!)}</strong>{date(row.scheduled_at!).slice(0, 5)}</time>
            <div>{row.keyword}<small>{row.domain}</small></div>
          </Link>)}
        </Card>
        <Card title="Lỗi gần đây" actions={<Link href={list('errors')}>Xem tất cả lỗi</Link>}>
          {!data.recent.length && <EmptyState title="Chưa có lỗi" icon={null} />}
          {data.recent.map(r => <div className={styles.line} key={r.id}>
            <StatusBadge status="error">{r.status === 'failed' ? 'Lỗi viết' : 'Lỗi giao'}</StatusBadge>
            <Link href={'/bai-viet/' + r.id}>{r.keyword}<small>{[r.status === 'failed' ? r.error_message : r.deliveryError, time(r.at)].filter(Boolean).join(' · ')}</small></Link>
            {r.status !== 'failed' && !r.webhook ? <ButtonLink size={32} variant="secondary" href={`/website/${r.site_id}#webhook`}>Cấu hình webhook</ButtonLink>
              : r.key_mode === 'own' && r.status === 'failed' ? <ButtonLink size={32} variant="secondary" href={'/bai-viet/' + r.id}>Xem bài</ButtonLink>
              : <ArticleAction operation={r.status === 'failed' ? 'rewrite' : 'retry'} ids={[r.id]} size={32} keyword={r.keyword} images={!!r.generate_images} />}
          </div>)}
        </Card>
      </div>
    </div>
  </div>
}
