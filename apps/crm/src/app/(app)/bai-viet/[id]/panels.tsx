import Link from 'next/link'
import type { ReactNode } from 'react'
import { SEO_LIMITS } from '@crm/core'
import { Check11, External12, ImagePlaceholder34, Lock14, Spark18 } from '@/components/icons'
import { Badge, Button, Card, EmptyState, StatusBadge, type Status } from '@/components/ui'
import { ArticleAction, CopyText, MainAction } from '@/components/articles/actions'
import { delivery, number, shortId, source, stamp, time } from '@/components/articles/format'
import type { ArticleDetail } from '@/server/articles'
import { AttemptList, CodeBlock, EditorialNav, JsonData, SeoChecklist, type Criterion } from './panels-client'
import { ImageActions, ImageAlt, RestampButton } from './image-actions'
import styles from './tabs.module.css'

type Props = { data: ArticleDetail }
type EditorialProps = Props & { admin: boolean }
const safe = (url: string) => /^https?:\/\//i.test(url) ? url : undefined
const vn = (at: Date) => new Date(at.getTime() + 25_200_000).toISOString()
/** 15/12 14:30 */
const brief = (at: Date | null) => at ? `${vn(at).slice(8, 10)}/${vn(at).slice(5, 7)} ${vn(at).slice(11, 16)}` : '—'
/** 14:10:02 */
const clock = (at: Date | null) => at ? vn(at).slice(11, 19) : '—'
const seconds = (from: Date, to: Date | null) => to ? number(Math.round((to.getTime() - from.getTime()) / 100) / 10) + ' giây' : '—'
const domainOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }
const pathOf = (url: string) => { try { const u = new URL(url); return u.pathname + u.search } catch { return url } }

function Section({ id, title, description, actions, children, className = '' }:
  { id: string, title: ReactNode, description?: ReactNode, actions?: ReactNode, children: ReactNode, className?: string }) {
  return <section id={id} className={`${styles.card} ${className}`}>
    <header><div><h2>{title}</h2>{description && <p>{description}</p>}</div>{actions}</header>
    {children}
  </section>
}

function Tile({ label, value, hint, tone }: { label: string, value: ReactNode, hint?: ReactNode, tone?: 'accent' }) {
  return <div className={styles.tile}><span>{label}</span><strong data-tone={tone}>{value}</strong>{hint && <small>{hint}</small>}</div>
}

/* ---------- Biên tập ---------- */

const imageStates: Record<string, [Status, string]> = {
  ready: ['success', 'Đã tạo'], failed: ['error', 'Lỗi'], generating: ['running', 'Đang tạo'],
  queued: ['running', 'Chờ tạo'], pending: ['running', 'Chờ tạo'], removed: ['neutral', 'Đã bỏ'],
}
const placeholders = ['#e6eef0', '#efebe4', '#e9ecf4']

function Images({ data, admin }: EditorialProps) {
  const { job, extra } = data
  const images = job.images
  const cover = images.filter(i => i.slot === 0).length
  const inline = images.length - cover
  const busy = images.filter(i => ['generating', 'queued', 'pending'].includes(i.status)).length
  const parts = [cover && '1 ảnh đại diện', inline && `${number(inline)} ảnh trong bài`].filter(Boolean).join(' và ')
  const locked = job.status !== 'ready' ? 'Chỉ sửa được ảnh của bài đã viết xong.'
    : job.deliveries.some(d => d.status === 'pending' || d.status === 'sending') ? 'Bài đang chờ giao hoặc đang giao. Đợi giao xong rồi sửa ảnh.' : null
  const noKey = extra.ownImages && admin ? 'Ảnh tạo bằng API key riêng của khách. Chỉ khách hàng được tạo lại bằng key của mình.' : null
  return <Section id="anh" title="Hình ảnh" description={[parts || 'Chưa có ảnh', extra.imageModel].filter(Boolean).join(' · ')}
    actions={(busy > 0 || extra.canRestamp) && <div className={styles.imageTools}>
      {busy > 0 && <Badge status="running" icon={<span className="pulse-dot" />}>{number(busy)} ảnh đang tạo</Badge>}
      {extra.canRestamp && <RestampButton jobId={job.id} locked={locked} />}
    </div>}>
    {images.length ? <div className={styles.images}>{images.map((image, index) => {
      const [tone, label] = imageStates[image.status] ?? ['neutral', image.status]
      const name = image.slot ? `Ảnh ${image.slot}` : 'Ảnh đại diện'
      const working = tone === 'running'
      const regenerating = image.status === 'queued' || image.status === 'generating'
      const used = extra.imageCounts[image.id] ?? 0
      const left = Math.max(0, extra.maxImageRegenerations - used)
      return <article key={image.id} data-state={image.status}>
        <div className={styles.preview} style={{ background: placeholders[index % placeholders.length] }}>
          {image.url ? <img src={image.url} alt={image.alt} /> : <ImagePlaceholder34 />}
          <span className={styles.position}>{image.slot === 0 ? 'Đầu bài' : image.sectionIndex ? `Sau H2 thứ ${image.sectionIndex}` : name}</span>
          {working && <span className={styles.working}><span className="btn-spinner" aria-hidden="true" />
            <strong>{regenerating ? image.status === 'queued' ? 'Chờ tạo lại' : 'Đang tạo lại' : 'Đang tạo ảnh'}</strong>
            {image.url ? 'Ảnh cũ vẫn dùng tới khi xong' : 'Ảnh sẽ hiện khi tạo xong'}</span>}
          {image.status === 'removed' && <span className={styles.removed}>Không nằm trong bài</span>}
        </div>
        <div className={styles.imageHead}><h3>{name}</h3>
          <Badge status={tone} icon={tone === 'success' ? <Check11 /> : undefined}>{regenerating ? image.status === 'queued' ? 'Chờ tạo lại' : 'Đang tạo lại' : label}</Badge></div>
        <ImageAlt key={image.alt} jobId={job.id} imageId={image.id} alt={image.alt} locked={locked} />
        {image.errorMessage && image.status !== 'removed' && <p className={styles.imageError}>{image.errorMessage}</p>}
        <div className={styles.prompt} title={image.prompt}><span>Mô tả ảnh · tiếng Anh</span><p>{image.prompt}</p></div>
        <ImageActions key={image.prompt + image.status} jobId={job.id} imageId={image.id} name={name} status={image.status} prompt={image.prompt}
          url={image.url} fileName={image.fileName} locked={locked}
          noRegenerate={noKey ?? (left ? null : `Ảnh này đã tạo lại đủ ${extra.maxImageRegenerations} lần.`)}
          quote={extra.imageQuote} held={extra.imageHolds[image.id] ?? null} left={left} planOnly={extra.planCreditsOnly} />
      </article>
    })}</div> : <p className={styles.muted}>Bài không tạo ảnh.</p>}
  </Section>
}

