'use client'

import { useState } from 'react'
import type { Operations, RuntimeView } from '@crm/core'
import { Card, Field, Switch, TextInput } from '@/components/ui'
import { countChanges, SettingsForm } from '../settings-form'
import { editable, IntegerField } from '../runtime-fields'
import styles from '../settings.module.css'

function rateText(value: string) {
  if (!value) return ''
  const [whole, decimals] = value.split(',')
  return Number(whole).toLocaleString('vi-VN') + (decimals ? ',' + decimals : '')
}

export function OperationsForm({ view }: { view: RuntimeView }) {
  const saved = editable(view.operations)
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

  function field(name: Exclude<keyof Operations, 'researchEnabled'>, label: string, unit: string, disabled = false) {
    return <IntegerField name={name} label={label} unit={unit} view={view} value={draft[name]}
      disabled={disabled} onChange={value => setDraft({ ...draft, [name]: value })} />
  }

  return (
    <SettingsForm count={countChanges(saved, values)}
      change={{ tab: 'operations', input: { revision: view.revision, values } }}
      onUndo={() => setDraft(saved)} onDefaults={() => setDraft({ ...draft, ...editable(view.defaults.operations) })}>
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
        <div className={styles.three}>
          {field('researchTimeoutSeconds', 'Thời gian chờ', 'giây', !draft.researchEnabled)}
          {field('researchMaxResults', 'Số kết quả', 'nguồn', !draft.researchEnabled)}
        </div>
      </Card>
    </SettingsForm>
  )
}
