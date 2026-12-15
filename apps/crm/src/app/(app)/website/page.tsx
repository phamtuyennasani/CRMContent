import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('websites')

export default async function Page() {
  await requirePage('websites')
  return <Pending title="Website" />
}