const repairNotes: Record<string, [string, string]> = {
  applied: ['Đã tự sửa SEO', 'Hệ thống đã sửa các tiêu chí sửa được trước khi lưu bài.'],
  kept_draft: ['Đã giữ bản nháp', 'Bản sửa chưa cải thiện kết quả hoặc làm thay đổi thông tin cần giữ.'],
}

function Seo({ data }: Props) {
  const { job, seo } = data
  if (!seo) return <Section id="seo" title="Kiểm tra SEO"><p className={styles.muted}>Chưa có kết quả SEO.</p></Section>
  const repair = repairNotes[job.article?.seoRepairStatus ?? '']
  const pct = (n: number) => number(n) + '%'
  const criteria: Criterion[] = seo.findings.map(f => ({
    key: f.key, label: f.label, message: f.message, passed: f.passed,
    level: f.advisory ? 'ref' : !f.applicable ? 'na' : f.passed ? 'ok' : 'fix',
    link: f.key === 'linksHasInternal' && !f.passed ? '#lien-ket' : f.key === 'keywordInImageAlt' && !f.passed ? '#anh' : undefined,
  }))
  const score = Math.max(0, Math.min(100, seo.score))
  return <Section id="seo" title="Kiểm tra SEO" description="Điểm chỉ tính tiêu chí SEO áp dụng. Xem riêng câu trả lời và căn cứ ở các mục AEO, GEO.">
    <div className={styles.seoTop}>
      <div className={styles.ring}>
        <div className={styles.dial}><svg width="104" height="104" viewBox="0 0 104 104" aria-hidden="true">
          <circle cx="52" cy="52" r="43" strokeWidth="10" stroke="var(--accent-soft)" fill="none" />
          <circle cx="52" cy="52" r="43" strokeWidth="10" stroke="var(--accent)" fill="none" strokeLinecap="round"
            strokeDasharray={`${score * 2.7018} 270.18`} transform="rotate(-90 52 52)" />
        </svg>
        <strong>{seo.score}</strong></div>
        <b>{seo.score}/100</b><span>{seo.passed}/{seo.applicable} tiêu chí đạt</span>
      </div>
      <div className={styles.metrics}>
        <Tile label="Số từ" value={number(seo.metrics.words)} hint={`Mục tiêu ${number(job.targetWords)} từ`} />
        <Tile label="Tiêu đề SEO" value={`${seo.metrics.titleCharacters} ký tự`} hint={`Nên từ ${SEO_LIMITS.title.min} đến ${SEO_LIMITS.title.max} ký tự`} />
        <Tile label="Mô tả SEO" value={`${seo.metrics.metaDescriptionCharacters} ký tự`}
          hint={`Nên từ ${SEO_LIMITS.metaDescription.min} đến ${SEO_LIMITS.metaDescription.max} ký tự`} />
        <Tile label="Mật độ từ khóa" value={pct(seo.metrics.keywordDensity)} hint="Tham khảo, không ép lặp từ khóa" />
      </div>
    </div>
    {repair && <div className={styles.repair}><Spark18 /><div><strong>{repair[0]}</strong>{repair[1]}</div></div>}
    <SeoChecklist criteria={criteria} />
  </Section>
}

const warningLabels = {
  promise: 'Cam kết quá mức',
  sensitive: 'Chưa đối chiếu được khẳng định nhạy cảm',
  number: 'Cần kiểm tra con số hoặc thời điểm',
  scope: 'Cần so lại số liệu và phạm vi của nguồn',
}

