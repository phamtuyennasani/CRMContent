'use client'

import Link from 'next/link'
import { useId, useState, useTransition } from 'react'
import { manageArticles, type Operation } from '@/app/(app)/bai-viet/actions'
import { Alert16, Check, Copy, Refresh, SendBold } from '@/components/icons'
import { Button, ButtonLink, Checkbox, Dialog, Field, Notice, Textarea, type ButtonProps } from '@/components/ui'
import type { ArticleRow } from '@/server/articles'
import { useAppRouter } from '@/components/shell/navigation'

const labels = {
  cancel: 'Hủy bài', unpublish: 'Hủy đăng', rewrite: 'Viết lại', delete: 'Xóa', send: 'Gửi bài', retry: 'Gửi lại', copy: 'Sao chép HTML',
}
const messages = {
  cancel: 'Dừng yêu cầu viết và hoàn lại hạn mức chưa dùng.',
  unpublish: 'Bài vẫn được giữ trong CRM. Lịch gửi về website sẽ bị hủy.',
  rewrite: 'Tạo phiên bản mới và giữ nguyên bài cũ. Lần viết mới được tính riêng và không tự gửi về website.',
  delete: 'Thao tác này không thể hoàn tác. Hạn mức đã trừ không được hoàn lại. Bài trên website vẫn được giữ nguyên.',
  send: 'Gửi nội dung tới website đã kết nối. Website có thể đăng bài ngay khi nhận.',
  retry: 'Kiểm tra bài trên website để tránh đăng trùng trước khi gửi lại.',
  copy: '',
}

type Props = ButtonProps & {
  operation: Operation
  /** Thay tên và lời giải thích mặc định của thao tác. */
  label?: string
  message?: string
  ids: string[]
  keyword?: string
  images?: boolean
  own?: boolean
  detail?: boolean
  onComplete?: (completed: string[]) => void
}

export function ArticleAction({ operation, ids, keyword, images, own, detail, label, message, onComplete, children, ...props }: Props) {
  const router = useAppRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [done, setDone] = useState('')
  const formId = useId()
  const danger = ['delete', 'cancel', 'unpublish'].includes(operation)
  const title = label ?? labels[operation]
  const close = () => { setErrors([]); setOpen(false); setDone('') }

  function run(data: FormData) {
    setErrors([])
    start(async () => {
      try {
        const result = await manageArticles(operation, ids, data)
        if (result.html) await navigator.clipboard.writeText(result.html)
        if (result.newId) return router.push('/bai-viet/' + result.newId)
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
    <Button variant={danger ? 'danger' : 'secondary'} {...props} loading={pending}
      onClick={() => operation === 'copy' ? run(new FormData()) : setOpen(true)}>
      {!open && done ? done : children ?? title}
    </Button>
    {open && <Dialog width={450} open onClose={close} title={title} dismissible={!pending}
      actions={<>
        <Button variant="secondary" disabled={pending} onClick={close}>{errors.length ? 'Đóng' : 'Quay lại'}</Button>
        {!errors.length && <Button type="submit" form={formId} variant={danger ? 'danger' : 'primary'} loading={pending}>{title}</Button>}
      </>}>
      <form id={formId} className="stack" onSubmit={e => { e.preventDefault(); run(new FormData(e.currentTarget)) }}>
        {done && <p role="status">{done}</p>}
        {errors.length ? errors.map((message, i) => <Notice key={i} tone="error">{message}</Notice>) : <>
          <strong style={{ overflowWrap: 'anywhere' }}>{keyword ?? `Đã chọn ${ids.length} bài`}</strong>
          <p>{message ?? messages[operation]}</p>
          {operation === 'rewrite' && <>
            {own && <Notice>Bài sẽ dùng API key mặc định trong <Link href="/goi-va-api-key">Gói & API key</Link>.</Notice>}
            <Field label="Hướng dẫn viết lại" hint="Để trống để dùng lại hướng dẫn cũ.">
              <Textarea name="instructions" maxLength={4000} />
            </Field>
            {images && <Checkbox name="images" defaultChecked>Tạo ảnh mới</Checkbox>}
          </>}
        </>}
      </form>
    </Dialog>}
  </>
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
      message={row.key_mode === 'own' ? 'Dừng bài đang viết. Phần đã viết dở sẽ bị bỏ.'
        : 'Dừng bài đang viết. Hạn mức đã giữ được hoàn lại, gói Credit chỉ trừ phần AI đã chạy.'}>Dừng viết</ArticleAction>
    // Chi tiết bài còn chỗ cho cả Hủy đăng (giữ bài, không gửi về website).
    return large && row.publish_at && !row.publication_canceled_at ? <>{stop}<ArticleAction {...props} operation="unpublish" /></> : stop
  }
  if (row.publication_canceled_at) return null
  if (row.publish_at && row.delivery === 'pending' && !row.attempts) {
    return <ArticleAction {...props} operation="unpublish" />
  }
  if (row.status !== 'ready' || (row.delivery ? row.delivery !== 'failed' : row.publish_at)) return null
  const retry = row.delivery === 'failed'
  return <>
    {(!row.webhook || (large && retry)) && <ButtonLink href={`/website/${row.site_id}#webhook`} variant="secondary" size={props.size}>Cấu hình webhook</ButtonLink>}
    {!!row.webhook && <ArticleAction {...props} operation={retry ? 'retry' : 'send'} variant={large ? 'primary' : 'secondary'}
      icon={large && (retry ? <Refresh /> : <SendBold />)} />}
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
