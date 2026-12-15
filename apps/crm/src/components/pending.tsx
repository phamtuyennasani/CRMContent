import { EmptyState, PageHeader } from '@/components/ui'
import { PageTopbar } from '@/components/shell/page-topbar'

export function Pending({ title, note }: { title: string, note?: string }) {
  return (
    <>
      <PageTopbar title={title} />
      <PageHeader title={title} />
      <EmptyState title="Màn hình này chưa được xây dựng." description={note} icon={null} />
    </>
  )
}
