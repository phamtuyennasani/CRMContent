import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, expect, it, test, vi } from 'vitest'
import { withTransaction, type Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { createAdmin } from '../src/accounts.ts'
import { confirmPassword, login, readSession, type PasswordConfirmed } from '../src/auth.ts'
import { createCustomer } from '../src/customers/customers.ts'
import { reserveQuota } from '../src/customers/quota.ts'
import { setAutoRenew, stopSubscription } from '../src/customers/subscriptions.ts'
import { addCreditTopup } from '../src/customers/topups.ts'
import { MailError, renderNoticeEmail, type Notice } from '../src/mail.ts'
import { checkProviders, checkWebsite, checkWorker, openAlerts, type Watch } from '../src/notices/alerts.ts'
import { queueNotice, recentNotices, sendNotices, sendTestNotice, type NoticeContext } from '../src/notices/outbox.ts'
import { customersWithoutEmail, queueReminders } from '../src/notices/reminders.ts'
import { defaultNotifications, readNotificationSettings, saveNotificationSettings, type NotificationInput } from '../src/settings/notifications.ts'
import { saveSmtpSettings } from '../src/settings/smtp.ts'
import { applyMode } from '../src/system.ts'
import { registerPackage, type PackageFixture } from './subscription-fixture.ts'

test('thư thông báo escape nội dung và không cho chèn header', () => {
  const mail = renderNoticeEmail({ subject: 'Gói "A"\r\nBcc: x@y.z', title: '<b>A</b>', lines: ['<script>1</script> & B'], link: { label: 'Mở', url: 'https://crm.example.test/goi-va-api-key' }, footer: 'Chân thư' })
  expect(mail.subject).toBe('Gói "A" Bcc: x@y.z')
  expect(mail.html).toContain('&lt;b&gt;A&lt;/b&gt;')
  expect(mail.html).not.toMatch(/<script|<img/i)
  expect(mail.html).toContain('href="https://crm.example.test/goi-va-api-key"')
  expect(mail.text).toContain('<script>1</script> & B')
  expect(() => renderNoticeEmail({ subject: 'a', title: 'a', lines: [], link: { label: 'a', url: 'javascript:alert(1)' }, footer: 'a' })).toThrow(TypeError)
})

const encryptionKey = Buffer.alloc(32, 5)
const password = 'mat-khau-quan-tri'
const day = 86_400_000

describeDb('email thông báo', () => {
  let db: Database
  let confirmed: PasswordConfirmed
  let ctx: NoticeContext
  let adminId: string
  const sent: (Notice & { to: string })[] = []
  let mailFails = false
  const now = new Date('2026-12-15T03:00:00Z')
  const at = (ms: number) => new Date(now.getTime() + ms)

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    sent.length = 0
    mailFails = false
    ctx = { db, encryptionKey, publicUrl: 'https://crm.example.test', mailer: { async sendNotice(_, message) {
      if (mailFails) throw new MailError('mail_connect', 'Không kết nối được máy chủ SMTP.')
      sent.push(message)
    } } }
    await applyMode(db, 'company')
    adminId = await createAdmin(db, { username: 'admin', email: 'admin@example.test', password })
    await db.insertInto('ai_providers').values({ code: 'p', purpose: 'text', display_name: 'OpenAI', base_url: 'https://a.example.com/v1', api_key_encrypted: 'x' }).execute()
    await db.insertInto('ai_models').values({ code: 'gpt', provider_code: 'p', purpose: 'text', upstream_model: 'gpt', display_name: 'GPT' }).execute()
    const result = await login({ db, mode: 'company', encryptionKey }, { username: 'admin', password, remember: false, ip: '10.0.0.1' })
    if (result.kind !== 'session') throw new Error('Không mong đợi bước nhập mã')
    confirmed = await confirmPassword(db, (await readSession(db, 'company', result.session.token))!, password)
    await saveSmtpSettings(db, encryptionKey, confirmed, { revision: 0, values: { host: 'smtp.example.test', port: 587, security: 'starttls', fromEmail: 'crm@example.test', username: '', password: '' } })
  })
  afterAll(async () => { await db?.destroy() })

  const save = async (over: Partial<NotificationInput['values']>) => {
    const { revision, values } = await readNotificationSettings(db)
    return saveNotificationSettings(db, confirmed, { revision, values: { ...values, ...over } })
  }
  const customer = (name: string, email: string | null) => createCustomer(db, 'company', { name, email, access: { kind: 'subscription' } })
  const articles: PackageFixture = { kind: 'articles', name: 'Mười bài', quantity: 10, models: ['gpt'] }
  /** Tên gói không được trùng. */
  const other = (): PackageFixture => ({ ...articles, name: randomUUID() })
  const credits: PackageFixture = { kind: 'credits', name: 'Trăm Credit', quantity: 100 }
  const write = (customerId: string, when: Date, count = 1) => withTransaction(db, async tx => {
    for (let i = 0; i < count; i++) await reserveQuota(tx, { customerId, jobId: randomUUID(), when, keyMode: 'service' })
  })
  const spend = (customerId: string, amount: string) => withTransaction(db, tx => reserveQuota(tx, {
    customerId, jobId: randomUUID(), when: now, keyMode: 'service', credit: { amount, prices: { token: '50', image: null } },
  }))
  const remind = async (when: Date) => {
    const queued = await queueReminders(ctx, 'company', when)
    await sendNotices(ctx, when)
    return queued
  }

  it('cài đặt: mặc định bật, kiểm tra giá trị, chống ghi đè', async () => {
    expect(await readNotificationSettings(db)).toEqual({ values: defaultNotifications, revision: 0, updatedAt: null })
    await expect(save({ reminderDays: '0' })).rejects.toThrow('Số ngày nhắc trước là số nguyên từ 1 đến 30.')
    await expect(save({ reminderPercent: 'abc' })).rejects.toThrow(/Phần trăm còn lại/)
    await expect(save({ alertEmail: 'sai' })).rejects.toMatchObject({ code: 'invalid_input' })
    await save({ alertEmail: 'truc@example.test', reminderDays: '5' })
    expect((await readNotificationSettings(db)).values).toMatchObject({ alertEmail: 'truc@example.test', reminderDays: 5 })
    await expect(saveNotificationSettings(db, confirmed, { revision: 0, values: defaultNotifications })).rejects.toMatchObject({ code: 'conflict' })
  })

  it('nhắc sắp hết hạn một lần cho mỗi lượt đăng ký, bỏ qua gói tự gia hạn, gói đã có gói sau và khách không có email', async () => {
    const plain = await customer('An', 'an@example.test')
    const renewing = await customer('Bình', 'binh@example.test')
    const queued = await customer('Chi', 'chi@example.test')
    const silent = await customer('Dũng', null)
    for (const id of [plain, renewing, queued, silent]) await registerPackage(db, id, id === plain ? articles : other(), now)
    const { id: renewingSub } = await db.selectFrom('subscriptions').select('id').where('customer_id', '=', renewing).executeTakeFirstOrThrow()
    await setAutoRenew(db, 'company', renewing, renewingSub, true, now)
    await registerPackage(db, queued, other(), now, 'after')
    expect(await remind(at(26 * day))).toBe(0)
    expect(await customersWithoutEmail(db, now)).toBe(1)
    expect(await remind(at(28 * day))).toBe(1)
    expect(await remind(at(29 * day))).toBe(0)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'an@example.test', subject: 'Gói "Mười bài" còn 2 ngày', title: 'Gói dịch vụ sắp hết hạn' })
    expect(sent[0]!.lines.join(' ')).toContain('10:00 ngày 14/01/2027')
    expect(sent[0]!.link).toBeUndefined()
    // Hết hạn rồi thì không nhắc nữa.
    expect(await remind(at(31 * day))).toBe(0)
    expect(await queueReminders(ctx, 'single', at(28 * day))).toBe(0)
  })

  it('gói ngắn ngày không nhắc hết hạn ngay lúc đăng ký', async () => {
    const id = await customer('An', 'an@example.test')
    await registerPackage(db, id, { ...articles, days: 2 }, now)
    expect(await remind(at(60_000))).toBe(0)
    expect(await remind(at(1.5 * day))).toBe(1)
    expect(sent[0]!.subject).toBe('Gói "Mười bài" còn 12 giờ')
  })

  it('nhắc sắp hết số bài khi còn 10%, dùng email đăng nhập đã xác minh khi khách không có email liên hệ', async () => {
    const id = await createCustomer(db, 'company', { name: 'An', access: { kind: 'subscription' }, login: { username: 'khach-an', password: 'mat-khau-khach', enabled: true } })
    await registerPackage(db, id, articles, now)
    await write(id, now, 8)
    expect(await remind(now)).toBe(0)
    await write(id, now)
    expect(await remind(now)).toBe(0)
    await db.updateTable('users').set({ email: 'an@login.test', email_verified_at: now }).where('customer_id', '=', id).execute()
    expect(await remind(now)).toBe(1)
    expect(await remind(now)).toBe(0)
    expect(sent[0]).toMatchObject({ to: 'an@login.test', subject: 'Gói "Mười bài" còn 1 bài', link: { url: 'https://crm.example.test/goi-va-api-key' } })
  })

  it('nhắc sắp hết Credit tính cả Credit mua thêm, mua thêm rồi lại sắp hết thì nhắc lần nữa', async () => {
    const id = await customer('An', 'an@example.test')
    await registerPackage(db, id, credits, now)
    await addCreditTopup(db, 'company', id, { requestId: randomUUID(), kind: 'add', credits: '20', amountVnd: 0, actorId: adminId })
    await spend(id, '95')
    expect(await remind(now)).toBe(0)
    await spend(id, '16')
    expect(await remind(now)).toBe(1)
    expect(sent[0]!.subject).toBe('Gói "Trăm Credit" còn 9 Credit')
    await addCreditTopup(db, 'company', id, { requestId: randomUUID(), kind: 'add', credits: '50', amountVnd: 0, actorId: adminId })
    expect(await remind(now)).toBe(0)
    await spend(id, '59')
    expect(await remind(now)).toBe(1)
    expect(sent[1]).toMatchObject({ subject: 'Gói "Trăm Credit" đã hết Credit', title: 'Gói dịch vụ đã hết Credit' })
  })

  it('tắt nhắc, chưa có SMTP hoặc gói đã dừng thì không xếp hàng', async () => {
    const id = await customer('An', 'an@example.test')
    const { id: sub } = await registerPackage(db, id, articles, now)
    await save({ reminderEnabled: false })
    expect(await remind(at(28 * day))).toBe(0)
    await save({ reminderEnabled: true })
    await stopSubscription(db, 'company', id, sub, at(28 * day - 1000))
    expect(await remind(at(28 * day))).toBe(0)
    await db.deleteFrom('settings').where('section', '=', 'smtp').execute()
    await registerPackage(db, id, other(), at(28 * day))
    expect(await remind(at(56 * day))).toBe(0)
    expect(await recentNotices(db)).toEqual([])
  })

  it('gửi lỗi thì thử lại sau, quá 5 lần thì báo lỗi; hai tiến trình cùng gửi không trùng thư', async () => {
    const item = { kind: 'system_alert' as const, to: 'a@example.test', notice: { subject: 'S', title: 'T', lines: ['L'], footer: 'F' }, keepUntil: at(day) }
    expect(await queueNotice(db, { ...item, dedupeKey: 'mot' }, now)).toBe(true)
    expect(await queueNotice(db, { ...item, dedupeKey: 'mot' }, now)).toBe(false)
    await Promise.all([sendNotices(ctx, now), sendNotices(ctx, now)])
    expect(sent).toHaveLength(1)
    mailFails = true
    await queueNotice(db, { ...item, dedupeKey: 'hai' }, now)
    for (let i = 0; i < 5; i++) await sendNotices(ctx, at(i * 3_600_000))
    expect((await recentNotices(db)).find(row => row.status === 'failed')).toMatchObject({ error: 'Không kết nối được máy chủ SMTP.' })
    mailFails = false
    await sendNotices(ctx, at(6 * 3_600_000))
    // Để quá 24 giờ thì bỏ, không gửi tin cũ.
    await queueNotice(db, { ...item, dedupeKey: 'ba' }, now)
    expect(await sendNotices(ctx, at(day + 1000))).toEqual({ sent: 0, failed: 1 })
    expect(sent).toHaveLength(1)
  })

  it('gửi thử tới người nhận đang lưu', async () => {
    expect(await sendTestNotice(ctx)).toEqual(['admin@example.test'])
    await save({ alertEmail: 'truc@example.test' })
    expect(await sendTestNotice(ctx)).toEqual(['truc@example.test'])
    mailFails = true
    await expect(sendTestNotice(ctx)).rejects.toMatchObject({ code: 'not_available' })
    await save({ alertEmail: '' })
    await db.updateTable('users').set({ email_verified_at: null }).execute()
    await expect(sendTestNotice(ctx)).rejects.toThrow(/Chưa có email nhận/)
  })

  const beat = (when: Date) => db.insertInto('worker_heartbeats').values({ id: randomUUID(), worker_role: 'writer', concurrency: 1, active_tasks: 0, accepting_work: 1, heartbeat_at: when, expires_at: new Date(when.getTime() + 120_000) }).execute()

  it('worker dừng quá 5 phút thì báo một lần, nhắc lại sau 24 giờ và báo khi chạy lại', async () => {
    const watch: Watch = {}
    await beat(now)
    const check = async (ms: number) => { await checkWorker(ctx, watch, at(ms)); await sendNotices(ctx, at(ms)) }
    await check(60_000)
    await check(180_000)
    await check(420_000)
    expect(sent).toHaveLength(0)
    await check(480_000)
    await check(540_000)
    expect(sent.map(mail => [mail.to, mail.subject])).toEqual([['admin@example.test', 'Cảnh báo: Worker đã dừng']])
    expect(await openAlerts(db)).toMatchObject([{ name: 'worker', openedAt: now }])
    await check(480_000 + day)
    expect(sent.at(-1)!.subject).toBe('Chưa khắc phục: Worker đã dừng')
    await beat(at(500_000 + day))
    await check(540_000 + day)
    expect(sent.at(-1)!.subject).toBe('Đã khắc phục: Worker đã dừng')
    expect(sent).toHaveLength(3)
    expect(await openAlerts(db)).toEqual([])
  })

  it('tắt cảnh báo vẫn ghi nhận sự cố, bật lại khi chưa khắc phục thì mới gửi', async () => {
    await save({ alertEnabled: false })
    const watch: Watch = { missingSince: at(-3_600_000) }
    await checkWorker(ctx, watch, now)
    expect(await openAlerts(db)).toHaveLength(1)
    expect(await recentNotices(db)).toEqual([])
    await save({ alertEnabled: true })
    await checkWorker(ctx, watch, at(60_000))
    expect(await recentNotices(db)).toHaveLength(1)
  })

  it('website lỗi 3 lần liên tiếp mới báo; /healthz trả website=true dù worker đang dừng là website vẫn chạy', async () => {
    const watch: Watch = {}
    const request = vi.fn<typeof fetch>()
    const check = (ms: number) => checkWebsite(ctx, watch, at(ms), request)
    request.mockResolvedValue(Response.json({ website: true, worker: false }, { status: 503 }))
    await check(0)
    expect(request.mock.calls[0]![0]).toBe('https://crm.example.test/healthz')
    request.mockImplementation(async () => new Response('<h1>502</h1>', { status: 502 }))
    await check(1)
    await check(2)
    expect(await openAlerts(db)).toEqual([])
    await check(3)
    expect((await openAlerts(db))[0]).toMatchObject({ detail: expect.stringContaining('trả về mã 502'), openedAt: at(1) })
    request.mockRejectedValue(new TypeError('fetch failed'))
    await check(4)
    expect((await openAlerts(db))[0]!.detail).toContain('không kết nối được')
    request.mockImplementation(async () => Response.json({ website: true, worker: true }))
    await check(5)
    expect(await openAlerts(db)).toEqual([])
    expect((await recentNotices(db)).map(row => row.kind).sort()).toEqual(['system_alert', 'system_recovered'])
  })

  it('nhà cung cấp AI: 5 lần gọi lỗi liên tiếp, hoặc 2 lần nếu khóa bị từ chối; key riêng của khách không tính', async () => {
    let clock = 0
    const call = (status: 'succeeded' | 'failed', error: string | null = null, mode: 'service' | 'own' = 'service') => db.insertInto('ai_calls').values({
      id: randomUUID(), status, key_mode: mode, provider_code: 'p', model_code: 'gpt', stage: 'draft', requested_at: at(++clock), error_code: error, error_message: error && 'Hết tiền',
    }).execute()
    const names = async () => { await checkProviders(ctx, at(1000 + clock)); return (await openAlerts(db)).map(alert => alert.name) }
    await call('succeeded')
    for (let i = 0; i < 4; i++) await call('failed', 'provider_error')
    for (let i = 0; i < 3; i++) await call('failed', 'unauthorized', 'own')
    expect(await names()).toEqual([])
    await call('failed', 'provider_error')
    expect(await names()).toEqual(['ai:p'])
    expect((await openAlerts(db))[0]).toMatchObject({ title: 'Nhà cung cấp AI OpenAI lỗi liên tục', detail: expect.stringContaining('Hết tiền'), openedAt: at(2) })
    await call('succeeded')
    expect(await names()).toEqual([])
    await call('failed', 'unauthorized')
    expect(await names()).toEqual([])
    await call('failed', 'unauthorized')
    expect(await names()).toEqual(['ai:p'])
    // Không gọi nữa trong 24 giờ, hoặc đã tắt nhà cung cấp: đóng mà không báo đã khắc phục.
    await checkProviders(ctx, at(2 * day))
    expect(await openAlerts(db)).toEqual([])
    expect((await recentNotices(db)).filter(row => row.kind === 'system_recovered')).toHaveLength(1)
  })
})