function EditorialReview({ data }: Props) {
  if (!data.seo) return null
  const { aeo, geo, reviewRequired } = data.seo
  const answered = aeo.answers.filter(a => a.excerpt).length
  const matched = geo.evidence.filter(e => e.inSource && e.excerpt).length
  return <>
    <Section id="aeo" title="AEO · Câu trả lời" description="Đối chiếu theo từ ngữ trong câu hỏi và đoạn văn. Đọc lại để đánh giá ý nghĩa và mức độ đầy đủ.">
      <div className={styles.review}>
        <div>
          <Badge status={aeo.direct ? 'success' : 'attention'}>{aeo.direct ? 'Có câu trả lời ở mở bài' : 'Xem lại mở bài'}</Badge>
          {aeo.opening ? <p>{aeo.opening}</p> : <p>Chưa thấy đoạn mở đầu trước đề mục.</p>}
        </div>
        {aeo.answers.length ? <h3>Đã tìm thấy đoạn liên quan cho {answered}/{aeo.answers.length} câu hỏi</h3>
          : <p>Không có câu hỏi dàn ý để đối chiếu.</p>}
        {aeo.answers.map(a => <div key={a.index}>
          <strong>{data.outline?.questions[a.index]}</strong>
          {a.excerpt ? <p>{a.excerpt}</p> : <Badge status="attention">Chưa tìm thấy câu trả lời rõ ràng</Badge>}
        </div>)}
      </div>
    </Section>
    <Section id="geo" title="GEO · Căn cứ của bài viết" description="Đối chiếu tự động với trích đoạn. Hãy mở tài liệu gốc để kiểm tra con số, phạm vi và thời điểm áp dụng.">
      <div className={styles.brief}>
        <Tile label="Nguồn nghiên cứu" value={geo.sources} />
        <Tile label="Dữ kiện khớp cả nguồn và bài" value={geo.evidence.length ? matched + '/' + geo.evidence.length : 'Chưa có ghi chú'} />
        <Tile label="Cảnh báo" value={geo.warningCount} />
      </div>
      <div className={styles.review}>
        {reviewRequired && <Badge status="attention">Cần duyệt thông tin nhạy cảm hoặc thiếu căn cứ</Badge>}
        {!geo.sources && <p>{geo.research === 'unavailable' ? 'Không lấy được kết quả tìm kiếm.' : 'Không có trích đoạn web để đối chiếu.'} <a href="#nguon">Xem tình trạng nguồn</a></p>}
        {geo.warnings.map((w, i) => <div key={i}><strong>{warningLabels[w.kind]}</strong><p>{w.excerpt}</p></div>)}
        {geo.warningCount > geo.warnings.length && <p>Đang hiện {geo.warnings.length} cảnh báo đầu tiên.</p>}
        {geo.evidence.map(e => {
          const note = data.outline?.sections[e.section]?.evidence?.[e.index]
          const source = data.research?.sources[e.sourceIndex - 1]
          if (!note) return null
          return <div key={e.section + '-' + e.index}>
            <strong>{note.fact}</strong>
            <Badge status={e.excerpt ? 'success' : 'attention'}>{!e.inSource ? 'Cần so lại với nguồn' : e.excerpt ? 'Có đoạn liên quan' : 'Không thấy trong bài'}</Badge>
            {e.excerpt && e.excerpt !== note.fact && <p>{e.excerpt}</p>}
            {source && <details>
              <summary>Nguồn {e.sourceIndex} · {domainOf(source.url)}</summary>
              <p>{source.snippet}</p>
              <a href={safe(source.url)} target="_blank" rel="noreferrer">Mở tài liệu gốc <External12 /></a>
            </details>}
          </div>
        })}
      </div>
    </Section>
  </>
}

function OutlineCard({ data }: Props) {
  const { outline } = data
  if (!outline) return <Section id="dan-y" title="Dàn ý"><p className={styles.muted}>Bài không có dàn ý (bản dịch hoặc bài viết trước khi lưu dàn ý).</p></Section>
  const words = outline.sections.reduce((sum, s) => sum + s.estimatedWords, 0)
  return <Section id="dan-y" title="Dàn ý" description={`${number(outline.sections.length)} phần · ${number(words)} từ dự kiến`}>
    <div className={styles.brief}>
      <Tile label="Ý định tìm kiếm" value={outline.searchIntent} />
      <Tile label="Đối tượng đọc" value={outline.audience} />
      <Tile label="Góc tiếp cận" value={outline.angle} />
    </div>
    {!!outline.questions?.length && <>
      <h3 className={styles.eyebrow}>Câu hỏi cần giải đáp · {outline.questions.length}</h3>
      <div className={styles.chips}>{outline.questions.map(q => <span key={q}>{q}</span>)}</div>
    </>}
    <div className={styles.sections}>{outline.sections.map((section, i) => <article key={i}>
      <header><span className={styles.level}>H2</span><h3>{section.heading}</h3><small>{number(section.estimatedWords)} từ</small></header>
      <dl>
        <div><dt>Mục đích</dt><dd>{section.purpose}</dd></div>
        {!!section.evidence?.length && <div><dt>Căn cứ</dt><dd>{section.evidence.map((e, index) =>
          <p key={index}><a href="#geo">Nguồn {e.sourceIndex}</a> · {e.fact}</p>)}</dd></div>}
        {!!section.subheadings?.length && <div><dt>Đề mục phụ</dt><dd className={styles.subs}>
          {section.subheadings.map(sub => <span key={sub}><span className={styles.level}>H3</span>{sub}</span>)}
        </dd></div>}
      </dl>
    </article>)}</div>
  </Section>
}

