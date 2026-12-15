import 'server-only'
import { listProviders, runtimeSettings } from '@crm/core'
import { requirePage } from './session'
import { runtime } from './runtime'

export async function workerData() {
  await requirePage('workers')
  const { db } = await runtime()
  const now = new Date()
  const expired = db.selectFrom('jobs').where('status', '=', 'writing').where('lease_expires_at', '<=', now)
  const overdue = db.selectFrom('jobs').where('status', 'in', ['scheduled', 'queued']).where('scheduled_at', '<', now)
  const [
    settings, providers, signals, writing, waiting, sending, pending, recovery, recoveryCount,
    late, lateCount,
  ] = await Promise.all([
    runtimeSettings(db), listProviders(db),
    db.selectFrom('worker_heartbeats').select(['id', 'worker_role', 'concurrency', 'active_tasks', 'heartbeat_at'])
      .where('expires_at', '>', now).where('accepting_work', '=', 1).where('worker_role', 'in', ['writer', 'webhook'])
      .orderBy('heartbeat_at', 'desc').execute(),
    db.selectFrom('jobs').select(['provider_code', 'key_mode']).select(eb => eb.fn.countAll().as('n'))
      .where('status', '=', 'writing').where('lease_expires_at', '>', now).groupBy(['provider_code', 'key_mode']).execute(),
    db.selectFrom('jobs').select(['provider_code', 'key_mode']).select(eb => eb.fn.countAll().as('n'))
      .where('status', 'in', ['queued', 'scheduled']).where('available_at', '<=', now).groupBy(['provider_code', 'key_mode']).execute(),
    db.selectFrom('deliveries').select(eb => eb.fn.countAll().as('n')).where('status', '=', 'sending')
      .where('lease_expires_at', '>', now).executeTakeFirstOrThrow(),
    db.selectFrom('deliveries').select(eb => eb.fn.countAll().as('n')).where('status', '=', 'pending')
      .where('next_attempt_at', '<=', now).executeTakeFirstOrThrow(),
    expired.select(['id', 'keyword', 'writing_stage', 'lease_expires_at']).orderBy('lease_expires_at').limit(5).execute(),
    expired.select(eb => eb.fn.countAll().as('n')).executeTakeFirstOrThrow(),
    overdue.select(['id', 'keyword', 'scheduled_at']).orderBy('scheduled_at').limit(5).execute(),
    overdue.select(eb => eb.fn.countAll().as('n')).executeTakeFirstOrThrow(),
  ])
  // apps/worker nhận cả hai loại việc trong cùng vòng lặp, chỉ ghi nhịp writer.
  // active_tasks của dòng này chỉ đếm việc viết. Không gán số lượt giao cho từng tiến trình.
  const writers = signals.filter(row => row.worker_role === 'writer')
  const webhooks = signals.filter(row => row.worker_role === 'webhook')
  const senders = webhooks.length ? webhooks : writers
  const count = (rows: typeof writing, code?: string) => rows.reduce((sum, row) =>
    sum + (code === undefined || (row.key_mode === 'service' && row.provider_code === code) ? Number(row.n) : 0), 0)
  return {
    now,
    writing: { workers: writers, shared: false, limit: settings.writerConcurrency, running: count(writing), waiting: count(waiting) },
    sending: { workers: senders, shared: !webhooks.length, limit: settings.deliveryConcurrency, running: Number(sending.n), waiting: Number(pending.n) },
    queue: providers.filter(provider => provider.purpose === 'text').map(provider => ({
      name: provider.name, code: provider.code, status: provider.status, limit: provider.limits.maxConcurrency,
      running: count(writing, provider.code), waiting: count(waiting, provider.code),
    })),
    recovery, recoveryCount: Number(recoveryCount.n), late, lateCount: Number(lateCount.n),
  }
}

export type WorkerData = Awaited<ReturnType<typeof workerData>>
