import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('pricing')

export default async function Page() {
  await requirePage('pricing')
  return <Pending title="Bảng giá" />
}