const providerNames: Record<string, string> = { tavily: 'Tavily', brave: 'Brave Search', duckduckgo: 'DuckDuckGo' }

function Research({ data }: Props) {
  const { research } = data
  const sources = research?.sources ?? []
  const description = research?.checkedAt ? [`Tìm lúc ${time(new Date(research.checkedAt))}`, research.provider && providerNames[research.provider],
    sources.length ? `dùng ${number(sources.length)} nguồn` : null].filter(Boolean).join(' · ') : undefined
  const empty = research?.status === 'disabled' ? 'Không dùng tìm kiếm web cho bài này.'
    : research?.status === 'empty' ? 'Tìm kiếm không có kết quả dùng được.'
    : research?.status === 'unavailable' ? ({ blocked: 'Trang tìm kiếm (DuckDuckGo) chặn truy cập tự động', auth: 'API key của công cụ tìm kiếm sai hoặc chưa nhập',
      quota: 'Công cụ tìm kiếm đã hết lượt tìm' } as Record<string, string>)[research.reason ?? ''] ?? 'Không kết nối được trang tìm kiếm'
    : 'Chưa có nguồn nghiên cứu.'
  const item = (s: typeof sources[number], i: number) => <li key={i}>
    <span className={styles.index}>{i + 1}</span>
    <div>
      <a href={safe(s.url)} target="_blank" rel="noreferrer">{s.title}<External12 /></a>
      <small>{domainOf(s.url)}</small>
      {s.snippet && <q>{s.snippet}</q>}
    </div>
  </li>
  return <Section id="nguon" title="Nguồn nghiên cứu" description={description}>
    {research?.query && <>
      <h3 className={styles.eyebrow}>Câu truy vấn</h3>
      <div className={styles.chips}><span className={styles.query}><svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
        <circle cx="5.75" cy="5.75" r="3.75" stroke="currentColor" strokeWidth="1.1" /><path d="M8.5 8.5L11 11" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" /></svg>{research.query}</span></div>
    </>}
    {sources.length ? <ol className={styles.sources}>
      {sources.slice(0, 5).map(item)}
      {sources.length > 5 && <li className={styles.more}><details><summary className="btn btn-32 btn-s">Xem thêm {sources.length - 5} nguồn</summary>
        <ol className={styles.sources}>{sources.slice(5).map((s, i) => item(s, i + 5))}</ol></details></li>}
    </ol> : <p className={styles.muted}>{research?.status === 'unavailable' ? empty + ' nên bài được viết không có nguồn nghiên cứu. Kiểm tra ở Cài đặt › Vận hành.' : empty}</p>}
  </Section>
}

/** Chữ hiển thị của các liên kết trong bài, theo địa chỉ. */
function anchors(html: string) {
  const found = new Map<string, string>()
  for (const match of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = match[2]!.replace(/<[^>]+>/g, '').trim()
    if (text && !found.has(match[1]!)) found.set(match[1]!, text)
  }
  return found
}

function Links({ data }: Props) {
  const { links, row, job } = data
  if (!links) return <Section id="lien-ket" title="Liên kết nội bộ"><p className={styles.muted}>Chưa có báo cáo liên kết nội bộ cho bài này.</p></Section>
  const used = new Set(links.used)
  const texts = anchors(job.article?.Content ?? '')
  const rows = links.items?.length ? links.items.map(item => ({ ...item, used: used.has(item.url) }))
    : links.used.map(url => ({ title: '', url, used: true }))
  for (const url of links.used) if (!rows.some(r => r.url === url)) rows.push({ title: '', url, used: true })
  rows.sort((a, b) => Number(b.used) - Number(a.used))
  return <Section id="lien-ket" title="Liên kết nội bộ" description={`Ứng viên lấy từ URL trong hướng dẫn thêm và danh mục liên kết của ${row.domain}`}>
    <div className={styles.brief}>
      <Tile label="Ứng viên" value={number(links.candidates)} />
      <Tile label="Đã dùng" value={number(links.used.length)} tone="accent" />
      <Tile label="Không dùng" value={number(Math.max(0, links.candidates - links.used.length))} />
    </div>
    {rows.length ? <div className={styles.table}>
      <div className={styles.thead}><span>Chữ liên kết</span><span>URL</span><span>Trạng thái</span></div>
      {rows.map(r => <div key={r.url} className={styles.linkRow}>
        <span>{texts.get(r.url) ?? r.title ?? '—'}</span>
        <span><code title={r.url}>{pathOf(r.url)}</code></span>
        <span>{r.used ? <><Badge status="success">Đã dùng</Badge>trong bài</> : <><Badge>Không dùng</Badge>AI không chọn</>}</span>
      </div>)}
    </div> : <p className={styles.muted}>{links.catalog === 'unsynced' ? 'Khi viết bài, website chưa đồng bộ danh mục. Đồng bộ danh mục hoặc cung cấp URL trong hướng dẫn thêm.' : 'Chưa tìm thấy trang phù hợp. Kiểm tra danh mục và chủ đề trang đích trước khi chèn liên kết.'}</p>}
  </Section>
}

