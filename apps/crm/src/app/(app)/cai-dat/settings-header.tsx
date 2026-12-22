'use client'

import { usePathname } from 'next/navigation'
import { routes, type CrmMode } from '@crm/core/mode'
import { Button, ButtonLink, PageHeader, Tabs, Topbar } from '@/components/ui'
import { dateTime } from '@/components/settings/format'
import styles from './settings.module.css'

const operations = { label: 'Vận hành', href: '/cai-dat/van-hanh', section: 'runtime' }
const retention = { label: 'Lưu trữ dữ liệu', href: '/cai-dat/luu-tru', section: 'runtime' }
const smtp = { label: 'Email / SMTP', href: '/cai-dat/email', section: 'smtp' }
const notifications = { label: 'Thông báo', href: '/cai-dat/thong-bao', section: 'notifications' }
const keywords = { label: 'Từ khóa', href: '/cai-dat/tu-khoa', section: 'keywords' }
const devices = { label: 'Thiết bị tin cậy', href: '/cai-dat/thiet-bi', section: '' }
const tabs = [operations, retention, smtp, notifications, keywords, devices]

export function SettingsHeader({ mode, dates }: { mode: CrmMode, dates: Record<string, Date> }) {
  const path = usePathname()
  const current = tabs.find(tab => tab.href === path)
  if (!current) return null
  const updated = dates[current.section]
  const hasDefaults = current.section === 'runtime'
  return (
    <>
      <Topbar items={[
        { label: 'Bàn biên tập', href: '/' }, { label: 'Cài đặt', href: routes.settings }, { label: current.label },
      ]} actions={updated && (
        <span className={styles.stamp}>Lưu gần nhất {dateTime(updated)}</span>
      )} />
      <PageHeader title="Cài đặt" description="Mỗi lần lưu cần nhập lại mật khẩu để xác nhận."
        actions={hasDefaults ? <Button type="reset" form="runtime" variant="secondary">Điền mặc định</Button>
          : current === keywords && (
            <ButtonLink variant="secondary" href="/tu-khoa">Phân tích từ khóa</ButtonLink>
          )} />
      <div className={styles.tabs}>
        {/* Cùng thứ tự với Figma. Từ khóa chỉ có ở chế độ công ty. */}
        <Tabs label="Cài đặt" items={mode === 'company' ? tabs : tabs.filter(tab => tab !== keywords)} current={path} />
      </div>
    </>
  )
}
