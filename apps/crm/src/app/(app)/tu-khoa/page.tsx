import Link from 'next/link'
import {
  availableModels, getKeywordAnalysis, keywordKinds, keywordLanguages, keywordMarkets, readKeywordSettings,
} from '@crm/core'
import { stamp, value, type Params } from '@/components/articles/format'
import { LiveUpdates } from '@/components/articles/live'
import { Hash } from '@/components/icons'
import { PageTopbar } from '@/components/shell/page-topbar'
import { ButtonLink, Card, EmptyState, PageHeader } from '@/components/ui'
import { runtime } from '@/server/runtime'
import { featureMetadata, requirePage } from '@/server/session'
import { AnalysisForm } from './form'
import { AnalysisStatus, Results } from './results'
import styles from './keywords.module.css'

export const generateMetadata = featureMetadata('keywords')

export default async function Page({ searchParams }: { searchParams: Promise<Params> }) {
  const { env, session } = await requirePage('keywords')
  const { db } = await runtime()
  const [sites, models, providers, prices, settings, recent, worker] = await Promise.all([
    db.selectFrom('sites as s').innerJoin('customers as c', 'c.id', 's.customer_id')
      .select(['s.id', 's.domain', 's.customer_id', 'c.name as customer']).orderBy('c.name').orderBy('s.domain').execute(),
    availableModels(db, 'text'),
    db.selectFrom('ai_providers').select(['code', 'display_name']).execute(),
    db.selectFrom('model_prices as p')
      .innerJoin('ai_models as m', join => join.onRef('m.code', '=', 'p.model_code').onRef('m.provider_code', '=', 'p.provider_code'))
      .select('p.model_code').distinct().where('pricing_mode', '!=', 'image')
      .where('effective_at', '<=', new Date()).execute(),
    readKeywordSettings(db),
    db.selectFrom('keyword_analyses as k').innerJoin('sites as s', 's.id', 'k.site_id')
      .select(['k.id', 'k.seed', 'k.status', 'k.created_at', 's.domain']).orderBy('k.created_at', 'desc').limit(15).execute(),
    db.selectFrom('worker_heartbeats').select('id').where('worker_role', '=', 'writer')
      .where('expires_at', '>', new Date()).where('accepting_work', '=', 1).executeTakeFirst(),
  ])
  const selected = value((await searchParams).id) || recent[0]?.id
  const row = selected && /^[a-f0-9-]{36}$/i.test(selected)
    ? await getKeywordAnalysis(db, { mode: env.mode, role: session.role }, selected) : null
  const active = [row, ...recent].some(r => r?.status === 'queued' || r?.status === 'running')
  const providerNames = new Map(providers.map(p => [p.code, p.display_name]))
  const priced = new Set(prices.map(p => p.model_code))
  const hasCustomer = sites.length > 0 || Boolean(await db.selectFrom('customers').select('id').executeTakeFirst())
  return <>
    <PageTopbar title="Từ khóa" />
    <PageHeader title="Từ khóa" scene="writing" description="Tìm từ khóa và chủ đề đáng viết cho website của khách, rồi viết bài ngay từ kết quả."
      actions={<>
        {row && <ButtonLink className={styles.jump} size={32} href="#phan-tich">Phân tích mới</ButtonLink>}
        <ButtonLink variant="secondary" size={32} href="/cai-dat/tu-khoa">Cài đặt từ khóa</ButtonLink>
      </>} />
    <LiveUpdates active={active} />
    <div className={styles.layout}>
      <div className="stack">
        <Card title="Phân tích mới" id="phan-tich">
          <AnalysisForm sites={sites} hasCustomer={hasCustomer} settings={settings.values} selected={row?.id ?? ''}
            markets={keywordMarkets} languages={keywordLanguages} kinds={keywordKinds}
            models={models.map(m => ({ code: m.code, name: m.name + ' · ' + providerNames.get(m.providerCode), priced: priced.has(m.code) }))} />
        </Card>
        <Card title="Lượt gần đây">
          {recent.length ? recent.map(item => <Link key={item.id} className={styles.history} href={'/tu-khoa?id=' + item.id + '#ket-qua'}
            aria-current={item.id === row?.id ? 'page' : undefined}>
            <span><strong>{item.seed}</strong><small>{item.domain} · {stamp(item.created_at)}</small></span>
            <AnalysisStatus status={item.status} />
          </Link>) : <p className={styles.muted}>Chưa có lượt phân tích.</p>}
        </Card>
      </div>
      {row ? <Results key={row.id} row={row} workerOnline={Boolean(worker)} /> :
        <EmptyState icon={<Hash />} title={selected ? 'Không tìm thấy lượt phân tích' : 'Khám phá từ khóa cho bài viết'}
          description={selected ? 'Chọn một lượt gần đây để xem lại kết quả.' : 'Chọn website và nhập chủ đề để nhận gợi ý. Bạn có thể mở lại kết quả bất cứ lúc nào.'} />}
    </div>
  </>
}
