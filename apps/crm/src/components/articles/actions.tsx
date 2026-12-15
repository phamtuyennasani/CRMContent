'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useId, useState, useTransition } from 'react'
import { manageArticles, type Operation } from '@/app/(app)/bai-viet/actions'
import { Alert16, Check, Copy, Refresh, SendBold } from '@/components/icons'
import { Button, ButtonLink, Checkbox, Dialog, Field, Notice, Textarea, type ButtonProps } from '@/components/ui'
import type { ArticleRow } from '@/server/articles'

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
  ids: string[]
  keyword?: string
  images?: boolean
  own?: boolean
  detail?: boolean
  onComplete?: (completed: string[]) => void
}

export function ArticleAction({ operation, ids, keyword, images, own, detail, onComplete, children, ...props }: Props) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const [open, setOpen] = useState(false)
  const [errors, setErrors] = useState<string[]>([])
  const [done, setDone] = useState('')
  const formId = useId()
  const danger = ['delete', 'cancel', 'unpublish'].includes(operation)
  const title = labels[operation]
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
          <p>{messages[operation]}</p>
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
  if (row.publication_canceled_at) return null
  if (row.publish_at && (row.status === 'writing' || (row.delivery === 'pending' && !row.attempts))) {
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

export function PrintArticle() {
  return <Button variant="secondary" size={32} onClick={() => window.print()}>Xuất PDF</Button>
}
