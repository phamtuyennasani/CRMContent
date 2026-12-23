'use client'

import Link from 'next/link'
import { useId, useState, useTransition, type ReactNode } from 'react'
import { manageArticles, previewRewrite, type Operation } from '@/app/(app)/bai-viet/actions'
import { Alert16, Check, ChevronLeft16, Copy, Refresh, SendBold, Trash15, X } from '@/components/icons'
import { Button, ButtonLink, Checkbox, Dialog, Field, Notice, Textarea, type ButtonProps } from '@/components/ui'
import type { ArticleRow } from '@/server/articles'
import { useAppRouter } from '@/components/shell/navigation'
import { credit, number } from './format'

const labels = {
  cancel: 'Hủy bài', unpublish: 'Hủy đăng', rewrite: 'Viết lại', refresh: 'Làm mới', delete: 'Xóa', send: 'Gửi bài', retry: 'Gửi lại', update: 'Gửi bản cập nhật', copy: 'Sao chép HTML',
}
const actionIcons = {
  cancel: X, unpublish: X, rewrite: Refresh, refresh: Refresh, delete: Trash15, send: SendBold, retry: Refresh, update: SendBold, copy: Copy,
}
const messages = {
  cancel: 'Dừng yêu cầu viết và hoàn lại hạn mức chưa dùng.',
  unpublish: 'Bài vẫn được giữ trong CRM. Lịch gửi về website sẽ bị hủy.',
  rewrite: 'Tạo phiên bản mới và giữ nguyên bài cũ. Lần viết mới bắt đầu ngay và được tính riêng.',
  refresh: 'AI rà lại bài theo thông tin mới: giữ chủ đề, đề mục còn đúng và đường dẫn, sửa chỗ đã cũ, bổ sung phần còn thiếu. Bản cũ vẫn giữ trong CRM. Lần viết mới bắt đầu ngay và được tính riêng.',
  delete: 'Thao tác này không thể hoàn tác. Hạn mức đã trừ không được hoàn lại. Bài trên website vẫn được giữ nguyên.',
  send: 'Gửi nội dung tới website đã kết nối. Website có thể đăng bài ngay khi nhận.',
  retry: 'Kiểm tra bài trên website để tránh đăng trùng trước khi gửi lại.',
  update: 'Gửi bản đang có trong CRM để ghi đè bài đã có trên website, không tạo bài mới. Website cần code nhận bài bản mới, có xử lý article.updated.',
  copy: '',
}

type Props = ButtonProps & {
  operation: Operation
  /** Thay tên và lời giải thích mặc định của thao tác. */
  label?: string
  message?: string
  ids: string[]
  selection?: ReactNode
  keyword?: string
  images?: boolean
  own?: boolean
  detail?: boolean
  onComplete?: (completed: string[]) => void
  onRewrite?: (id: string) => void
}

