// Worker chạy liên tục: viết bài (kể cả nghiên cứu web và tạo ảnh), gửi bài về website qua webhook,
// tự gia hạn gói dịch vụ, gửi email nhắc khách và cảnh báo hệ thống, phục hồi việc bị treo, dọn dữ liệu hết hạn và dọn theo Cài đặt → Lưu trữ dữ liệu.
// Số luồng, chu kỳ kiểm tra hàng đợi và thời gian chờ lấy từ Cài đặt → Vận hành, đổi được khi đang chạy.
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  acquireLease, assertMode, claimDelivery, claimImage, claimJob, recoverExpiredImages, runImage, deleteExpired, duckDuckGoEndpoint, recoverExpiredDeliveries, runDelivery, type DeliveryContext,
  recoverKeywordAnalyses, renewSubscriptions, runKeywordOnce, checkProviders, checkWebsite, queueReminders, sendNotices, type NoticeContext, type Watch,
  ensureEncryptionContext, EnvError, loadEnvFile, parseEnv, recoverExpiredJobs, releaseLease, runJob, runScheduledRetention, runtimeSettings,
  SystemError, WriteError, type RuntimeSettings, type WriterContext,
} from '@crm/core'
import { createDatabase, sql } from '@crm/db'
import { pendingMigrations } from '@crm/db/migrate'

const cleanupEveryMs = 5 * 60_000
const modeCheckEveryMs = 30_000
const recoverEveryMs = 60_000
const imageConcurrency = 2
const settingsEveryMs = 5_000
const retentionCheckEveryMs = 60_000
const noticeEveryMs = 60_000
const reminderEveryMs = 10 * 60_000
/** Chờ bài đang viết tối đa chừng này khi dừng; bài chưa xong sẽ được worker sau viết tiếp khi hết lease. */
const shutdownWaitMs = 30_000
/** Đủ kết nối cho số luồng lớn nhất trong Cài đặt (50 viết, 20 giao) và việc định kỳ. Pool chỉ mở khi cần. */
const connectionLimit = 50 + 20 + 4

const log = (message: string, data?: Record<string, unknown>) =>
  console.log(JSON.stringify({ time: new Date().toISOString(), message, ...data }))

