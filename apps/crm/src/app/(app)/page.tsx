import Link from 'next/link'
import { redirect } from 'next/navigation'
import { canUse, featureLabel, homePath, routes } from '@crm/core/mode'
import { runtime } from '@/server/runtime'
import { featureMetadata, getSession } from '@/server/session'

export const generateMetadata = featureMetadata('overview')

async function setupProgress() {
  const { db } = await runtime()
  const count = async (query: Promise<{ n: string | number | bigint } | undefined>) => Number((await query)?.n ?? 0)
  const [smtp, models, sites, webhooks, jobs, customers] = await Promise.all([
    count(db.selectFrom('settings').select(eb => eb.fn.countAll().as('n')).where('section', '=', 'smtp').executeTakeFirst()),
    count(db.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
      .select(eb => eb.fn.countAll().as('n')).where('m.purpose', '=', 'text').where('m.enabled', '=', 1).where('p.enabled', '=', 1).executeTakeFirst()),
    count(db.selectFrom('sites').select(eb => eb.fn.countAll().as('n')).executeTakeFirst()),
    count(db.selectFrom('sites').select(eb => eb.fn.countAll().as('n'))
      .where('webhook_url', 'is not', null).where('webhook_secret_encrypted', 'is not', null).executeTakeFirst()),
    count(db.selectFrom('jobs').select(eb => eb.fn.countAll().as('n')).executeTakeFirst()),
    count(db.selectFrom('customers').select(eb => eb.fn.countAll().as('n')).executeTakeFirst()),
  ])
  return { smtp, models, sites, webhooks, jobs, customers }
}

export default async function OverviewPage() {
  const { env } = await runtime()
  const session = await getSession()
  if (!session) redirect('/login')
  if (!canUse(env.mode, session.role, 'overview')) redirect(homePath(env.mode, session.role))

  const progress = await setupProgress()
  const steps = [
    { label: 'Cấu hình email gửi mã đăng nhập', done: progress.smtp > 0, href: routes.settings },
    { label: 'Thêm nhà cung cấp API và chọn model viết bài', done: progress.models > 0, href: routes.providers },
    ...(env.mode === 'company' ? [{ label: 'Tạo khách hàng và cấp số bài hoặc Credit', done: progress.customers > 0, href: routes.customers }] : []),
    { label: 'Thêm website', done: progress.sites > 0, href: routes.websites },
    { label: 'Kết nối webhook để tự gửi bài (không bắt buộc)', done: progress.webhooks > 0, href: routes.websites },
    { label: 'Viết bài đầu tiên', done: progress.jobs > 0, href: routes.articles },
  ]
  const remaining = steps.filter(step => !step.done).length

  return (
    <div className="stack">
      <h1>{featureLabel(env.mode, 'overview')}</h1>
      {remaining > 0 && (
        <section className="card stack" aria-labelledby="bat-dau">
          <div>
            <h2 id="bat-dau">Bắt đầu</h2>
            <p className="muted" style={{ margin: 0 }}>Còn {remaining} bước để viết và gửi bài tự động.</p>
          </div>
          <ol className="checklist">
            {steps.map(step => (
              <li key={step.label}>
                <span>{step.label}</span>
                {step.done
                  ? <span className="status-done">✓ Đã xong</span>
                  : <Link className="button button-quiet" href={step.href}>Làm ngay</Link>}
              </li>
            ))}
          </ol>
        </section>
      )}
      <section className="card">
        <h2>Số liệu</h2>
        <p className="muted" style={{ margin: 0 }}>Thống kê bài viết sẽ có khi xây dựng phần viết bài.</p>
      </section>
    </div>
  )
}
