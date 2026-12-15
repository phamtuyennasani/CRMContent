import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('deliveries')

export default async function Page() {
  await requirePage('deliveries')
  return <Pending title="Giao bài" />
}
