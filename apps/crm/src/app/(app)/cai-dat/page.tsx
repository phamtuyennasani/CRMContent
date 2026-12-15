import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('settings')

export default async function Page() {
  await requirePage('settings')
  return <Pending title="Cài đặt" />
}
