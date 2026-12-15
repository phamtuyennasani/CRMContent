import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('workers')

export default async function Page() {
  await requirePage('workers')
  return <Pending title="Worker" />
}
