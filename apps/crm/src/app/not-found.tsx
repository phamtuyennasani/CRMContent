import { ButtonLink, EmptyState } from '@/components/ui'
import { Home } from '@/components/icons'

export default function NotFound() {
  return (
    <main className="not-found">
      <EmptyState variant="error" title="Không tìm thấy trang"
        description="Trang không tồn tại hoặc không có trong CRM này."
        actions={<ButtonLink href="/" icon={<Home />}>Về trang chính</ButtonLink>} />
    </main>
  )
}