export function Editorial({ data, admin }: EditorialProps) {
  const { job, seo, outline, research, links, original } = data
  const nav = [
    job.generateImages && { id: 'anh', label: 'Hình ảnh', count: number(job.images.length) },
    { id: 'seo', label: 'Kiểm tra SEO', count: seo ? String(seo.score) : '—' },
    seo && { id: 'aeo', label: 'AEO · Câu trả lời', count: seo.aeo.answers.length ? seo.aeo.answers.filter(a => a.excerpt).length + '/' + seo.aeo.answers.length : '—' },
    seo && { id: 'geo', label: 'GEO · Căn cứ', count: seo.geo.warningCount ? String(seo.geo.warningCount) + ' lưu ý' : '—' },
    { id: 'dan-y', label: 'Dàn ý', count: outline ? `${outline.sections.length} phần` : '—' },
    { id: 'nguon', label: 'Nguồn nghiên cứu', count: number(research?.sources?.length ?? 0) },
    { id: 'lien-ket', label: 'Liên kết nội bộ', count: links ? `${links.used.length}/${links.candidates}` : '—' },
    original && { id: 'ban-goc', label: 'Bản gốc để dịch', count: '' },
  ].filter(Boolean) as { id: string, label: string, count: string }[]
  return <div className={styles.editorial}>
    <aside>
      <EditorialNav items={nav} />
      {!original && <p className={styles.hint}>Mục <strong>Bản gốc để dịch</strong> chỉ có ở bản dịch và hiện song song với bản dịch.</p>}
    </aside>
    <div className={styles.column}>
      {job.generateImages && <Images data={data} admin={admin} />}
      <Seo data={data} />
      <EditorialReview data={data} />
      <OutlineCard data={data} />
      <Research data={data} />
      <Links data={data} />
      {original && <Section id="ban-goc" title="Bản gốc để dịch" description="Bản gốc bên trái, bản dịch bên phải">
        <div className={styles.translation}>
          <article dangerouslySetInnerHTML={{ __html: original }} /><article dangerouslySetInnerHTML={{ __html: data.html }} />
        </div>
      </Section>}
    </div>
  </div>
}

/* ---------- Giao bài ---------- */

const reasons: Record<number, string> = {
  200: 'OK', 201: 'Created', 202: 'Accepted', 204: 'No Content', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found',
  405: 'Method Not Allowed', 408: 'Request Timeout', 409: 'Conflict', 410: 'Gone', 413: 'Payload Too Large', 415: 'Unsupported Media Type',
  422: 'Unprocessable Entity', 429: 'Too Many Requests', 500: 'Internal Server Error', 502: 'Bad Gateway', 503: 'Service Unavailable', 504: 'Gateway Timeout',
}
const statusLine = (code: number | null) => code ? `${code} ${reasons[code] ?? ''}`.trim() : 'Không có phản hồi'

function explain(code: number | null) {
  if (!code) return 'CRM không kết nối được tới website hoặc website không trả lời trong thời gian chờ. Kiểm tra website còn hoạt động, rồi bấm Gửi lại.'
  if (code === 401 || code === 403) return 'Website từ chối chữ ký của yêu cầu. Kiểm tra khóa bí mật webhook trên website trùng với CRM, rồi bấm Gửi lại.'
  if (code === 404 || code === 405 || code === 410) return 'Website không có địa chỉ nhận bài này. Kiểm tra URL webhook và plugin nhận bài trên website.'
  if (code === 429) return 'Website đang giới hạn số lượt nhận. CRM sẽ thử lại sau; nếu đã hết lượt, chờ một lúc rồi bấm Gửi lại.'
  if (code < 300) return 'Website trả về thành công nhưng phản hồi không đúng định dạng CRM cần (thiếu xác nhận hoặc ID bài), nên CRM chưa coi là đã giao. Kiểm tra plugin nhận bài trên website, rồi bấm Gửi lại.'
  if (code >= 500) return 'Website nhận yêu cầu nhưng máy chủ báo lỗi, nên CRM chưa có ID bài. Kiểm tra máy chủ và plugin nhận bài của website, rồi bấm Gửi lại. Mã sự kiện giữ nguyên nên website không tạo bài trùng.'
  return 'Website từ chối dữ liệu bài. Xem nội dung lỗi bên dưới và kiểm tra plugin nhận bài trên website.'
}