export function ArticleAction({ operation, ids, selection, keyword, images, own, detail, label, message, onComplete, onRewrite, children, ...props }: Props) {
  const router = useAppRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [done, setDone] = useState('')
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewRewrite>>>()
  const [quoting, check] = useTransition()
  const [auto, setAuto] = useState(false)
  const [useExtra, setUseExtra] = useState(true)
  const quote = preview?.quote
  const planShort = !!quote?.extra?.hold && !useExtra
  const formId = useId()
  const danger = ['delete', 'cancel', 'unpublish'].includes(operation)
  const writes = operation === 'rewrite' || operation === 'refresh'
  const title = label ?? labels[operation]
  const Icon = actionIcons[operation]
  const close = () => { setErrors([]); setOpen(false); setDone('') }

  function loadQuote(withImages: boolean) {
    setPreview(undefined)
    check(async () => {
      try {
        const next = await previewRewrite(ids[0]!, withImages, operation === 'refresh')
        setPreview(next)
        setUseExtra(next.quote?.extra?.use ?? true)
      }
      catch { setPreview({ error: 'Chưa kiểm tra được hạn mức. Đóng và thử lại sau.' }) }
    })
  }

  function begin() {
    if (operation === 'copy') return run(new FormData())
    if (writes) {
      setAuto(Boolean(onRewrite))
      loadQuote(Boolean(images))
    }
    setOpen(true)
  }

  function run(data: FormData) {
    if (writes && (quoting || !quote)) return
    setErrors([])
    start(async () => {
      try {
        const result = await manageArticles(operation, ids, data)
        if (result.html) await navigator.clipboard.writeText(result.html)
        if (result.newId) {
          close()
          return onRewrite ? onRewrite(result.newId) : router.push('/bai-viet/' + result.newId)
        }
        if (result.errors.length) {
          setErrors(result.errors)
          if (result.completed.length) setDone(`Đã thực hiện với ${result.completed.length} bài.`)
          setOpen(true)
        } else {
          close()
          if (detail && operation === 'delete') router.replace('/bai-viet')
          else if (operation === 'copy') {
            setDone('Đã sao chép')
            window.setTimeout(() => setDone(''), 2200)
          } else router.refresh()
        }
        onComplete?.(result.completed)
      } catch {
        setErrors([operation === 'copy' ? 'Không sao chép được. Kiểm tra quyền truy cập bộ nhớ tạm.' : 'Chưa nhận được xác nhận. Hãy tải lại để kiểm tra trạng thái bài.'])
        setOpen(true)
      }
    })
  }

  return <>
    <Button icon={props.variant === 'primary' && <Icon />} variant={danger ? 'danger' : 'secondary'} {...props}
      loading={pending || (quoting && !open)} onClick={begin}>
      {!open && done ? done : children ?? title}
    </Button>
    {open && <Dialog width={450} open onClose={close} title={title} dismissible={!pending}
      actions={<>
        <Button icon={errors.length ? <X /> : <ChevronLeft16 />} variant="secondary" disabled={pending} onClick={close}>{errors.length ? 'Đóng' : 'Quay lại'}</Button>
        {!errors.length && <Button icon={<Icon />} type="submit" form={formId} variant={danger ? 'danger' : 'primary'} loading={pending}
          disabled={writes && (quoting || !quote || planShort)}>{title}</Button>}
      </>}>
      <form id={formId} className="stack" onSubmit={e => { e.preventDefault(); run(new FormData(e.currentTarget)) }}>
        {done && <p role="status">{done}</p>}
        {errors.length ? errors.map((message, i) => <Notice key={i} tone="error">{message}</Notice>) : <>
          <strong style={{ overflowWrap: 'anywhere' }}>{keyword ?? `Đã chọn ${ids.length} bài`}</strong>
          <p>{message ?? messages[operation]}</p>
          {selection}
          {writes && <>
            <Field label={operation === 'refresh' ? 'Hướng dẫn làm mới' : 'Hướng dẫn viết lại'}
              hint={operation === 'refresh' ? 'Ví dụ: cập nhật giá năm nay, thêm phần so sánh. Để trống để dùng lại hướng dẫn cũ.' : 'Để trống để dùng lại hướng dẫn cũ.'}>
              <Textarea name="instructions" maxLength={4000} />
            </Field>
            {images && <Checkbox name="images" defaultChecked disabled={quoting || pending} onChange={e => loadQuote(e.target.checked)}>Tạo ảnh mới</Checkbox>}
            {quoting ? <p role="status">Đang kiểm tra model và hạn mức…</p>
              : preview?.error ? <Notice tone="error">{preview.error}</Notice>
              : quote && <>
                <input type="hidden" name="quote" value={JSON.stringify(quote)} />
                <p>Viết bằng {quote.textModel} · {quote.ownText ? 'key riêng' : 'key hệ thống'}.
                  {quote.images > 0 && <> Tạo {quote.images} ảnh bằng {quote.imageModel} · {quote.ownImage ? 'key riêng' : 'key hệ thống'}.</>}</p>
                {(own || quote.ownText || quote.ownImage) && <p>Key riêng dùng kết nối mặc định trong <Link href="/goi-va-api-key">Gói & API key</Link>.</p>}
                <Notice>{rewriteHold(quote.billing)}{!!quote.extra?.hold && useExtra && ` Lấy ${credit(quote.extra.hold, 'up')} Credit từ phần mua thêm.`}</Notice>
                {quote.extra && <Checkbox name="extra" checked={useExtra} onChange={e => setUseExtra(e.target.checked)}
                  description={quote.extra.hold ? `Credit của gói thiếu ${credit(quote.extra.hold, 'up')} cho lần viết này.` : 'Credit của gói đang đủ cho lần viết này.'}>Dùng Credit mua thêm khi gói không đủ</Checkbox>}
                {planShort && <Notice tone="error">Credit của gói không đủ. Bật Dùng Credit mua thêm hoặc liên hệ công ty để gia hạn gói.</Notice>}
              </>}
            {operation === 'refresh' && quote && (quote.publishedId !== null
              ? <Notice>Khi gửi, bản làm mới ghi đè bài #{quote.publishedId} trên website, không tạo bài mới. Website cần code nhận bài bản mới, có xử lý article.updated.</Notice>
              : <p>Bài chưa có trên website, nên bản làm mới sẽ được gửi như một bài mới.</p>)}
            {quote?.canAutoDeliver ? <Checkbox name="auto" checked={auto} onChange={e => setAuto(e.target.checked)}>
              {operation === 'refresh' ? 'Tự gửi đè lên bài cũ khi viết xong' : 'Tự gửi về website khi viết xong'}</Checkbox>
              : quote && <p>Bài sẽ được giữ trong CRM, không tự gửi về website.</p>}
          </>}
        </>}
      </form>
    </Dialog>}
  </>
}

