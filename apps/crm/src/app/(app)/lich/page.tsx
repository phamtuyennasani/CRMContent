import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('calendar')

export default async function Page() {
  await requirePage('calendar')
  return <Pending title="Lịch" />
}
