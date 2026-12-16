'use client'

import { useState, type ReactNode } from 'react'
import type { readKeywordSettings } from '@crm/core'
import { Card, Checkbox, Field, Notice, Select, Switch, TextInput } from '@/components/ui'
import { SettingsForm, countChanges } from '../settings-form'
import grid from '../settings.module.css'
import styles from './keywords.module.css'
import { useAppRouter } from '@/components/shell/navigation'

export function UsageScope({ customers, selected }: { customers: { id: string, name: string }[], selected: string }) {
  const router = useAppRouter()
  return <div className={styles.scope}>
    <Select aria-label="Mức sử dụng theo khách hàng" value={selected}
      onChange={e => router.replace('/cai-dat/tu-khoa' + (e.target.value ? '?customer=' + e.target.value : ''), { scroll: false })}>
      <option value="">Tất cả khách hàng</option>
      {customers.map(c => <option value={c.id} key={c.id}>{c.name}</option>)}
    </Select>
  </div>
}

const limits = [
  ['dailyLimit', 'Hạn mức ngày', 'lượt', 1000], ['monthlyLimit', 'Hạn mức tháng', 'lượt', 25000],
  ['cacheDays', 'Dùng lại kết quả', 'ngày', 30], ['maxAiCostVnd', 'Trần phí AI mỗi lượt', '₫', 10000000],
] as const

export function KeywordSettingsForm({ view, children }: { view: Awaited<ReturnType<typeof readKeywordSettings>>, children: ReactNode }) {
  const saved = { ...view.values, apiKey: '', clearKey: false }
  const [draft, setDraft] = useState(saved)
  const { apiKey, clearKey, ...values } = draft
  const pro = values.source === 'subscription'
  return <SettingsForm count={countChanges(saved, draft)} onUndo={() => setDraft(saved)}
    change={{ tab: 'keywords', input: { revision: view.revision, apiKey, clearKey, values } }}>
    {view.invalid && <Notice tone="warning">Cấu hình đã lưu không hợp lệ. Hãy kiểm tra và lưu lại trước khi sử dụng.</Notice>}
    <Card title="Phân tích từ khóa" description="Gợi ý từ khóa và số liệu tìm kiếm từ Keyword Tool."
      actions={<><span className={styles.toggle}>{values.enabled ? 'Bật' : 'Tắt'}</span>
        <Switch aria-label="Bật phân tích từ khóa" checked={values.enabled}
          onChange={e => setDraft({ ...draft, enabled: e.target.checked })} /></>}>
      <div className="stack">
        <fieldset className={styles.sources}>
          <legend>Nguồn dữ liệu</legend>
          <div className={grid.two}>
            {(['free', 'subscription'] as const).map(source => <label key={source}>
              <input type="radio" className="visually-hidden" name="source" value={source} checked={values.source === source}
                onChange={() => setDraft({ ...draft, source, apiKey: '', clearKey: false })} />
              <strong>{source === 'free' ? 'Miễn phí' : 'Pro'}</strong>
              {source === 'free' ? 'Gợi ý từ khóa và câu hỏi. Phần lớn không có số liệu tìm kiếm.'
                : 'Có thêm lượt tìm kiếm, xu hướng, giá thầu và mức cạnh tranh. Cần API key.'}
            </label>)}
          </div>
        </fieldset>
        {pro && <div className={grid.two}>
          <Field label="API key nguồn Pro" hint={view.keySet ? 'Để trống để giữ khóa đã lưu.' : 'Không hiện lại sau khi lưu.'}>
            <TextInput type="password" autoComplete="new-password" placeholder={view.keySet ? '••••••••••' : 'Nhập API key Keyword Tool'}
              required={values.enabled && !view.keySet} value={apiKey} maxLength={1000}
              onChange={e => setDraft({ ...draft, apiKey: e.target.value })} />
          </Field>
        </div>}
        {!pro && view.keySet && <Checkbox checked={clearKey} onChange={e => setDraft({ ...draft, clearKey: e.target.checked })}>
          Xóa API key Pro đã lưu</Checkbox>}
      </div>
    </Card>
    <Card title="Giới hạn sử dụng" description="Hạn mức áp dụng riêng cho mỗi khách hàng trên tất cả website. Lượt không có gợi ý được hoàn lại.">
      <div className={grid.four}>
        {limits.map(([field, label, unit, max]) => <Field key={field} label={label}
          hint={field === 'cacheDays' ? 'Cùng yêu cầu sẽ dùng lại kết quả hoàn tất và không trừ thêm lượt.' : undefined}
          className={values[field] === saved[field] ? '' : grid.changed}>
          <TextInput type="number" required min={1} max={max} step={1} value={values[field] || ''} suffix={unit}
            onChange={e => setDraft({ ...draft, [field]: Number(e.target.value) })} />
        </Field>)}
      </div>
    </Card>
    {children}
  </SettingsForm>
}
