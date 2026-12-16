'use client'

import { useEffect, useState } from 'react'
import type { RetentionImpact, RuntimeView } from '@crm/core'
import { Button, Card, Field, Select, StatTile } from '@/components/ui'
import { dateTime, number } from '@/components/settings/format'
import { previewCleanup } from '../actions'
import { editable, IntegerField } from '../runtime-fields'
import { countChanges, SettingsForm } from '../settings-form'
import styles from '../settings.module.css'

function Impact({ articles, deliveries }: { articles: number, deliveries: number }) {
  const [impact, setImpact] = useState<RetentionImpact | null>()
  useEffect(() => {
    let active = true
    const timer = window.setTimeout(async () => {
      try {
        const result = await previewCleanup(articles, deliveries)
        if (active) setImpact(result)
      } catch {
        if (active) setImpact(null)
      }
    }, 350)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [articles, deliveries])

  const counts = impact && [
    impact.articles > 0 && `${number(impact.articles)} bài viết`,
    impact.deliveries > 0 && `${number(impact.deliveries)} lượt giao`,
  ].filter(Boolean).join(' · ')
  return (
    <StatTile label="Nếu lưu thay đổi"
      value={counts ? <span className={styles.danger}>{counts}</span>
        : impact ? 'Không có dữ liệu cần xóa' : impact === null ? 'Chưa tính được' : 'Đang tính…'}
      description={counts ? 'đang đủ điều kiện xóa, gồm lịch sử giao xóa theo bài' : undefined} />
  )
}

function intervalLabel(minutes: number) {
  if (minutes === 1440) return 'Hằng ngày'
  if (minutes === 60) return 'Hằng giờ'
  return minutes % 60 === 0 ? `Mỗi ${minutes / 60} giờ` : `Mỗi ${number(minutes)} phút`
}

export function RetentionForm({ view, schedule }: { view: RuntimeView, schedule: { next: Date | null, last: Date | null } }) {
  const { next, last } = schedule
  const saved = editable(view.retention)
  const [draft, setDraft] = useState(saved)
  const [custom, setCustom] = useState(false)
  const count = countChanges(saved, draft)
  const enabled = view.retention.articleRetentionDays > 0 || view.retention.deliveryRetentionDays > 0
  const intervals = [...new Set([5, 15, 30, 60, 120, 360, 720, 1440, view.retention.cleanupIntervalMinutes,
    view.defaults.retention.cleanupIntervalMinutes])].sort((a, b) => a - b)
  const interval = draft.cleanupIntervalMinutes
  const articles = Number(draft.articleRetentionDays)
  const deliveries = Number(draft.deliveryRetentionDays)
  const validDays = (['articleRetentionDays', 'deliveryRetentionDays'] as const).every(key =>
    /^\d+$/.test(draft[key]) && Number(draft[key]) <= view.limits[key].max)
  const shorter = (days: number, old: number) => validDays && days > 0 && (!old || days < old)
  const shortened = [
    shorter(articles, view.retention.articleRetentionDays) && 'bài viết',
    shorter(deliveries, view.retention.deliveryRetentionDays) && 'lịch sử giao',
  ].filter(Boolean)

  function days(name: 'articleRetentionDays' | 'deliveryRetentionDays', subject: string, hint?: string) {
    const old = view.retention[name]
    const value = Number(draft[name])
    return (
      <IntegerField name={name} label={`Lưu ${subject}`} unit="ngày" view={view} value={draft[name]}
        onChange={value => setDraft({ ...draft, [name]: value })}
        hint={shorter(value, old) ? (
          <span className={styles.warning}>
            {old ? `Rút ngắn từ ${number(old)} ngày. ` : 'Bật tự xóa. '}
            {subject === 'bài viết' ? 'Bài viết' : 'Lịch sử giao'} cũ hơn {number(value)} ngày sẽ bị xóa vĩnh viễn.
          </span>
        ) : hint} />
    )
  }

  return (
    <SettingsForm count={count} change={{ tab: 'retention', input: { revision: view.revision, values: draft } }}
      summary={shortened.length && shortened.length === count
        ? `Có ${number(count)} thay đổi chưa lưu: rút ngắn thời gian lưu ${shortened.join(' và ')}.` : undefined}
      onUndo={() => {
        setDraft(saved)
        setCustom(false)
      }}
      onDefaults={() => {
        setDraft(editable(view.defaults.retention))
        setCustom(false)
      }}>
      <Card title="Thời gian lưu"
        description="Nhập 0 để tắt dọn theo thời hạn tương ứng. Khi xóa bài, CRM luôn xóa lịch sử giao của bài đó.">
        <div className={styles.three}>
          {days('articleRetentionDays', 'bài viết', 'Xóa nội dung, liên kết ảnh, dàn ý và lịch sử giao của bài. Tệp ảnh trên đĩa vẫn được giữ.')}
          {days('deliveryRetentionDays', 'lịch sử giao', 'Áp dụng cho bài còn lưu. Xóa lịch sử không cho phép gửi trùng bài.')}
          {custom ? (
            <IntegerField name="cleanupIntervalMinutes" view={view} value={interval} label="Chu kỳ dọn" unit="phút"
              hint="Giờ Việt Nam."
              onChange={value => setDraft({ ...draft, cleanupIntervalMinutes: value })}
              action={<Button size={32} variant="ghost" onClick={() => {
                setDraft({ ...draft, cleanupIntervalMinutes: saved.cleanupIntervalMinutes })
                setCustom(false)
              }}>Chọn lại</Button>} />
          ) : (
            <Field label="Chu kỳ dọn" hint="Giờ Việt Nam."
              className={interval !== saved.cleanupIntervalMinutes ? styles.changed : ''}>
              <Select name="cleanupIntervalMinutes" value={interval} onChange={event => {
                if (event.target.value === 'custom') setCustom(true)
                else setDraft({ ...draft, cleanupIntervalMinutes: event.target.value })
              }}>
                {intervals.map(value => <option key={value} value={value}>{intervalLabel(value)}</option>)}
                <option value="custom">Tùy chỉnh theo phút…</option>
              </Select>
            </Field>
          )}
        </div>
      </Card>
      <Card title="Dọn dữ liệu" description="Chỉ xóa dữ liệu trong CRM. Bài đã đăng trên website không bị ảnh hưởng.">
        <div className={`${styles.three} ${styles.tiles}`} aria-live="polite">
          <StatTile label="Lần dọn gần nhất" value={last ? dateTime(last) : 'Chưa dọn lần nào'} />
          <StatTile label="Lần dọn tới" value={!enabled ? 'Đã tắt tự xóa' : next ? dateTime(next) : 'Chưa lên lịch'}
            description="Theo cài đặt đang lưu" />
          {count > 0 && validDays && (
            <Impact key={`${articles}-${deliveries}`} articles={articles} deliveries={deliveries} />
          )}
        </div>
      </Card>
    </SettingsForm>
  )
}
