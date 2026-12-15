import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('customers')

export default async function Page() {
  await requirePage('customers')
  return <Pending title="Khách hàng" />
}
