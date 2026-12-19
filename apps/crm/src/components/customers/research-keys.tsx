'use client'

import { useState, useTransition } from 'react'
import { Save } from '@/components/icons'
import { Button, Card, Field, Notice, PasswordInput, StatusBadge } from '@/components/ui'
import { researchKeysAction } from '@/app/(app)/goi-va-api-key/actions'
import styles from '@/app/(app)/goi-va-api-key/plan.module.css'

type Name = 'tavily' | 'brave'
const engines: [Name, string, string][] = [
  ['tavily', 'Tavily', 'Lấy key ở tavily.com'],
  ['brave', 'Brave Search', 'Lấy key ở api-dashboard.search.brave.com'],
]

/** "API tìm kiếm" của khách: key Tavily/Brave riêng cho "Dùng dữ liệu tìm kiếm web". Key không hiện lại sau khi lưu. */
export function ResearchKeys({ keys, companyAllowed, enabled }: { keys: Record<Name, boolean>, companyAllowed: boolean, enabled: boolean }) {
  const [values, setValues] = useState({ tavily: '', brave: '' })
  const [message, setMessage] = useState<{ tone: 'error' | 'info', text: string } | null>(null)
  const [pending, start] = useTransition()
  function save(input: Partial<Record<Name, string>> & { clear?: Name[] }) {
    setMessage(null)
    start(async () => {
      const result: { error?: string } = await researchKeysAction(input)
      if (result.error) setMessage({ tone: 'error', text: result.error })
      else {
        setValues({ tavily: '', brave: '' })
        setMessage({ tone: 'info', text: input.clear ? 'Đã xóa key.' : 'Đã lưu key tìm kiếm.' })
      }
    })
  }
  const status = keys.tavily || keys.brave ? 'Dùng key tìm kiếm riêng của bạn.'
    : companyAllowed ? 'Đang dùng API tìm kiếm của công ty.' : 'Chưa có API tìm kiếm: biên tập viên không bật được "Dùng dữ liệu tìm kiếm web".'
  return <Card className={styles.key}>
    <header>
      <div><h3>API tìm kiếm</h3><p>{enabled ? status : 'Công ty đang tắt nghiên cứu web.'}</p></div>
    </header>
    <form className={styles.research} onSubmit={event => { event.preventDefault(); save(values) }}>
      {engines.map(([name, label, hint]) => <Field key={name} label={label} hint={hint}
        action={keys[name] ? <span className={styles.stored}><StatusBadge status="success">Đã lưu</StatusBadge>
          <Button variant="ghost" size={32} disabled={pending} onClick={() => save({ clear: [name] })}>Xóa</Button></span> : undefined}>
        <PasswordInput name={name} autoComplete="off" value={values[name]} placeholder={keys[name] ? 'Nhập key mới để thay' : 'Dán API key'}
          onChange={event => setValues(current => ({ ...current, [name]: event.target.value }))} />
      </Field>)}
      {message && <Notice tone={message.tone}>{message.text}</Notice>}
      <div className={styles.actions}>
        <Button icon={<Save />} type="submit" size={32} loading={pending} disabled={!values.tavily && !values.brave}>Lưu key tìm kiếm</Button>
      </div>
    </form>
  </Card>
}
