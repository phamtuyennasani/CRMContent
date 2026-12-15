import { Pending } from '@/components/pending'
import { featureMetadata, requirePage } from '@/server/session'

export const generateMetadata = featureMetadata('keywords')

export default async function Page() {
  await requirePage('keywords')
  return <Pending title="Từ khóa" />
}