function rewriteHold(billing: NonNullable<Awaited<ReturnType<typeof previewRewrite>>['quote']>['billing']) {
  const held = [
    billing.articles && '1 bài',
    billing.creditHold != null && credit(billing.creditHold, 'up') + ' Credit',
    billing.imageQuota > 0 && number(billing.imageQuota) + ' ảnh',
  ].filter(Boolean)
  return held.length ? 'Tạm giữ ' + held.join(' và ') + '.' : 'Không giữ hạn mức.'
}

export function MainAction({ row, large = false, admin }: { row: Omit<ArticleRow, 'languages' | 'cost'>, large?: boolean, admin: boolean }) {
  const props = { ids: [row.id], keyword: row.keyword, size: large ? 40 as const : 32 as const, images: !!row.generate_images, own: row.key_mode === 'own' }
  if (row.status === 'failed' || row.status === 'canceled') {
    if (admin && props.own) return <ButtonLink variant="secondary" size={props.size} href={'/bai-viet/moi?site=' + row.site_id}>Viết mới</ButtonLink>
    return <ArticleAction {...props} operation="rewrite" variant={large ? 'primary' : 'secondary'} />
  }
  if (row.status === 'scheduled' || row.status === 'queued') return <ArticleAction {...props} operation="cancel">{row.status === 'scheduled' ? 'Hủy lịch' : 'Hủy bài'}</ArticleAction>
  if (row.status === 'writing') {
    if (row.cancel_requested_at) return null
    const stop = <ArticleAction {...props} operation="cancel" label="Dừng viết"
      message={row.key_mode === 'own' && !row.quotaStatus && !row.imageQuotaStatus ? 'Dừng bài đang viết. Phần đã viết dở sẽ bị bỏ.'
        : 'Dừng bài đang viết. Hạn mức đã giữ được hoàn lại, gói Credit chỉ trừ phần AI đã chạy.'}>Dừng viết</ArticleAction>
    // Chi tiết bài còn chỗ cho cả Hủy đăng (giữ bài, không gửi về website).
    return large && row.publish_at && !row.publication_canceled_at ? <>{stop}<ArticleAction {...props} operation="unpublish" /></> : stop
  }
  if (row.publication_canceled_at || row.delivery_history_removed_at) return null
  if (row.publish_at && row.delivery === 'pending' && !row.attempts) {
    return <ArticleAction {...props} operation="unpublish" />
  }
  if (row.status !== 'ready' || (row.delivery ? row.delivery !== 'failed' : row.publish_at)) return null
  const retry = row.delivery === 'failed'
  return <>
    {(!row.webhook || (large && retry)) && <ButtonLink href={`/website/${row.site_id}#webhook`} variant="secondary" size={props.size}>Cấu hình webhook</ButtonLink>}
    {!!row.webhook && <ArticleAction {...props} operation={retry ? 'retry' : 'send'} variant={large ? 'primary' : 'secondary'}
      message={row.needsReview && !retry ? 'Bài có cảnh báo về căn cứ. Chỉ gửi sau khi đã đối chiếu thông tin trong mục Biên tập. Website có thể đăng bài ngay khi nhận.' : undefined} />}
  </>
}

export function CopyText({ text, label }: { text: string, label: string }) {
  const [message, setMessage] = useState('')
  return <Button variant="ghost" size={32} icon={message ? message === 'Đã sao chép' ? <Check /> : <Alert16 /> : <Copy />} aria-label={message || 'Sao chép ' + label}
    onClick={async () => {
      try { await navigator.clipboard.writeText(text); setMessage('Đã sao chép') }
      catch { setMessage('Không thể sao chép') }
      window.setTimeout(() => setMessage(''), 2000)
    }}>{message ? <span role="status" className="visually-hidden">{message}</span> : null}</Button>
}

