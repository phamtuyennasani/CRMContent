import type { ReactNode } from 'react'
import { Alert, AlertCircle, Check, Clock, Minus, Warning, Warning16 } from '@/components/icons'

export type Status = 'wait' | 'running' | 'success' | 'error' | 'neutral' | 'attention'

type BadgeProps = {
  status?: Status
  icon?: ReactNode
  children: ReactNode
  className?: string
}

export function Badge({ status = 'neutral', icon, children, className = '' }: BadgeProps) {
  return <span className={`badge badge-${status} ${className}`}>{icon}{children}</span>
}

const symbols = {
  wait: <Clock />,
  running: <span aria-hidden="true" className="pulse-dot" />,
  success: <Check />,
  error: <AlertCircle />,
  neutral: <Minus />,
  attention: <Warning />,
}

export function StatusBadge({ status, ...props }: BadgeProps & { status: Status }) {
  return <Badge status={status} icon={symbols[status]} {...props} />
}

type NoticeProps = {
  tone?: 'info' | 'warning' | 'error'
  icon?: ReactNode
  children: ReactNode
}

const noticeIcons = { info: null, warning: <Warning16 />, error: <Alert /> }

export function Notice({ tone = 'info', icon = noticeIcons[tone], children }: NoticeProps) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {icon}<div>{children}</div>
    </div>
  )
}

export function Meter({ used, held = 0, total, label = 'Hạn mức', compact = false, inverse = false }: {
  used: number
  held?: number
  total: number
  label?: string
  compact?: boolean
  inverse?: boolean
}) {
  const percent = (amount: number) => total > 0 ? Math.max(0, Math.min(100, amount / total * 100)) : 0
  const usedWidth = percent(used)
  const heldWidth = Math.min(percent(held), 100 - usedWidth)
  const format = (n: number) => n.toLocaleString('vi-VN')
  const detail = `Đã dùng ${format(used)}, đang giữ ${format(held)}, còn ${format(Math.max(0, total - used - held))}`
  return (
    <div className="meter" data-compact={compact || inverse} data-inverse={inverse}
      role="img" aria-label={`${label}. ${detail}`}>
      <span style={{ width: `${usedWidth}%` }} />
      {heldWidth > 0 && <span className="meter-held" style={{ width: `${heldWidth}%` }} />}
    </div>
  )
}

export function Avatar({ name, size = 34 }: { name: string, size?: number }) {
  const words = name.trim().split(/\s+/)
  const initials = (words.at(-1)?.[0] ?? '') + (words.length > 1 ? words[0]?.[0] ?? '' : '')
  return <span aria-hidden="true" className="avatar" style={{ width: size, height: size }}>{initials.toLocaleUpperCase('vi')}</span>
}
