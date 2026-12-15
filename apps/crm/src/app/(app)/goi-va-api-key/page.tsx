import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('plan')

export default async function Page() {
  await requirePage('plan')
  return <Pending title="Gói & API key" />
}
