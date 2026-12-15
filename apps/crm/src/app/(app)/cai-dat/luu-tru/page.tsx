import { cleanupSchedule, runtimeView } from '@/server/settings'
import { RetentionForm } from './retention-form'

export default async function RetentionPage() {
  const view = await runtimeView()
  const schedule = await cleanupSchedule(view.retention, view.retentionChangedAt)
  return <RetentionForm key={view.revision} view={view} schedule={schedule} />
}
