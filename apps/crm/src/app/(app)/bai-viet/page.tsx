import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('articles')

export default async function Page() {
  await requirePage('articles')
  return <Pending title="Bài viết" note="Danh sách bài, form viết bài và chi tiết bài sẽ làm sau khi có thiết kế." />
}
