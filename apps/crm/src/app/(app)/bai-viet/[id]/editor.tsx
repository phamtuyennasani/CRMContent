'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import type { ArticleRevision, EditableArticle } from '@crm/core'
import { Button, ButtonLink, Card, Field, Notice, Textarea, TextInput } from '@/components/ui'
import { number, stamp } from '@/components/articles/format'
import { useAppRouter } from '@/components/shell/navigation'
import { restoreArticle, saveArticle } from './actions'
import detail from './detail.module.css'
import styles from './editor.module.css'

const countWords = (text: string) => text.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu)?.length ?? 0
const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** Mũi tên hoàn tác; lật ngang thành làm lại. */
function Turn({ redo }: { redo?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true" style={redo ? { transform: 'scaleX(-1)' } : undefined}>
    <path d="M5.5 3 2.5 6l3 3M2.5 6h7a4 4 0 0 1 0 8H6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

function ListIcon({ numbered }: { numbered?: boolean }) {
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M6.5 4h7M6.5 8h7M6.5 12h7" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    {numbered ? <text x="1" y="5.6" fontSize="5" fontWeight="700" fill="currentColor" fontFamily="system-ui, sans-serif">1<tspan x="1" dy="4">2</tspan><tspan x="1" dy="4">3</tspan></text>
      : <><circle cx="3" cy="4" r="1.2" fill="currentColor" /><circle cx="3" cy="8" r="1.2" fill="currentColor" /><circle cx="3" cy="12" r="1.2" fill="currentColor" /></>}
  </svg>
}

/** Lệnh định dạng của trình duyệt: đủ cho đậm, nghiêng, đề mục, danh sách và liên kết mà không cần thư viện soạn thảo. */
const tools: { label: string, title: string, command: string, value?: string, wide?: boolean, list?: 'bullet' | 'number' }[] = [
  { label: 'B', title: 'Chữ đậm', command: 'bold' },
  { label: 'I', title: 'Chữ nghiêng', command: 'italic' },
  { label: 'H2', title: 'Đề mục lớn', command: 'formatBlock', value: 'h2' },
  { label: 'H3', title: 'Đề mục nhỏ', command: 'formatBlock', value: 'h3' },
  { label: 'Đoạn', title: 'Đoạn văn thường', command: 'formatBlock', value: 'p', wide: true },
  { label: 'Danh sách gạch đầu dòng', title: 'Danh sách gạch đầu dòng', command: 'insertUnorderedList', list: 'bullet' },
  { label: 'Danh sách đánh số', title: 'Danh sách đánh số', command: 'insertOrderedList', list: 'number' },
]

/**
 * Sửa tay bài đã viết xong. Nội dung không gồm ảnh: ảnh được ghép theo đề mục khi xem và khi gửi.
 * Máy chủ lọc lại HTML khi lưu, nên lưu xong thì quay về trang xem để thấy đúng bản sẽ gửi đi.
 */
export function ArticleEditor({ jobId, path, initial, revisions, locale }: {
  jobId: string, path: string, initial: EditableArticle, revisions: ArticleRevision[], locale: string
}) {
  const router = useAppRouter()
  const body = useRef<HTMLElement>(null)
  const selection = useRef<Range | null>(null)
  const [fields, setFields] = useState({
    title: initial.title, seoTitle: initial.seoTitle, summary: initial.summary, description: initial.description, slug: initial.slug,
    keywords: initial.keywords.join(', '),
  })
  const [dirty, setDirty] = useState(false)
  const [words, setWords] = useState(0)
  const [error, setError] = useState('')
  const [link, setLink] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const [restoring, restore] = useTransition()

  // Đặt nội dung một lần khi mở: React không vẽ lại vùng đang gõ, nên con trỏ không nhảy.
  useEffect(() => {
    const element = body.current
    if (!element) return
    element.innerHTML = initial.content
    setWords(countWords(element.innerText))
    try { document.execCommand('defaultParagraphSeparator', false, 'p') } catch { /* Trình duyệt cũ: máy chủ đổi <div> thành <p> khi lưu. */ }
  }, [initial.content])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault() }
    // Bấm sang trang khác trong CRM (menu, đường dẫn phía trên) không tải lại trang, nên phải hỏi riêng.
    const leave = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.('a[href]')
      if (!link || body.current?.contains(link) || link.getAttribute('target') === '_blank') return
      if (!window.confirm('Bài có thay đổi chưa lưu. Rời trang và bỏ các thay đổi?')) { event.preventDefault(); event.stopPropagation() }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', leave, true)
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', leave, true) }
  }, [dirty])

  const touch = () => { setDirty(true); setError(''); setWords(countWords(body.current?.innerText ?? '')) }
  const set = (name: keyof typeof fields) => (event: { target: { value: string } }) => { setFields(current => ({ ...current, [name]: event.target.value })); setDirty(true); setError('') }
  const run = (command: string, value?: string) => {
    body.current?.focus()
    document.execCommand(command, false, value)
    touch()
  }

  function openLink() {
    const current = window.getSelection()
    selection.current = current?.rangeCount && body.current?.contains(current.anchorNode) ? current.getRangeAt(0).cloneRange() : null
    setLink('https://')
  }
  function insertLink() {
    const url = (link ?? '').trim()
    if (!/^(https?:\/\/|mailto:)\S+$/i.test(url)) { setError('Liên kết phải bắt đầu bằng https://, http:// hoặc mailto:.'); return }
    body.current?.focus()
    const current = window.getSelection()
    if (selection.current && current) { current.removeAllRanges(); current.addRange(selection.current) }
    // Chưa bôi đen chữ nào thì chèn chính địa chỉ làm chữ của liên kết.
    if (current?.isCollapsed) document.execCommand('insertHTML', false, `<a href="${escape(url)}">${escape(url)}</a>`)
    else document.execCommand('createLink', false, url)
    setLink(null)
    touch()
  }

  function save() {
    const content = body.current?.innerHTML ?? ''
    const keywords = fields.keywords.split(/[,;\n]/).map(keyword => keyword.trim()).filter(Boolean)
    setError('')
    start(async () => {
      try {
        const result = await saveArticle(jobId, { ...fields, keywords, content, version: initial.version })
        if (result.error) { setError(result.error); return }
        setDirty(false)
        router.push(path)
        router.refresh()
      } catch { setError('Chưa nhận được xác nhận. Giữ nguyên trang và bấm Lưu lại.') }
    })
  }

  const meta: [keyof typeof fields, string, number, string?][] = [
    ['seoTitle', 'Tiêu đề SEO', 350, 'Nên dưới 60 ký tự.'],
    ['description', 'Mô tả SEO', 1000, 'Nên 120 đến 160 ký tự.'],
  ]
  return <div className={detail.layout + ' ' + styles.root}>
    <div className={styles.main}>
      <Card className={detail.article + ' ' + styles.sheet}>
        <Field label="Tiêu đề bài" counter={fields.title.length + '/350'}>
          <TextInput value={fields.title} maxLength={350} onChange={set('title')} />
        </Field>
        <Field label="Tóm tắt dưới tiêu đề" counter={number(fields.summary.length) + '/1.000'}>
          <Textarea rows={3} value={fields.summary} maxLength={1000} onChange={set('summary')} />
        </Field>
        <div className={styles.tools}>
        <div className={styles.toolbar} role="toolbar" aria-label="Định dạng nội dung">
          {/* Giữ vùng chọn trong bài khi bấm nút: không để nút lấy mất tiêu điểm. */}
          {tools.map(tool => <button type="button" key={tool.label} title={tool.title} aria-label={tool.title} data-wide={tool.wide || undefined} data-style={tool.label === 'B' ? 'bold' : tool.label === 'I' ? 'italic' : undefined}
            onMouseDown={event => event.preventDefault()} onClick={() => run(tool.command, tool.value)}>{tool.list ? <ListIcon numbered={tool.list === 'number'} /> : tool.label}</button>)}
          <button type="button" data-wide title="Gắn liên kết vào chữ đang bôi đen" onMouseDown={event => event.preventDefault()} onClick={openLink}>Liên kết</button>
          <button type="button" data-wide title="Gỡ liên kết ở chỗ con trỏ" onMouseDown={event => event.preventDefault()} onClick={() => run('unlink')}>Gỡ</button>
          <span>
            <button type="button" title="Hoàn tác" aria-label="Hoàn tác" onMouseDown={event => event.preventDefault()} onClick={() => run('undo')}><Turn /></button>
            <button type="button" title="Làm lại" aria-label="Làm lại" onMouseDown={event => event.preventDefault()} onClick={() => run('redo')}><Turn redo /></button>
            {/* Thanh này luôn nằm trên màn hình khi cuộn bài dài, nên nút lưu ở đây lúc nào cũng bấm được. */}
            <Button size={32} loading={pending} disabled={!dirty || restoring} onClick={save}>Lưu</Button>
          </span>
        </div>
        {link !== null && <div className={styles.link}>
          <TextInput type="url" aria-label="Địa chỉ liên kết" value={link} autoFocus onChange={event => setLink(event.target.value)}
            onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); insertLink() } else if (event.key === 'Escape') setLink(null) }} />
          <Button size={32} onClick={insertLink}>Chèn</Button>
          <Button size={32} variant="secondary" onClick={() => setLink(null)}>Thôi</Button>
        </div>}
        {error && <Notice tone="error">{error}</Notice>}
        </div>
        <article ref={body} lang={locale} className={styles.body} contentEditable suppressContentEditableWarning role="textbox" aria-multiline aria-label="Nội dung bài"
          onInput={touch}
          onPaste={event => {
            // Dán chữ thường để không kéo theo định dạng lạ từ Word hay trang web khác. Mỗi dòng thành một đoạn.
            event.preventDefault()
            const lines = event.clipboardData.getData('text/plain').split(/\r?\n/).map(line => line.trim()).filter(Boolean)
            if (lines.length > 1) document.execCommand('insertHTML', false, lines.map(line => `<p>${escape(line)}</p>`).join(''))
            else if (lines[0]) document.execCommand('insertText', false, lines[0])
            touch()
          }} />
        <p className={styles.note}>{number(words)} từ · Ảnh trong bài không hiện ở đây. Ảnh được ghép theo đề mục khi xem và khi gửi bài; sửa ảnh ở mục Biên tập.</p>
      </Card>
    </div>
    <aside className="stack">
      <Card className={detail.info + ' ' + styles.side} title="Thông tin SEO">
        {meta.map(([name, label, max, hint]) => <Field key={name} label={label} hint={hint} counter={`${number(fields[name].length)}/${number(max)}`}>
          <Textarea rows={name === 'description' ? 4 : 2} value={fields[name]} maxLength={max} onChange={set(name)} />
        </Field>)}
        <Field label="Đường dẫn (slug)" hint="Chữ không dấu, nối bằng gạch ngang. Bài đã đăng mà đổi đường dẫn thì địa chỉ cũ có thể không mở được.">
          <TextInput value={fields.slug} maxLength={220} onChange={set('slug')} />
        </Field>
        <Field label="Từ khóa liên quan" hint="Cách nhau bằng dấu phẩy.">
          <Textarea rows={3} value={fields.keywords} onChange={set('keywords')} />
        </Field>
      </Card>
      <Card className={styles.save}>
        <Button size={40} loading={pending} disabled={!dirty || restoring} onClick={save}>Lưu thay đổi</Button>
        {dirty ? <Button variant="secondary" size={40} disabled={pending}
          onClick={() => { if (window.confirm('Bỏ các thay đổi chưa lưu?')) { setDirty(false); router.push(path) } }}>Bỏ thay đổi</Button>
          : <ButtonLink variant="secondary" size={40} href={path}>Quay lại bài</ButtonLink>}
        <p>Lưu không gọi AI và không trừ hạn mức. Điểm SEO được chấm lại theo bài đã sửa.</p>
      </Card>
      {revisions.length > 0 && <Card className={styles.history} title={`Các bản trước · ${revisions.length}`}>
        <p>Mỗi lần lưu giữ lại bản trước đó. Khôi phục cũng giữ bản đang có, nên quay lại được.</p>
        <ul>{revisions.map(item => <li key={item.id}>
          <div><strong>{item.original ? 'Bản AI viết' : 'Bản trước lần sửa'}</strong>
            <span>Thay lúc {stamp(item.replacedAt)}{item.replacedBy && ' · ' + item.replacedBy} · {number(item.words)} từ</span></div>
          <Button size={32} variant="secondary" disabled={dirty || pending || restoring} title={dirty ? 'Lưu hoặc bỏ thay đổi đang gõ trước khi khôi phục' : undefined}
            onClick={() => restore(async () => {
              try {
                const result = await restoreArticle(jobId, item.id)
                if (result.error) { setError(result.error); return }
                router.push(path)
                router.refresh()
              } catch { setError('Chưa nhận được xác nhận. Tải lại trang để kiểm tra.') }
            })}>Khôi phục</Button>
        </li>)}</ul>
      </Card>}
    </aside>
  </div>
}
