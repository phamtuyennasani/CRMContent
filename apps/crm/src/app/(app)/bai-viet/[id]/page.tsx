import Link from 'next/link'
import { articleRevisions, editableArticle, sanitizeArticleContent } from '@crm/core'
import { Check13, ChevronDown14, Exclamation, ScoreTrack, SendBold, Alert16 } from '@/components/icons'
import { Badge, Button, ButtonLink, Card, EmptyState, Notice, StatusBadge, Topbar } from '@/components/ui'
import { ArticleAction, CopyText, MainAction, PrintArticle } from '@/components/articles/actions'
import { LiveUpdates } from '@/components/articles/live'
import { language, number, sendState, shortId, source, stamp, time, value, writeState, type Params } from '@/components/articles/format'
import { WritingView } from '@/components/articles/writing-view'
import { activeJob, articleContext, readArticle, type ArticleDetail } from '@/server/articles'
import { readWritingLive } from '@/server/writing'
import { ArticleEditor } from './editor'
import { DeliveryLog, Editorial, Technical } from './panels'
import styles from './detail.module.css'

export const metadata = { title: 'Chi tiết bài viết' }

function SeoPanel({ data }: { data: ArticleDetail }) {
  const { job, seo } = data
  const article = job.article
  if (!article || !seo) return null
  const fields = [
    ['Tiêu đề SEO', article.SeoTitle], ['Mô tả SEO', article.Description], ['Slug', article.Slug],
    ['Từ khóa chính', article.FocusKeyword || job.keyword], ['Từ khóa liên quan', article.Keywords.join(', ')],
    ['Số từ', number(seo.metrics.words) + ' từ'],
  ] as const
  return <>
    <Card className={styles.info} title="Thông tin SEO">
      {fields.map(([label, text], i) => <div key={label}>
        <div className={styles.label}>{label}{i < 2 && <span>{number(text.length)} ký tự</span>}</div>
        <div className={styles.copy}>
          {i === 2 ? <code>{text}</code> : i === 4 ? <div className={styles.tags}>
            {article.Keywords.map((word, index) => <span key={index}>{word}</span>)}
          </div> : <span>{text || '—'}</span>}
          {text && <CopyText text={text} label={label} />}
        </div>
      </div>)}
    </Card>
    <Card className={styles.info} title="Kiểm tra nội dung">
      <div><strong>AEO</strong> · {seo.aeo.direct ? 'Mở bài có câu trả lời' : 'Xem lại mở bài'}</div>
      <div><strong>GEO</strong> · {seo.geo.sources} nguồn · {seo.geo.warningCount} cảnh báo</div>
      <Link href={'/bai-viet/' + job.id + '?tab=edit#aeo'}>Đối chiếu câu trả lời và nguồn</Link>
    </Card>
    <div className={styles.reminder}><Alert16 />Bài được tạo với hỗ trợ AI. Hãy đối chiếu dữ kiện, tiêu đề và liên kết trước khi xuất bản.</div>
  </>
}

function Timeline({ data, now }: { data: ArticleDetail, now: Date }) {
  const { job, row, calls, deliveries } = data
  // Soạn mô tả ảnh (image_plan) thuộc giai đoạn tạo ảnh.
  const images = calls.filter(c => c.stage === 'image' || c.stage === 'image_plan')
  const text = calls.filter(c => !images.includes(c))
  const entries: [string, string, string][] = [['Tạo yêu cầu', stamp(job.createdAt) + ' · ' + source(row), 'success']]
  function phase(title: string, parts: typeof calls) {
    const first = parts[0]
    const last = parts.at(-1)
    if (first && last) entries.push([title, time(first.requested_at) + (last.finished_at ? ' – ' + time(last.finished_at) : ''),
      !last.finished_at ? 'running' : last.status === 'succeeded' ? 'success' : 'error'])
  }
  phase(row.is_translation ? 'Dịch bài' : [data.research?.status && data.research.status !== 'disabled' && 'Nghiên cứu',
    text.some(c => c.stage === 'outline') && 'Dàn ý', text.some(c => c.stage === 'draft') && 'Viết', data.seo && 'SEO'].filter(Boolean).join(' → '), text)
  phase(`Tạo ảnh (${job.images.filter(i => i.status === 'ready').length}/${job.images.length})`, images)
  const [tone, label] = writeState(row, now)
  entries.push([label, stamp(job.completedAt ?? row.started_at ?? job.scheduledAt ?? job.createdAt), tone])
  for (const d of deliveries) {
    const [state, name] = sendState({ ...row, delivery: d.status })
    entries.push([d.event === 'article.failed' ? 'Thông báo lỗi viết' : d.event === 'article.updated' ? 'Bản cập nhật · ' + name.toLowerCase() : name,
      [time(d.updatedAt), number(d.attemptCount) + ' lần', d.httpStatus && 'HTTP ' + d.httpStatus].filter(Boolean).join(' · '), state])
  }
  if (job.publicationCanceled) entries.push(['Đã hủy đăng', stamp(row.publication_canceled_at), 'neutral'])
  return <Card title="Dòng thời gian" className={styles.timeline}>
    {entries.map(([name, description, state], i) => <div key={i} data-state={state}>
      <span>{state === 'error' || state === 'attention' ? <Exclamation /> : state === 'success' ? <Check13 /> : <span className="pulse-dot" />}</span>
      <div><strong>{name}</strong>{description}</div>
    </div>)}
  </Card>
}