/**
 * Tải bài về dạng PDF khổ A4: chụp nội dung bài (cùng kiểu chữ như trên trang) rồi chia trang ở ranh giới đoạn văn.
 * Không phụ thuộc hộp thoại in của trình duyệt, nên chạy được cả trong trình duyệt nhúng.
 */
export function PrintArticle({ title, slug }: { title: string, slug: string }) {
  const [state, setState] = useState<'idle' | 'busy' | 'error'>('idle')
  return <Button variant="secondary" size={32} loading={state === 'busy'} icon={state === 'error' ? <Alert16 /> : undefined}
    onClick={async () => {
      setState('busy')
      try {
        await exportPdf(title, slug)
        setState('idle')
      } catch (error) {
        console.error('Không tạo được PDF', error)
        setState('error')
        window.setTimeout(() => setState('idle'), 3000)
      }
    }}>{state === 'busy' ? 'Đang tạo PDF…' : state === 'error' ? 'Không tạo được PDF' : 'Xuất PDF'}</Button>
}

async function exportPdf(title: string, slug: string) {
  const source = document.querySelector<HTMLElement>('[data-pdf="article"]')
  if (!source) throw new Error('Không thấy nội dung bài')
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas-pro'), import('jspdf')])
  await document.fonts.ready

  // Bản sao rộng cố định theo khổ A4, đặt ngoài màn hình, giữ class để dùng lại kiểu chữ của bài.
  const width = 794
  const holder = document.createElement('div')
  holder.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;background:#fff;`
  const copy = source.cloneNode(true) as HTMLElement
  copy.style.cssText = 'border:none;box-shadow:none;border-radius:0;margin:0;padding:48px 56px;background:#fff;'
  const heading = document.createElement('h1')
  heading.textContent = title
  heading.style.cssText = 'margin:0 0 24px;font:700 30px/38px var(--font-title, inherit);color:#18201c;letter-spacing:-.4px;'
  copy.prepend(heading)
  holder.append(copy)
  document.body.append(holder)
  try {
    // Ảnh trong bài tải chậm (loading="lazy") không tự tải khi nằm ngoài màn hình: buộc tải ngay, chờ tối đa 10 giây.
    await Promise.all([...copy.querySelectorAll('img')].map(img => {
      img.loading = 'eager'
      return img.complete ? null : Promise.race([
        new Promise(done => { img.onload = img.onerror = done }),
        new Promise(done => window.setTimeout(done, 10_000)),
      ])
    }))
    const scale = 2
    const canvas = await html2canvas(copy, { scale, useCORS: true, backgroundColor: '#ffffff', windowWidth: width })

    // Điểm ngắt trang: cạnh dưới của đoạn, tiêu đề, ảnh, dòng bảng (đơn vị px của bản sao).
    const top = copy.getBoundingClientRect().top
    const breaks = [...copy.querySelectorAll('h1, h2, h3, h4, p, li, figure, img, tr, blockquote, pre')]
      .map(node => node.getBoundingClientRect().bottom - top).sort((a, b) => a - b)

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
    const pageWidth = pdf.internal.pageSize.getWidth()
    const pageHeight = pdf.internal.pageSize.getHeight()
    const pxPerMm = width / pageWidth
    // Lề trên/dưới 12mm; trang đầu đã có khoảng đệm phía trên của bài.
    const margin = 12
    const total = canvas.height / scale
    let start = 0
    let page = 0
    while (start < total - 1) {
      const pagePx = Math.floor((pageHeight - margin * (page ? 2 : 1)) * pxPerMm)
      let end = Math.min(total, start + pagePx)
      if (end < total) {
        const fit = breaks.filter(y => y > start + pagePx * 0.5 && y <= end).at(-1)
        if (fit) end = Math.ceil(fit + 4)
      }
      const slice = document.createElement('canvas')
      slice.width = canvas.width
      slice.height = Math.ceil((end - start) * scale)
      slice.getContext('2d')!.drawImage(canvas, 0, Math.floor(start * scale), canvas.width, slice.height, 0, 0, canvas.width, slice.height)
      if (page) pdf.addPage()
      pdf.addImage(slice.toDataURL('image/jpeg', 0.92), 'JPEG', 0, page ? margin : 0, pageWidth, (end - start) / pxPerMm, undefined, 'FAST')
      start = end
      page += 1
    }
    pdf.setProperties({ title })
    pdf.save(`${slug || 'bai-viet'}.pdf`)
  } finally {
    holder.remove()
  }
}
