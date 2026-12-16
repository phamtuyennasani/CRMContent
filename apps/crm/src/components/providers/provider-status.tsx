import type { ProviderStatus } from '@crm/core'
import { StatusBadge } from '@/components/ui'

export function ProviderBadge({ status }: { status: ProviderStatus }) {
  if (status === 'active') return <StatusBadge status="success">Hoạt động</StatusBadge>
  if (status === 'disabled') return <StatusBadge status="neutral">Đang tắt</StatusBadge>
  return <StatusBadge status="error">{status === 'key_error' ? 'Lỗi key' : 'Lỗi kết nối'}</StatusBadge>
}
