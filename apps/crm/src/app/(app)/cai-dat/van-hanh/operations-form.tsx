'use client'

import { useState } from 'react'
import type { Operations, RuntimeView } from '@crm/core'
import { Badge, Card, Checkbox, Field, Notice, Switch, TextInput } from '@/components/ui'
import { countChanges, SettingsForm } from '../settings-form'
import { editable, IntegerField } from '../runtime-fields'
import styles from '../settings.module.css'

function rateText(value: string) {
  if (!value) return ''
  const [whole, decimals] = value.split(',')
  return Number(whole).toLocaleString('vi-VN') + (decimals ? ',' + decimals : '')
}

const engines = [
  ['tavily', 'Tavily', 'Công cụ tìm kiếm dành cho AI, trả trích đoạn gọn. Cần API key từ tavily.com.'],
  ['brave', 'Brave Search', 'Chỉ mục web riêng của Brave. Cần API key từ api-dashboard.search.brave.com.'],
  ['duckduckgo', 'DuckDuckGo', 'Miễn phí, không cần key, nhưng thường chặn truy cập tự động nên hay không có nguồn.'],
] as const
type KeyName = 'tavily' | 'brave'
const noKeys = { tavily: '', brave: '', clear: [] as KeyName[] }

export function OperationsForm({ view }: { view: RuntimeView }) {
  const saved = editable(view.operations)
  const [keys, setKeys] = useState(noKeys)
  if (saved.usdToVnd) saved.usdToVnd = saved.usdToVnd.replace('.', ',')
  const [draft, setDraft] = useState(saved)
  const [editingRate, setEditingRate] = useState(false)
  const rate = draft.usdToVnd ?? ''
  // Dấu chấm tách hàng nghìn, dấu phẩy tách phần thập phân.
  const ungrouped = rate.replaceAll('.', '')
  const validRate = !rate || (/^(?:\d{1,9}|\d{1,3}(?:\.\d{3}){1,2})(?:,\d{1,6})?$/.test(rate)
    && Number(ungrouped.replace(',', '.')) > 0)
  const rateError = 'Nhập tỷ giá dương, tối đa 9 chữ số nguyên và 6 chữ số sau dấu phẩy.'
  const values = saved.usdToVnd !== undefined && validRate ? { ...draft, usdToVnd: ungrouped } : draft
  const changed = values.usdToVnd !== saved.usdToVnd
  const keyChanges = (keys.tavily ? 1 : 0) + (keys.brave ? 1 : 0) + keys.clear.length
  const hasKey = (name: KeyName) => Boolean(keys[name]) || (view.researchKeys[name] && !keys.clear.includes(name))
  const provider = draft.researchProvider
  const missing = draft.researchEnabled && provider !== 'duckduckgo' && !hasKey(provider as KeyName)
  const backup = provider === 'tavily' ? 'brave' : provider === 'brave' ? 'tavily' : null

  function field(name: Exclude<keyof Operations, 'researchEnabled' | 'researchProvider'>, label: string, unit: string, disabled = false) {
    return <IntegerField name={name} label={label} unit={unit} view={view} value={draft[name]}
      disabled={disabled} onChange={value => setDraft({ ...draft, [name]: value })} />
  }

  return (
    <SettingsForm count={countChanges(saved, values) + keyChanges}
      change={{ tab: 'operations', input: { revision: view.revision, values, researchKeys: keys } }}
      onUndo={() => { setDraft(saved); setKeys(noKeys) }} onDefaults={() => setDraft({ ...draft, ...editable(view.defaults.operations) })}>
      {saved.usdToVnd !== undefined && (
        <Card title="Tỷ giá" description="Đổi giá USD sang VND khi nhập bảng giá.">
          <div className={styles.three}>
            <Field label="USD sang VND" className={changed ? styles.changed : ''} error={!validRate && rateError}
              hint={changed ? (
                <span className={styles.previous}>Đã sửa, chưa lưu · trước đó {rateText(saved.usdToVnd) || 'chưa nhập'}</span>
              ) : editingRate && 'Nhập số dương, tối đa 6 chữ số sau dấu phẩy.'}>
              <TextInput name="usdToVnd" inputMode="decimal" suffix="₫ / USD" placeholder="Chưa nhập"
                value={editingRate || !validRate ? rate : rateText(ungrouped)}
                onFocus={() => setEditingRate(true)}
                onBlur={() => {
                  setEditingRate(false)
                  if (validRate && rate !== ungrouped) setDraft({ ...draft, usdToVnd: ungrouped })
                }}
                ref={input => { input?.setCustomValidity(validRate ? '' : rateError) }}
                onChange={event => setDraft({ ...draft, usdToVnd: event.target.value.trim() })} />
            </Field>
          </div>
        </Card>
      )}
      <Card title="Luồng và thử lại" description="Số việc chạy cùng lúc và cách hệ thống thử lại khi lỗi.">
        <div className={styles.three}>
          {field('writerConcurrency', 'Số luồng viết', 'luồng')}
          {field('deliveryConcurrency', 'Số luồng giao', 'luồng')}
          {field('writerMaxAttempts', 'Số lần thử viết', 'lần')}
          {field('webhookFailedMaxAttempts', 'Số lần báo lỗi', 'lần')}
          {field('webhookRetryMinutes', 'Khoảng chờ gửi lại', 'phút')}
          {field('queuePollSeconds', 'Chu kỳ kiểm tra hàng đợi', 'giây')}
        </div>
      </Card>
      <Card title="Thời gian chờ" description="Quá thời gian này thì tính là lỗi và thử lại.">
        <div className={styles.four}>
          {field('aiTimeoutSeconds', 'AI ngừng phản hồi', 'giây')}
          {field('outlineTimeoutSeconds', 'Lập dàn ý', 'giây')}
          {field('seoRepairTimeoutSeconds', 'Chỉnh SEO', 'giây')}
          {field('webhookTimeoutSeconds', 'Giao bài', 'giây')}
        </div>
      </Card>
      <Card title="Nghiên cứu" description="AI tìm nguồn trên web trước khi lập dàn ý."
        actions={<Switch name="researchEnabled" aria-label="Nghiên cứu" checked={draft.researchEnabled}
          onChange={event => setDraft({ ...draft, researchEnabled: event.target.checked })} />}>
        <div className={styles.research}>
          <fieldset className={styles.choices} disabled={!draft.researchEnabled}>
            <legend>Công cụ tìm kiếm</legend>
            <div className={styles.three}>
              {engines.map(([value, name, description]) => <label key={value}
                className={provider !== saved.researchProvider && provider === value ? styles.changed : undefined}>
                <input type="radio" className="visually-hidden" name="researchProvider" value={value} checked={provider === value}
                  onChange={() => setDraft({ ...draft, researchProvider: value })} />
                <strong>{name}{value !== 'duckduckgo' && (hasKey(value)
                  ? <Badge status="success">Có key</Badge> : <Badge>Chưa có key</Badge>)}</strong>
                {description}
              </label>)}
            </div>
          </fieldset>
          <div className={styles.two}>
            {(['tavily', 'brave'] as const).map(name => {
              const label = name === 'tavily' ? 'Tavily' : 'Brave Search'
              const stored = view.researchKeys[name]
              const clearing = keys.clear.includes(name)
              return <Field key={name} label={`API key ${label}`} className={keys[name] || clearing ? styles.changed : ''}
                hint={clearing ? 'Khóa đã lưu sẽ bị xóa khi lưu thay đổi.' : stored ? 'Đã lưu khóa. Để trống để giữ khóa cũ, nhập khóa mới để thay.'
                  : 'Khóa được mã hóa và không hiện lại sau khi lưu.'}
                action={stored && <Checkbox checked={clearing} disabled={!!keys[name]}
                  onChange={event => setKeys({ ...keys, clear: event.target.checked ? [...keys.clear, name] : keys.clear.filter(item => item !== name) })}>
                  Xóa khóa</Checkbox>}>
                <TextInput type="password" autoComplete="new-password" maxLength={500} value={keys[name]}
                  placeholder={stored && !clearing ? '••••••••••••' : name === 'tavily' ? 'tvly-…' : 'Nhập API key Brave Search'}
                  onChange={event => setKeys({ ...keys, [name]: event.target.value.trim(), clear: keys.clear.filter(item => item !== name) })} />
              </Field>
            })}
          </div>
          {missing ? <Notice tone="warning">
            {provider === 'tavily' ? 'Tavily' : 'Brave Search'} chưa có API key.
            {backup && hasKey(backup) ? ` Bài sẽ tìm bằng ${backup === 'tavily' ? 'Tavily' : 'Brave Search'} cho tới khi nhập key.` : ' Bài sẽ tìm bằng DuckDuckGo và có thể không có nguồn.'}
          </Notice> : draft.researchEnabled && <p className={styles.engineHint}>
            {provider === 'duckduckgo' ? 'DuckDuckGo không cần key nhưng có thể chặn lượt tìm, khi đó bài viết tiếp mà không có nguồn.'
              : backup && hasKey(backup) ? `Nếu ${provider === 'tavily' ? 'Tavily' : 'Brave Search'} lỗi hoặc hết lượt, hệ thống tự tìm bằng ${backup === 'tavily' ? 'Tavily' : 'Brave Search'}.`
              : `Nhập thêm key ${backup === 'tavily' ? 'Tavily' : 'Brave Search'} để dự phòng khi công cụ chính lỗi hoặc hết lượt.`}
          </p>}
          <div className={styles.three}>
            {field('researchTimeoutSeconds', 'Thời gian chờ', 'giây', !draft.researchEnabled)}
            {field('researchMaxResults', 'Số kết quả', 'nguồn', !draft.researchEnabled)}
          </div>
        </div>
      </Card>
    </SettingsForm>
  )
}