export default async function ArticlePage({ params, searchParams }: { params: Promise<{ id: string }>, searchParams: Promise<Params> }) {
  const ctx = await articleContext()
  const data = await readArticle(ctx, (await params).id)
  const { job, row, versions, seo, html, deliveries } = data
  const path = '/bai-viet/' + job.id
  const article = job.article
  const now = new Date()
  const [writeTone, writeLabel] = writeState(row, now)
  const [sendTone, sendLabel] = sendState(row)
  const ready = deliveries.find(d => d.event === 'article.ready')
  const failed = ready?.status === 'failed' ? ready : null
  const updateFailed = deliveries.find(d => d.event === 'article.updated' && d.status === 'failed')
  // Gồm cả lượt gửi bản cập nhật: row.delivery chỉ là lượt gửi bài lần đầu.
  const sending = deliveries.some(d => d.status === 'pending' || d.status === 'sending')
  const attempts = deliveries.reduce((sum, d) => sum + Math.max(d.attemptCount, d.attempts.length), 0)
  const tabs = [{ id: '', label: 'Bài viết' }, { id: 'edit', label: 'Biên tập' }, { id: 'delivery', label: 'Giao bài' }]
  if (ctx.actor.role === 'admin') tabs.push({ id: 'tech', label: 'Kỹ thuật' })
  const query = await searchParams
  const tab = tabs.find(t => t.id === value(query.tab))?.id ?? ''
  const action = { ids: [job.id], keyword: job.keyword, size: 32 as const, detail: true }
  // Sửa tay: chỉ bài đã viết xong, và không sửa khi bài đang được gửi đi (bản đang gửi phải khớp bản lưu).
  const editBlocked = row.delivery === 'sending' ? 'Bài đang được gửi về website. Đợi gửi xong rồi sửa.' : ''
  const editing = value(query.edit) === '1' && job.status === 'ready' && !!article && !editBlocked
  const [editable, revisions] = editing ? await Promise.all([editableArticle(ctx.db, ctx.actor, job.id), articleRevisions(ctx.db, ctx.actor, job.id)]) : [null, []]
  const canWrite = !ctx.companyAdmin || job.keyMode === 'service'
  const blocked = row.unsettled ? 'Chờ đối soát Credit' : job.status === 'writing' ? 'Bài đang viết'
    : row.delivery === 'sending' || row.delivery === 'pending' ? 'Bài đang chờ giao hoặc đang giao' : ''
  const locales = [...new Set(versions.map(v => v.locale))]
  const localized = versions.filter(v => v.locale === job.locale)
  const live = activeJob(row) || sending || job.images.some(image => image.status === 'queued' || image.status === 'generating')
  const languages = <div className={styles.languages}>
      Ngôn ngữ
      {locales.map(code => {
        const v = versions.find(item => item.locale === code)!
        const error = code === job.locale ? job.status === 'failed' : v.status === 'failed'
        return <Link key={code} href={code === job.locale ? path : '/bai-viet/' + v.id}
          data-error={error} aria-current={code === job.locale ? 'page' : undefined}>
          {language(code)}{error && ' · Lỗi viết'}
        </Link>
      })}
      <details>
        <summary>Lần viết {shortId(job.id)}{localized[0]?.id === job.id && ' · mới nhất'}<ChevronDown14 /></summary>
        <div>{localized.map(v => <Link key={v.id} href={'/bai-viet/' + v.id} aria-current={job.id === v.id ? 'page' : undefined}>
          {shortId(v.id)} · {stamp(v.created_at)}
        </Link>)}</div>
      </details>
    </div>

  // Bài chưa xong (hoặc đã dừng giữa chừng): trang theo dõi tiến trình, tự hỏi lại mỗi vài giây.
  if (['scheduled', 'queued', 'writing'].includes(job.status) || (job.status === 'canceled' && !article)) {
    const progress = await readWritingLive(ctx, job.id)
    return <>
      <div className={styles.bar}>
        <Topbar items={[{ label: 'Bài viết', href: '/bai-viet' }, { label: job.keyword }]} actions={
          live && <span className="live-label"><span className="pulse-dot" />Cập nhật trực tiếp</span>
        } />
      </div>
      <WritingView initial={progress} source={`${source(row)} · ${stamp(job.scheduledAt ?? job.createdAt)}`}
        languages={languages} canDelete={!blocked && job.status === 'canceled'} canRewrite={!ctx.companyAdmin || job.keyMode === 'service'} />
    </>
  }

  // Đang sửa: không tự tải lại trang (LiveUpdates) để phần đang gõ không bị vẽ lại.
  if (editable) return <>
    <div className={styles.bar}>
      <Topbar items={[{ label: 'Bài viết', href: '/bai-viet' }, { label: job.keyword, href: path }, { label: 'Sửa bài' }]} />
    </div>
    <div className={styles.head}>
      <div>
        <div className={styles.badges}>
          <StatusBadge status={writeTone}>{writeLabel}</StatusBadge><StatusBadge status={sendTone}>{sendLabel}</StatusBadge>
          <span className={styles.context}>{row.domain} · {language(job.locale)}{editable.editedAt && ' · Sửa gần nhất ' + stamp(editable.editedAt)}</span>
        </div>
        <h1>Sửa bài</h1>
      </div>
    </div>
    {job.publishedId !== null ? <Notice>Bài đã có trên website (#{job.publishedId}). Lưu xong, bấm Gửi bản cập nhật ở trang bài để website nhận bản mới.</Notice>
      : row.delivery === 'pending' && <Notice>Bài đang chờ gửi. Website sẽ nhận bản đã lưu tại thời điểm gửi.</Notice>}
    {/* Nội dung được đưa thẳng vào khung sửa của trình duyệt, nên lọc lại như khi hiển thị, kể cả với bài cũ lưu trước khi có bộ lọc. */}
    <ArticleEditor key={editable.version} jobId={job.id} path={path} initial={{ ...editable, content: sanitizeArticleContent(editable.content) }} revisions={revisions} locale={job.locale} />
  </>

  return <>
    <div className={styles.bar}>
      <Topbar items={[{ label: 'Bài viết', href: '/bai-viet' }, { label: job.keyword }]} actions={
        live && <span className="live-label"><span className="pulse-dot" />Trực tiếp</span>
      } />
    </div>
    <LiveUpdates active={live} />
    <div className={styles.head}>
      <div>
        <div className={styles.badges}>
          <StatusBadge status={writeTone}>{writeLabel}</StatusBadge><StatusBadge status={sendTone}>{sendLabel}</StatusBadge>
          <span className={styles.context}>{row.domain} · {source(row)} · {stamp(job.scheduledAt ?? job.createdAt)}</span>
          {job.missingImages > 0 && <Link href={path + '?tab=edit'}><Badge status="attention">Thiếu {job.missingImages} ảnh</Badge></Link>}
        </div>
        <h1>{article?.Title || job.keyword}</h1>
        {languages}
      </div>
      <div className={styles.primary}>
        {seo && <Link className={styles.score} href={path + '?tab=edit'}>
          <span><ScoreTrack /><ScoreTrack style={{ strokeDasharray: `${Math.max(0, Math.min(100, seo.score)) * 1.445} 145` }} />{seo.score}</span>
          <div><strong>Điểm SEO</strong>{seo.passed}/{seo.applicable} tiêu chí đạt</div>
        </Link>}
        <MainAction row={row} large admin={ctx.companyAdmin} />
      </div>
    </div>
    {seo?.reviewRequired && !row.delivery && !job.publicationCanceled && !job.deliveryHistoryRemoved && <Notice>
      {row.autoHeld ? 'CRM đã tạm dừng tự gửi. ' : ''}Cần đối chiếu các khẳng định quan trọng trước khi gửi bài. <Link href={path + '?tab=edit#geo'}>Xem cảnh báo GEO</Link>
    </Notice>}
    {failed && <div className={styles.failure} role="alert">
      <span><SendBold /></span><div>
        <strong>{failed.httpStatus ? 'Website trả về HTTP ' + failed.httpStatus : 'Không giao được bài'} sau {number(failed.attemptCount)} lần gửi, lần cuối lúc {time(failed.updatedAt)}</strong>
        {failed.errorMessage || `Máy chủ của ${row.domain} đang báo lỗi khi nhận bài.`} Kiểm tra website và cấu hình webhook, rồi bấm Gửi lại. Bài vẫn được giữ nguyên trong CRM.
      </div><ButtonLink href={path + '?tab=delivery'} size={32} variant="secondary">Xem lỗi</ButtonLink>
    </div>}
    {updateFailed && <div className={styles.failure} role="alert">
      <span><SendBold /></span><div>
        <strong>Website chưa nhận bản cập nhật{updateFailed.httpStatus ? ' · HTTP ' + updateFailed.httpStatus : ''}</strong>
        {updateFailed.errorMessage || `Máy chủ của ${row.domain} đang báo lỗi khi nhận bài.`} Bài #{updateFailed.targetIdPost} trên website vẫn là bản cũ.
      </div><ButtonLink href={path + '?tab=delivery&d=' + updateFailed.id} size={32} variant="secondary">Xem lỗi</ButtonLink>
    </div>}
    {job.status === 'failed' && <Notice tone="error">{job.errorMessage || 'Không viết được bài. Hãy kiểm tra cấu hình model và viết lại.'}</Notice>}
    {job.unsentEdits && <div className={styles.unsent} role="status">
      <div><strong>Website đang hiện bản cũ</strong>Bài đã sửa lúc {stamp(job.editedAt)}, sau lần gửi gần nhất. Bài #{job.publishedId} trên website chưa có các thay đổi này.</div>
      {job.canSendUpdate ? <ArticleAction {...action} operation="update" variant="primary" />
        : <span>{sending ? 'Đang gửi về website…' : 'Website chưa có webhook'}</span>}
    </div>}
    {row.delivery === 'pending' && ready?.nextAttemptAt && <Notice>Dự kiến gửi về {row.domain} lúc {stamp(ready.nextAttemptAt)}.</Notice>}
    <nav className={styles.tabs} aria-label="Chi tiết bài" data-button-group>
      {tabs.map(t => <Link key={t.id} scroll={false} aria-current={t.id === tab ? 'page' : undefined}
        href={path + (t.id ? '?tab=' + t.id : '')}>{t.label}
        {t.id === 'delivery' && attempts > 0 && <Badge status={failed ? 'error' : 'neutral'}>{number(attempts)} lần</Badge>}
      </Link>)}
    </nav>
    {!tab && <div className={styles.layout}>
      {article ? <Card className={styles.article} data-pdf="article">
        {article.Image && <img src={article.Image.Url} alt={article.Image.Alt} />}
        {article.Desc && <p className={styles.lead}>{article.Desc}</p>}
        <article lang={job.locale} dangerouslySetInnerHTML={{ __html: html }} />
      </Card> : <EmptyState title={writeLabel} description={job.status === 'scheduled' ? 'Giờ hẹn ' + stamp(job.scheduledAt)
        : live ? 'Tiến độ được cập nhật tự động.' : 'Chưa có nội dung bài viết.'} />}
      <aside className="stack"><SeoPanel data={data} /><Timeline data={data} now={now} /></aside>
    </div>}
    {tab === 'edit' && <Editorial data={data} admin={ctx.companyAdmin} />}
    {tab === 'delivery' && <DeliveryLog data={data} selected={value(query.d)} admin={ctx.companyAdmin} />}
    {tab === 'tech' && <Technical data={data} pricing={ctx.companyAdmin && (job.keyMode === 'service' || data.calls.some(c => c.key_mode === 'service'))} errorsOnly={value(query.calls) === 'error'}
      companyAdmin={ctx.companyAdmin} />}
    <div className={styles.secondary}>
      {article && <>
        {job.status === 'ready' && (editBlocked ? <Button size={32} variant="secondary" disabled title={editBlocked}>Sửa bài</Button>
          : <ButtonLink href={path + '?edit=1'} size={32} variant="secondary">Sửa bài</ButtonLink>)}
        <ArticleAction {...action} operation="copy" />{!tab && <PrintArticle title={article.Title} slug={article.Slug} />}
        {canWrite && job.status === 'ready' && <ArticleAction {...action} operation="refresh" images={job.generateImages} own={job.keyMode === 'own'} />}
        {canWrite && <ArticleAction {...action} operation="rewrite" images={job.generateImages} own={job.keyMode === 'own'} />}
        {job.canSendUpdate && !job.unsentEdits && <ArticleAction {...action} operation="update" />}
      </>}
      {!['scheduled', 'queued'].includes(job.status) && <ArticleAction {...action} operation="delete" disabled={!!blocked}>Xóa bài</ArticleAction>}
      {blocked && <span>Chưa thể xóa · {blocked}</span>}
    </div>
  </>
}
