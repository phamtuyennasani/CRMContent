'use client'

import { useRef } from 'react'
import type { SiteOverlaySettings } from '@crm/core'
import { Button, Checkbox, Field, Select } from '@/components/ui'
import { Feedback, useMutation, type FieldErrors } from '@/components/customers/forms'
import { saveOverlayAction } from '@/app/(app)/website/actions'
import styles from '@/app/(app)/website/sites.module.css'

const maxBytes = 2 * 1024 * 1024
const kinds = {
  logo: {
    name: 'logo', accept: 'image/png,image/webp,image/jpeg', applied: 'đóng logo',
    hint: 'PNG nền trong suốt, WebP hoặc JPEG, tối đa 2 MB. CRM đóng logo ở góc trên bên trái ảnh.',
  },
  frame: {
    name: 'khung', accept: 'image/png,image/webp', applied: 'lồng khung',
    hint: 'PNG hoặc WebP tỉ lệ 16:9, từ 1024 × 576 px, vùng giữa trong suốt, tối đa 2 MB. Ảnh được co cho vừa vùng trong suốt.',
  },
} as const

// Báo tệp quá lớn ngay ở trình duyệt, trước khi gửi cả tệp lên máy chủ.
function prepare(data: FormData): FieldErrors {
  const errors: FieldErrors = {}
  for (const [field, kind] of Object.entries(kinds)) {
    const file = data.get(field)
    if (file instanceof File && file.size > maxBytes) errors[field] = `Tệp ${kind.name} tối đa 2 MB.`
  }
  return errors
}

function Asset({ field, preview, has, error }: { field: keyof typeof kinds, preview: string | null, has: boolean, error?: string | undefined }) {
  const kind = kinds[field]
  return <div className={styles.asset}>
    <div className={styles.sample}>
      {preview ? <img src={preview} alt={`Ảnh mẫu đã ${kind.applied}`} /> : <span>Chưa có {kind.name}</span>}
    </div>
    <Field label={has ? `Đổi ${kind.name}` : `Tải ${kind.name} lên`} hint={kind.hint} error={error}>
      <input type="file" name={field} accept={kind.accept} className={styles.file} />
    </Field>
    {has && <Checkbox name={`remove-${field}`}>Gỡ {kind.name} đang dùng</Checkbox>}
  </div>
}

const modes = <>
  <option value="none">Không đóng</option>
  <option value="logo">Đóng logo</option>
  <option value="frame">Lồng khung</option>
</>

export function OverlayForm({ siteId, settings, previews }: {
  siteId: string, settings: SiteOverlaySettings, previews: { logo: string | null, frame: string | null }
}) {
  const form = useRef<HTMLFormElement>(null)
  const { pending, result, errors, submit } = useMutation(saveOverlayAction.bind(null, siteId), () => {
    // Tệp và lựa chọn gỡ đã áp dụng: xóa khỏi form để lần lưu sau không gửi lại.
    form.current?.querySelectorAll<HTMLInputElement>('input[type=file]').forEach(input => { input.value = '' })
    form.current?.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(input => { input.checked = false })
  }, { prepare })
  return <form ref={form} className={styles.overlay} onSubmit={submit}>
    <div className={styles.assets}>
      <Asset field="logo" preview={previews.logo} has={settings.hasLogo} error={errors.logo} />
      <Asset field="frame" preview={previews.frame} has={settings.hasFrame} error={errors.frame} />
    </div>
    <div className={styles.modes}>
      <Field label="Ảnh đại diện"><Select name="cover" defaultValue={settings.cover}>{modes}</Select></Field>
      <Field label="Ảnh trong bài"><Select name="inline" defaultValue={settings.inline}>{modes}</Select></Field>
    </div>
    <Feedback result={result} />
    <footer><Button type="submit" loading={pending}>Lưu cài đặt ảnh</Button></footer>
  </form>
}
