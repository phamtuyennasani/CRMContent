import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('providers')

export default async function Page() {
  await requirePage('providers')
  return <Pending title="Nhà cung cấp API" />
}