async function main() {
  loadEnvFile(resolve(import.meta.dirname, '..', '..', '..'))
  const env = parseEnv()
  const pending = await pendingMigrations(env.databaseUrl)
  if (pending.length) throw new SystemError('mode_missing', `Database còn thiếu migration ${pending.join(', ')}. Chạy "pnpm crm setup" trước.`)
  if (process.env.WRITER_CONCURRENCY?.trim()) log('Bỏ qua WRITER_CONCURRENCY: số luồng viết nay đặt ở Cài đặt → Vận hành')

  const db = createDatabase(env.databaseUrl, { connectionLimit })
  const ctx: WriterContext = {
    db, encryptionKey: env.encryptionKey, mediaDir: env.mediaDir, policy: { allowPrivate: env.aiAllowPrivateNetwork },
    research: { endpoint: duckDuckGoEndpoint },
  }
  const deliveryCtx: DeliveryContext = {
    db, encryptionKey: env.encryptionKey, publicUrl: env.publicUrl.origin, mediaDir: env.mediaDir,
    sitePolicy: { allowPrivate: env.siteAllowPrivateNetwork },
  }
  const workerId = randomUUID()
  const active = new Set<Promise<void>>()
  /** Webhook nhanh (tối đa 45 giây) nên chạy riêng, không chiếm chỗ của bài đang viết. */
  const sending = new Set<Promise<void>>()
  /** Tạo lại từng ảnh (bài đã xong): việc ngắn, chạy riêng tối đa vài ảnh một lúc. */
  const drawing = new Set<Promise<void>>()
  /** Lease của việc đang chạy, để trả lại ngay khi dừng worker (deploy, khởi động lại) thay vì chờ hết hạn. */
  const leases = { jobs: new Map<string, string>(), images: new Map<string, string>() }
  let keywordTask: Promise<void> | undefined
  let noticeTask: Promise<void> | undefined
  const noticeCtx: NoticeContext = { db, encryptionKey: env.encryptionKey, publicUrl: env.publicUrl.origin }
  const website: Watch = {}
  let nextReminder = 0
  /** Kiểm tra website và nhà cung cấp AI, xếp hàng email nhắc khách, rồi gửi. Lỗi ở đây không được làm dừng việc viết bài. */
  async function runNotices() {
    for (const [name, check] of [['website', () => checkWebsite(noticeCtx, website)], ['nhà cung cấp AI', () => checkProviders(noticeCtx)]] as const) {
      await check().catch((error: unknown) => console.error(`Lỗi khi kiểm tra ${name}`, error))
    }
    if (Date.now() >= nextReminder) {
      nextReminder = Date.now() + reminderEveryMs
      const queued = await queueReminders(noticeCtx, env.mode)
      if (queued) log('Đã xếp hàng email nhắc khách về gói', { queued })
    }
    const { sent, failed } = await sendNotices(noticeCtx)
    if (sent || failed) log('Đã gửi email thông báo', { sent, failed })
  }
  const controller = new AbortController()
  const stop = (signal: string) => { log('Đang dừng worker', { signal }); controller.abort() }
  process.once('SIGTERM', () => stop('SIGTERM'))
  process.once('SIGINT', () => stop('SIGINT'))

  try {
    await ensureEncryptionContext(db, env.encryptionKey, { initialize: false })
    await assertMode(db, env.mode)
    let settings: RuntimeSettings = await runtimeSettings(db)
    log('Worker đã sẵn sàng', { mode: env.mode, writerConcurrency: settings.writerConcurrency, deliveryConcurrency: settings.deliveryConcurrency })

    let nextCleanup = 0
    let nextModeCheck = 0
    let nextRecover = 0
    let nextSettings = Date.now() + settingsEveryMs
    let nextRetention = 0
    let nextNotice = 0
    while (!controller.signal.aborted) {
      // CRM đổi chế độ khi khởi động lại. Worker dừng thay vì chạy với cấu hình cũ.
      if (Date.now() >= nextModeCheck) {
        nextModeCheck = Date.now() + modeCheckEveryMs
        await assertMode(db, env.mode)
      }
      if (Date.now() >= nextSettings) {
        nextSettings = Date.now() + settingsEveryMs
        const next = await runtimeSettings(db)
        if (next.writerConcurrency !== settings.writerConcurrency || next.deliveryConcurrency !== settings.deliveryConcurrency) {
          log('Đã áp dụng Cài đặt → Vận hành', { writerConcurrency: next.writerConcurrency, deliveryConcurrency: next.deliveryConcurrency })
        }
        settings = next
      }
      if (Date.now() >= nextRecover) {
        nextRecover = Date.now() + recoverEveryMs
        const recovered = await recoverExpiredJobs(ctx)
        if (recovered) log('Đã phục hồi bài bị treo', { recovered })
        const images = await recoverExpiredImages(ctx)
        if (images) log('Đã phục hồi ảnh tạo lại bị treo', { images })
        const interrupted = await recoverExpiredDeliveries(deliveryCtx)
        if (interrupted) log('Đã phục hồi lệnh gửi bị treo', { interrupted })
        if (env.mode === 'company') {
          await recoverKeywordAnalyses(db)
          try {
            const renewed = await renewSubscriptions(db)
            if (renewed) log('Đã tự gia hạn gói dịch vụ', { renewed })
          } catch (error) { console.error('Lỗi khi tự gia hạn gói dịch vụ', error) }
        }
      }
      if (env.mode === 'company' && !keywordTask && !controller.signal.aborted) {
        keywordTask = runKeywordOnce(ctx).then(() => undefined, error => {
          console.error('Lỗi khi phân tích từ khóa', error)
        }).finally(() => { keywordTask = undefined })
      }
      // Giảm số luồng thì việc đang chạy vẫn chạy hết; chỉ không nhận thêm.
      while (sending.size < settings.deliveryConcurrency && !controller.signal.aborted) {
        const claim = await claimDelivery(deliveryCtx)
        if (!claim) break
        const task: Promise<void> = runDelivery(deliveryCtx, claim).then(outcome => {
          log('Đã gửi webhook', { deliveryId: claim.deliveryId, outcome })
        }, (error: unknown) => { console.error('Lỗi khi gửi webhook', claim.deliveryId, error) }).finally(() => { sending.delete(task) })
        sending.add(task)
      }
      while (drawing.size < imageConcurrency && !controller.signal.aborted) {
        const claim = await claimImage(ctx)
        if (!claim) break
        const task: Promise<void> = runImage(ctx, claim).then(outcome => {
          log('Đã tạo lại ảnh', { jobId: claim.jobId, imageId: claim.imageId, outcome })
        }, (error: unknown) => { console.error('Lỗi khi tạo lại ảnh', claim.imageId, error) }).finally(() => { drawing.delete(task) })
        leases.images.set(claim.imageId, claim.leaseToken)
        task.finally(() => leases.images.delete(claim.imageId)).catch(() => undefined)
        drawing.add(task)
      }
      while (active.size < settings.writerConcurrency && !controller.signal.aborted) {
        const claim = await claimJob(ctx)
        if (!claim) break
        log('Bắt đầu viết bài', { jobId: claim.jobId })
        const task: Promise<void> = runJob(ctx, claim).then(({ outcome, error }) => {
          const detail = error instanceof WriteError ? error.code : error instanceof Error ? `${error.name}: ${error.message}` : undefined
          log('Kết thúc lượt viết', { jobId: claim.jobId, outcome, ...(detail ? { error: detail } : {}) })
          if (error && !(error instanceof WriteError) && !(error instanceof Error && error.name === 'ProviderError')) console.error(error)
        }, (error: unknown) => { console.error('Lỗi khi viết bài', claim.jobId, error) }).finally(() => { active.delete(task) })
        leases.jobs.set(claim.jobId, claim.leaseToken)
        task.finally(() => leases.jobs.delete(claim.jobId)).catch(() => undefined)
        active.add(task)
      }
      const now = new Date()
      await db.insertInto('worker_heartbeats').values({
        id: workerId, worker_role: 'writer', concurrency: settings.writerConcurrency, active_tasks: active.size, accepting_work: 1,
        last_claim_at: now, heartbeat_at: now, expires_at: new Date(now.getTime() + 2 * 60_000),
      }).onDuplicateKeyUpdate({
        concurrency: settings.writerConcurrency, active_tasks: active.size, last_claim_at: now, heartbeat_at: now, expires_at: new Date(now.getTime() + 2 * 60_000),
      }).execute()
      if (Date.now() >= nextCleanup) {
        nextCleanup = Date.now() + cleanupEveryMs
        const lease = await acquireLease(db, 'cleanup-expired', 10 * 60_000)
        if (lease) {
          try {
            const counts = await deleteExpired(db)
            const total = Object.values(counts).reduce((sum, n) => sum + n, 0)
            if (total) log('Đã dọn dữ liệu hết hạn', counts)
          } finally { await releaseLease(db, 'cleanup-expired', lease) }
        }
      }
      // Chỉ bản production gửi email thông báo, để máy phát triển dùng dữ liệu sao chép không gửi nhầm cho khách.
      if (env.production && !noticeTask && Date.now() >= nextNotice) {
        nextNotice = Date.now() + noticeEveryMs
        noticeTask = runNotices().catch((error: unknown) => { console.error('Lỗi khi gửi email thông báo', error) }).finally(() => { noticeTask = undefined })
      }
      if (Date.now() >= nextRetention) {
        nextRetention = Date.now() + retentionCheckEveryMs
        try {
          const removed = await runScheduledRetention(db)
          if (removed && (removed.articles || removed.deliveries)) log('Đã dọn theo thời gian lưu dữ liệu', { ...removed })
        } catch (error) { console.error('Lỗi khi dọn theo thời gian lưu dữ liệu', error) }
      }
      await sleep(settings.queuePollSeconds * 1000, undefined, { signal: controller.signal }).catch(() => undefined)
    }
    if (active.size || sending.size || drawing.size || keywordTask || noticeTask) {
      log('Đợi việc đang chạy', { writing: active.size, sending: sending.size, keywords: Boolean(keywordTask) })
      await Promise.race([Promise.allSettled([...active, ...sending, ...drawing, keywordTask, noticeTask]), sleep(shutdownWaitMs)])
    }
    // Việc chưa xong: cho lease hết hạn ngay để worker mới nhận lại và viết tiếp từ bước đã lưu.
    const expired = new Date(Date.now() - 1000)
    for (const [id, token] of leases.jobs) {
      await db.updateTable('jobs').set({ lease_expires_at: expired }).where('id', '=', id).where('lease_token', '=', token).where('status', '=', 'writing').execute()
    }
    // Ảnh đang tạo lại: đưa về hàng đợi (vẫn giữ ảnh cũ và khoản Credit đã giữ), lần gọi dở chờ đối soát chi phí.
    for (const [id, token] of leases.images) {
      const image = await db.selectFrom('article_images').select('job_id').where('id', '=', id).executeTakeFirst()
      if (image) {
        await db.updateTable('ai_calls').set({ status: 'abandoned', finished_at: new Date(), error_code: 'worker_stopped',
          cost_source: sql<'pending' | null>`IF(key_mode = 'service', 'pending', NULL)` })
          .where('job_id', '=', image.job_id).where('lease_token', '=', token).where('status', '=', 'running').execute()
      }
      await db.updateTable('article_images').set({ status: 'queued', lease_token: null, lease_expires_at: null, available_at: new Date() })
        .where('id', '=', id).where('lease_token', '=', token).where('status', '=', 'generating').execute()
    }
    if (leases.jobs.size || leases.images.size) log('Trả lại việc chưa xong cho worker sau', { jobs: leases.jobs.size, images: leases.images.size })
    await db.deleteFrom('worker_heartbeats').where('id', '=', workerId).execute()
  } finally {
    await db.destroy()
    log('Worker đã dừng')
  }
}

main().then(() => {
  // Lần gọi AI còn treo giữ tiến trình sống: thoát hẳn để systemd không phải SIGKILL.
  process.exit(process.exitCode ?? 0)
}, (error: unknown) => {
  const known = error instanceof EnvError || error instanceof SystemError
  console.error(known ? (error as Error).message : error)
  process.exit(1)
})
