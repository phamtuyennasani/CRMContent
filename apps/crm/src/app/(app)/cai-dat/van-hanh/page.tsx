import { runtimeView } from '@/server/settings'
import { OperationsForm } from './operations-form'

export default async function OperationsPage() {
  const view = await runtimeView()
  return <OperationsForm view={view} key={view.revision} />
}