export function DeliveryLog({ data, selected, admin }: Props & { selected?: string, admin: boolean }) {
  const { job, row, deliveries, extra } = data
  if (!deliveries.length) {
    if (job.deliveryHistoryRemoved) return <EmptyState title="Đã xóa lịch sử giao" description="CRM không gửi lại bài khi lịch sử giao đã bị xóa. Hãy kiểm tra trên website." />
    const waiting = ['scheduled', 'queued', 'writing'].includes(job.status)
    return <EmptyState title="Chưa có lượt giao" description={job.publicationCanceled ? 'Đã hủy lịch đăng.'
      : row.autoHeld ? 'CRM đã dừng tự gửi. Đối chiếu cảnh báo GEO trong mục Biên tập, sau đó bấm Gửi bài khi đã duyệt.'
      : waiting ? (job.autoDeliver ? 'Bài sẽ tự gửi về website khi viết xong.' : 'Bài viết xong sẽ chờ bạn bấm Gửi bài.') : 'Bài chưa được gửi về website.'} />
  }
  const current = deliveries.find(d => d.id === selected) ?? deliveries[0]!
  const name = (d: { event: string, targetIdPost: string | number | null }) => d.event === 'article.updated' ? 'Bản cập nhật'
    : d.event !== 'article.ready' ? 'Báo lỗi viết' : d.targetIdPost !== null ? 'Bài làm mới' : 'Bài đã viết'
  // Tên sự kiện website nhận được: lượt có mã bài đích luôn là article.updated.
  const wire = (d: { event: string, targetIdPost: string | number | null }) => d.targetIdPost !== null ? 'article.updated' : d.event
  const attempts = [...current.attempts].sort((a, b) => a.attemptedAt.getTime() - b.attemptedAt.getTime())
  const last = attempts.at(-1)
  const failedLast = last && (last.httpStatus == null || last.httpStatus >= 300 || !!last.errorMessage)
  const [tone, label] = delivery[current.status]
  const acknowledged = extra.acknowledged[current.id]
  const target = extra.webhookUrl ? pathOf(extra.webhookUrl) : '/'
  return <div className={styles.delivery}>
    <aside>
      <h3 className={styles.eyebrow}>Lượt giao · {deliveries.length}</h3>
      {deliveries.map(d => {
        const list = [...d.attempts].sort((a, b) => a.attemptedAt.getTime() - b.attemptedAt.getTime())
        const [t, l] = delivery[d.status]
        return <Link key={d.id} scroll={false} replace href={`/bai-viet/${job.id}?tab=delivery&d=${d.id}`} aria-current={d.id === current.id ? 'true' : undefined}>
          <strong>{name(d)}<Badge status={t}>{l}</Badge></strong>
          <span>{wire(d)} · lần viết {shortId(job.id)}</span>
          <span>{[`${number(d.attemptCount)}/${number(extra.readyMaxAttempts)} lần`, d.httpStatus && 'HTTP ' + d.httpStatus,
            list[0] && (list.length > 1 ? `${brief(list[0].attemptedAt)}–${time(list.at(-1)!.attemptedAt)}` : brief(list[0].attemptedAt))].filter(Boolean).join(' · ')}</span>
        </Link>
      })}
      <p className={styles.hint}>Mỗi lần viết xong hoặc viết lỗi tạo một lượt giao riêng. Bài đã viết tự gửi tối đa {extra.readyMaxAttempts} lần, cách nhau {extra.retryMinutes} phút. Bản cập nhật ghi đè bài đã có trên website, không tạo bài mới.</p>
    </aside>
    <div className={styles.column}>
      <Section id="luot-giao" title={`${name(current)} · lần viết ${shortId(job.id)}`}
        description={`Sự kiện ${wire(current)} gửi tới webhook của ${row.domain}${current.targetIdPost !== null ? `, ghi đè bài #${current.targetIdPost}` : ''}`}
        actions={current.event === 'article.ready' ? <div className="ui-actions"><MainAction row={row} admin={admin} /></div>
          : current.event === 'article.updated' && current.status === 'failed' && job.canSendUpdate
            && <div className="ui-actions"><ArticleAction ids={[job.id]} keyword={job.keyword} size={32} operation="update" label="Gửi lại bản cập nhật" /></div>}>
        <dl className={styles.facts}>
          <div><dt>Trạng thái</dt><dd><StatusBadge status={tone}>{label}</StatusBadge></dd></div>
          <div><dt>Số lần gửi</dt><dd>{number(current.attemptCount)}/{number(extra.readyMaxAttempts)}{current.status === 'failed' && ' · đã dừng tự gửi'}</dd></div>
          <div><dt>Mã HTTP gần nhất</dt><dd data-error={current.httpStatus != null && current.httpStatus >= 300 || (current.status === 'failed' && !!current.errorMessage) || undefined}>{current.httpStatus ? statusLine(current.httpStatus) : '—'}</dd></div>
          <div><dt>ID bài trên website</dt><dd>{current.idPost ?? current.targetIdPost ?? 'Chưa có'}</dd></div>
          <div><dt>Giờ xác nhận</dt><dd>{acknowledged ? stamp(acknowledged) : 'Chưa xác nhận'}</dd></div>
          <div><dt>Lần thử tiếp theo</dt><dd>{current.nextAttemptAt ? stamp(current.nextAttemptAt) : current.status === 'failed' ? current.event === 'article.updated' ? 'Đã dừng, bấm Gửi lại bản cập nhật' : 'Hết lượt tự gửi, bấm Gửi lại'
            : current.status === 'delivered' ? 'Không cần' : current.status === 'sending' ? 'Đang gửi' : '—'}</dd></div>
        </dl>
        {extra.webhookUrl ? <div className={styles.endpoint}><span>POST</span><code>{extra.webhookUrl}</code><CopyText text={extra.webhookUrl} label="địa chỉ webhook" /></div>
          : <p className={styles.muted}>Website chưa có webhook nên chưa thể gửi bài.</p>}
      </Section>
      {current.status !== 'delivered' && failedLast && last && <Section id="loi" className={styles.errorCard} title="Lỗi gần nhất"
        description={`Lần ${attempts.length} · ${stamp(last.attemptedAt)}${last.finishedAt ? ' · phản hồi sau ' + seconds(last.attemptedAt, last.finishedAt) : ''}`}
        actions={<Badge status="error">{last.httpStatus ? 'HTTP ' + last.httpStatus : 'Không kết nối'}</Badge>}>
        <p className={styles.explain}>{explain(last.httpStatus)}</p>
        {(last.errorMessage || current.errorMessage) && <CodeBlock text={last.errorMessage || current.errorMessage || ''} />}
      </Section>}
      <Section id="lich-su" title="Lịch sử gửi" description={`${number(attempts.length)} lần · cách nhau ${extra.retryMinutes} phút · X-Event-Id giữ nguyên qua mọi lần`}>
        {attempts.length ? <AttemptList attempts={attempts.map((a, i) => ({
          id: a.id, index: i + 1, at: stamp(a.attemptedAt), code: a.httpStatus, ok: !!a.httpStatus && a.httpStatus < 300 && !a.errorMessage,
          response: a.errorMessage || (a.httpStatus && a.httpStatus < 300 ? (a.idPost != null ? `Đã nhận · ID bài ${a.idPost}` : 'Đã nhận') : statusLine(a.httpStatus)),
          duration: seconds(a.attemptedAt, a.finishedAt),
          sent: [`POST ${target}`, `X-Article-Event: ${wire(current)}`, `X-Event-Id: ${current.id}`, `X-Job-Id: ${job.id}`].join('\n'),
          received: [a.httpStatus ? `HTTP/1.1 ${statusLine(a.httpStatus)}` : 'Không có phản hồi', a.idPost != null ? `ID bài: ${a.idPost}` : '', a.errorMessage ?? ''].filter(Boolean).join('\n'),
        })).reverse()} /> : <p className={styles.muted}>Chưa gửi lần nào.</p>}
      </Section>
    </div>
  </div>
}

/* ---------- Kỹ thuật ---------- */

const stageNames: Record<string, string> = { outline: 'Lập dàn ý', draft: 'Viết nội dung', seo_repair: 'Chỉnh sửa SEO', image_plan: 'Soạn mô tả ảnh', keyword: 'Phân tích từ khóa' }
const callStates: Record<string, [Status, string]> = {
  succeeded: ['success', 'Xong'], failed: ['error', 'Lỗi'], running: ['running', 'Đang chạy'], abandoned: ['neutral', 'Đã dừng'],
}
const costSources: Record<string, string> = { provider: 'Theo nhà cung cấp', estimated: 'Ước tính', pending: 'Chờ giá' }
const tones: Record<string, string> = { formal: 'Trang trọng', friendly: 'Thân thiện', consultative: 'Tư vấn', expert: 'Chuyên gia', casual: 'Gần gũi' }

export function Technical({ data, pricing, errorsOnly, companyAdmin }: Props & { pricing: boolean, errorsOnly: boolean, companyAdmin: boolean }) {
  const { job, row, calls, deliveries, extra } = data
  const ready = deliveries.find(d => d.event === 'article.ready')
  const firstSend = ready?.attempts.map(a => a.attemptedAt).sort((a, b) => a.getTime() - b.getTime())[0]
  const milestones: [string, Date | null, 'done' | 'error'][] = [
    ['Tạo yêu cầu', job.createdAt, 'done'],
    ['Bắt đầu viết', row.started_at, 'done'],
    [job.status === 'failed' ? 'Lỗi viết' : job.status === 'canceled' ? 'Đã dừng' : 'Viết xong', job.completedAt, job.status === 'failed' ? 'error' : 'done'],
    ['Gửi lần đầu', firstSend ?? null, 'done'],
    ready?.status === 'delivered' ? ['Đã giao', ready.deliveredAt, 'done'] : ready?.status === 'failed' ? ['Lỗi giao', ready.updatedAt, 'error'] : ['Giao bài', null, 'done'],
  ]
  let imageIndex = 0
  const rows = calls.map((c, i) => ({
    ...c, index: i + 1,
    name: c.stage === 'image' ? `Tạo ảnh ${++imageIndex}` : c.stage === 'draft' && row.is_translation ? 'Dịch bài' : stageNames[c.stage] ?? c.stage,
  }))
  const failed = rows.filter(c => c.status === 'failed').length
  const shown = errorsOnly ? rows.filter(c => c.status === 'failed') : rows
  const tokens = calls.reduce((sum, c) => sum + (c.input_tokens ?? 0) + (c.output_tokens ?? 0), 0)
  const path = `/bai-viet/${job.id}?tab=tech`
  const images = job.images.length
  const request = {
    id: job.id, clientRequestId: extra.clientRequestId, siteId: job.siteId, keyword: job.keyword, model: job.modelCode,
    keySource: job.keyMode === 'own' ? 'own' : 'system', tone: job.tone, style: job.style, length: job.targetWords, locale: job.locale,
    images: { enabled: job.generateImages, cover: extra.imageCover, inline: extra.inlineImages, model: extra.imageModel },
    autoSend: job.autoDeliver, scheduledAt: job.scheduledAt, publishAt: job.publishAt, instructions: job.instructions,
  }
  const kv = (label: string, value: ReactNode, copy?: string) => <div key={label}><dt>{label}</dt><dd>{value}{copy && <CopyText text={copy} label={label.toLowerCase()} />}</dd></div>
  return <div className={styles.tech}>
    <p className={styles.adminNote}><Badge icon={<Lock14 />}>Chỉ quản trị</Badge>Khách cá nhân và chủ website không thấy tab này.</p>
    <Section id="yeu-cau" title="Yêu cầu gốc" description={`${source(row)} · nhận lúc ${stamp(job.createdAt)}`}>
      <dl className={styles.grid4}>
        {kv('Mã yêu cầu', shortId(job.id), job.id)}
        {kv('Mã của website', extra.clientRequestId, extra.clientRequestId)}
        {row.customer && kv('Khách hàng', companyAdmin ? <Link href={'/khach-hang/' + extra.customerId}>{row.customer}</Link> : row.customer)}
        {kv('Website', row.domain)}
        {kv('Model', job.modelCode)}
        {kv('Key viết bài', job.keyMode === 'own' ? 'Key riêng của khách' : 'Key hệ thống')}
        {kv('Giọng văn · phong cách', `${tones[job.tone] ?? job.tone} · ${job.style}`)}
        {kv('Độ dài', number(job.targetWords) + ' từ')}
        {kv('Từ khóa', job.keyword)}
        {kv('Tạo ảnh', job.generateImages ? [`${number(images)} ảnh`, extra.imageModel, extra.ownImages ? 'Key riêng' : 'Key hệ thống'].filter(Boolean).join(' · ') : 'Không tạo')}
        {extra.planCreditsOnly && kv('Credit mua thêm', 'Không dùng cho bài này')}
        {kv('Tự gửi', job.autoDeliver ? `Bật${job.publishAt ? ' · hẹn ' + brief(job.publishAt) : ''}` : 'Tắt')}
        {kv('Bài nguồn', row.translation_of_job_id ? <Link href={'/bai-viet/' + row.translation_of_job_id}>Bản gốc {shortId(row.translation_of_job_id)}</Link>
          : row.retry_of_job_id ? <Link href={'/bai-viet/' + row.retry_of_job_id}>Viết lại từ {shortId(row.retry_of_job_id)}</Link> : <span className={styles.muted}>Không có · đây là bản gốc</span>)}
      </dl>
      {job.instructions && <div className={styles.note}><h3 className={styles.eyebrow}>Hướng dẫn thêm</h3><p>{job.instructions}</p></div>}
      <h3 className={styles.eyebrow}>Các mốc giờ</h3>
      <ol className={styles.milestones}>{milestones.map(([name, at, state]) => <li key={name} data-state={at ? state : 'todo'}>
        <i /><strong>{name}</strong><span>{at ? brief(at) : 'Chưa có'}</span>
      </li>)}</ol>
    </Section>
    <Section id="goi-ai" title="Lần gọi AI" description={[`${number(calls.length)} lần gọi`, `${number(tokens)} token`,
      pricing && data.cost != null && `${number(Math.round(Number(data.cost)))} ₫`].filter(Boolean).join(' · ')}
      actions={calls.length > 0 && <nav className={styles.segmented} aria-label="Lọc lần gọi" data-button-group>
        <Link href={path} scroll={false} replace aria-current={!errorsOnly ? 'true' : undefined}>Tất cả<span>{rows.length}</span></Link>
        <Link href={path + '&calls=error'} scroll={false} replace aria-current={errorsOnly ? 'true' : undefined}>Lỗi<span>{failed}</span></Link>
      </nav>}>
      {!shown.length ? <p className={styles.muted}>{calls.length ? 'Không có lần gọi lỗi.' : 'Chưa có lần gọi AI.'}</p> : <div className={styles.scroll}><table className={styles.calls}>
        <thead><tr><th>#</th><th>Bước</th><th>Model</th><th>Trạng thái</th><th>Giờ gọi</th><th>Giờ xong</th><th>Token vào / ra</th>
          {pricing && <><th>Chi phí</th><th>Nguồn chi phí</th></>}</tr></thead>
        <tbody>{shown.map(c => {
          const [tone, label] = callStates[c.status] ?? ['neutral', c.status]
          return <tr key={c.index} data-error={c.status === 'failed' || undefined}>
            <td>{c.index}</td><td>{c.name}{c.error_message && <small>{c.error_message}</small>}</td><td>{c.model_code}</td>
            <td><Badge status={tone}>{label}</Badge></td><td>{clock(c.requested_at)}</td><td>{clock(c.finished_at)}</td>
            <td>{c.input_tokens == null && c.output_tokens == null ? '–' : `${number(c.input_tokens ?? 0)} / ${number(c.output_tokens ?? 0)}`}</td>
            {pricing && <><td>{c.key_mode === 'service' && c.amount != null ? number(Math.round(Number(c.amount))) + ' ₫' : '–'}</td><td>{c.key_mode === 'own' ? 'Key riêng' : costSources[c.cost_source ?? ''] ?? 'Chưa có giá'}</td></>}
          </tr>
        })}</tbody>
        {!errorsOnly && <tfoot><tr><td colSpan={6}>Tổng</td><td>{number(tokens)} token</td>
          {pricing && <><td>{data.cost != null ? number(Math.round(Number(data.cost))) + ' ₫' : 'Chưa đủ giá'}</td><td /></>}</tr></tfoot>}
      </table></div>}
      {pricing && <p className={styles.footnote}>Tổng gồm mọi lần gọi bằng key hệ thống để viết bài, tạo ảnh và tạo lại ảnh. Lượt dùng key riêng không tính vào tổng.</p>}
    </Section>
    <JsonData sets={{ 'Yêu cầu': request, 'Kết quả': job.article, 'Lượt giao': deliveries }} />
  </div>
}
