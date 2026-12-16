import { afterAll, beforeEach, expect, it, test } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { createAdmin } from '../src/accounts.ts'
import { exchangeRate } from '../src/ai/pricing.ts'
import { confirmPassword, login, readSession, type PasswordConfirmed } from '../src/auth.ts'
import { deliverySettings } from '../src/deliveries/deliveries.ts'
import { MailError, type Mailer, type SmtpConfig } from '../src/mail.ts'
import { defaultOperations, parseRuntime, readRuntimeSettings, researchKeys, runtimeSettings, saveOperations, saveRetention, type OperationsInput } from '../src/settings/runtime.ts'
import { clearSmtpSettings, loadSmtp, readSmtpSettings, saveSmtpSettings, smtpConfigured, testSmtpSettings, type SmtpInput } from '../src/settings/smtp.ts'
import { applyMode } from '../src/system.ts'

test('đọc cài đặt: ô thiếu hoặc sai thì lấy mặc định', () => {
  expect(parseRuntime(undefined)).toMatchObject({ writerConcurrency: 4, deliveryConcurrency: 4, researchEnabled: true, articleRetentionDays: 0, usdToVnd: null })
  expect(parseRuntime({ writerConcurrency: 999, queuePollSeconds: 3, usdToVnd: 25500, researchEnabled: 'no', webhookRetryMinutes: 2.5 }))
    .toMatchObject({ writerConcurrency: 4, queuePollSeconds: 3, usdToVnd: '25500', researchEnabled: true, webhookRetryMinutes: 5 })
  expect(parseRuntime({ usdToVnd: '-1' }).usdToVnd).toBeNull()
})

const encryptionKey = Buffer.alloc(32, 5)
const password = 'mat-khau-quan-tri'

describeDb('cài đặt', () => {
  let db: Database
  let confirmed: PasswordConfirmed
  const verified: SmtpConfig[] = []
  let verifyFails = false
  const mailer: Mailer = {
    async sendOtp() { /* Không dùng. */ },
    async verify(config) {
      if (verifyFails) throw new MailError('mail_auth', 'Máy chủ SMTP từ chối tên đăng nhập hoặc mật khẩu.')
      verified.push(config)
    },
  }

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    verified.length = 0
    verifyFails = false
    await applyMode(db, 'company')
    await createAdmin(db, { username: 'admin', email: 'admin@example.test', password })
    const result = await login({ db, mode: 'company', encryptionKey }, { username: 'admin', password, remember: false, ip: '10.0.0.1' })
    if (result.kind !== 'session') throw new Error('Không mong đợi bước nhập mã')
    confirmed = await confirmPassword(db, (await readSession(db, 'company', result.session.token))!, password)
  })
  afterAll(async () => { await db?.destroy() })

  const operations = (over: Partial<OperationsInput['values']> = {}, revision = 0): OperationsInput =>
    ({ revision, values: { ...defaultOperations(), ...over } })

  it('Vận hành: mặc định, lưu, báo đúng ô sai, chống ghi đè', async () => {
    const initial = await readRuntimeSettings(db, 'company')
    expect(initial).toMatchObject({ revision: 0, updatedAt: null, operations: { ...defaultOperations(), usdToVnd: null } })
    expect(initial.defaults.operations).toEqual(defaultOperations())
    expect(initial.limits.writerConcurrency).toEqual({ min: 1, max: 50 })

    await expect(saveOperations(db, 'company', confirmed, operations({ writerConcurrency: 0 }))).rejects.toThrow('Số luồng viết phải là số nguyên từ 1 đến 50.')
    await expect(saveOperations(db, 'company', confirmed, operations({ aiTimeoutSeconds: '10 phút' }))).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(saveOperations(db, 'company', confirmed, operations({ usdToVnd: 'abc' }))).rejects.toThrow(/Tỷ giá/)

    const saved = await saveOperations(db, 'company', confirmed, operations({ writerConcurrency: '8', webhookRetryMinutes: 2, webhookTimeoutSeconds: 20, researchEnabled: false, usdToVnd: '25500,5' }))
    expect(saved).toMatchObject({ revision: 1, operations: { writerConcurrency: 8, researchEnabled: false, usdToVnd: '25500.5' } })
    expect(await exchangeRate(db)).toBe('25500.5')
    expect(await deliverySettings(db)).toEqual({ retryMinutes: 2, failedMaxAttempts: 5, timeoutMs: 20_000 })

    // Người khác vừa lưu: trang đang mở (revision cũ) không ghi đè được.
    await expect(saveOperations(db, 'company', confirmed, operations({ writerConcurrency: 2 }, 0))).rejects.toMatchObject({ code: 'conflict' })
    // Không gửi tỷ giá thì giữ tỷ giá cũ; gửi rỗng thì xóa.
    await saveOperations(db, 'company', confirmed, operations({}, 1))
    expect((await runtimeSettings(db)).usdToVnd).toBe('25500.5')
    await saveOperations(db, 'company', confirmed, operations({ usdToVnd: '' }, 2))
    expect(await exchangeRate(db)).toBeNull()
  })

  it('công cụ tìm kiếm: lưu key đã mã hóa, để trống thì giữ, xóa từng key, không mất khi lưu tab khác', async () => {
    expect((await readRuntimeSettings(db, 'single')).researchKeys).toEqual({ tavily: false, brave: false })
    expect((await runtimeSettings(db)).researchProvider).toBe('tavily')
    await expect(saveOperations(db, 'single', confirmed, { ...operations({ researchProvider: 'google' }) }, encryptionKey))
      .rejects.toThrow('Chọn công cụ tìm kiếm.')
    await expect(saveOperations(db, 'single', confirmed, { ...operations(), researchKeys: { tavily: 'co khoang trang' } }, encryptionKey))
      .rejects.toThrow(/API key Tavily không hợp lệ/)

    let view = await saveOperations(db, 'single', confirmed,
      { ...operations({ researchProvider: 'brave' }), researchKeys: { tavily: 'tvly-khoa-tavily', brave: 'khoa-brave-123' } }, encryptionKey)
    expect(view.researchKeys).toEqual({ tavily: true, brave: true })
    expect(view.operations.researchProvider).toBe('brave')
    const row = await db.selectFrom('settings').select(['settings', 'secret_encrypted']).where('section', '=', 'runtime').executeTakeFirstOrThrow()
    expect(JSON.stringify(row)).not.toContain('tvly-khoa-tavily')
    expect(await researchKeys(db, encryptionKey)).toEqual({ tavily: 'tvly-khoa-tavily', brave: 'khoa-brave-123' })

    // Lưu lại không gửi key: giữ nguyên. Lưu tab Lưu trữ dữ liệu cũng không làm mất key.
    view = await saveOperations(db, 'single', confirmed, { ...operations({ researchProvider: 'brave' }, 1) }, encryptionKey)
    await saveRetention(db, 'single', confirmed, { revision: 2, values: { articleRetentionDays: 0, deliveryRetentionDays: 0, cleanupIntervalMinutes: 60 } })
    expect((await readRuntimeSettings(db, 'single')).researchKeys).toEqual({ tavily: true, brave: true })

    // Xóa key Tavily, đổi key Brave.
    view = await saveOperations(db, 'single', confirmed,
      { ...operations({ researchProvider: 'brave' }, 3), researchKeys: { brave: 'khoa-brave-moi', clear: ['tavily'] } }, encryptionKey)
    expect(view.researchKeys).toEqual({ tavily: false, brave: true })
    expect(await researchKeys(db, encryptionKey)).toEqual({ brave: 'khoa-brave-moi' })
    // Sai khóa mã hóa (ví dụ đổi ENCRYPTION_KEY): coi như chưa có key, không làm hỏng bước viết.
    expect(await researchKeys(db, Buffer.alloc(32, 9))).toEqual({})
    view = await saveOperations(db, 'single', confirmed, { ...operations({}, 4), researchKeys: { clear: ['brave'] } }, encryptionKey)
    expect(view.researchKeys).toEqual({ tavily: false, brave: false })
  })

  it('chế độ single không có tỷ giá; chỉ quản trị được lưu', async () => {
    const view = await readRuntimeSettings(db, 'single')
    expect(view.operations).not.toHaveProperty('usdToVnd')
    await expect(saveOperations(db, 'single', confirmed, operations({ usdToVnd: '25000' }))).rejects.toMatchObject({ code: 'not_available' })
    const customer = { ...confirmed, role: 'customer' } as PasswordConfirmed
    await expect(saveOperations(db, 'company', customer, operations())).rejects.toMatchObject({ code: 'not_allowed' })
  })

  const smtp = (over: Partial<SmtpInput['values']> = {}, revision = 0): SmtpInput => ({
    revision, values: { host: 'Smtp.Example.test', port: '587', security: 'starttls', fromEmail: 'noreply@example.test', username: 'noreply', password: 'mat-khau-smtp', ...over },
  })

  it('SMTP: lưu, không trả mật khẩu, giữ mật khẩu khi không đổi máy chủ, kiểm tra kết nối', async () => {
    expect(await readSmtpSettings(db)).toEqual({ values: null, passwordSet: false, revision: 0, updatedAt: null })
    expect(await smtpConfigured(db)).toBe(false)
    expect(await loadSmtp(db, encryptionKey)).toBeNull()
    await expect(testSmtpSettings(db, encryptionKey, { revision: 0 }, mailer)).rejects.toMatchObject({ code: 'not_available' })

    await expect(saveSmtpSettings(db, encryptionKey, confirmed, smtp({ host: 'smtp example' }))).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(saveSmtpSettings(db, encryptionKey, confirmed, smtp({ port: 70000 }))).rejects.toThrow(/Cổng SMTP/)
    await expect(saveSmtpSettings(db, encryptionKey, confirmed, smtp({ fromEmail: 'sai' }))).rejects.toThrow(/Email không hợp lệ/)
    await expect(saveSmtpSettings(db, encryptionKey, confirmed, smtp({ password: '' }))).rejects.toThrow(/Nhập mật khẩu SMTP/)

    const saved = await saveSmtpSettings(db, encryptionKey, confirmed, smtp())
    expect(saved).toMatchObject({ revision: 1, passwordSet: true, values: { host: 'smtp.example.test', port: 587, security: 'starttls', username: 'noreply' } })
    expect(JSON.stringify(saved)).not.toContain('mat-khau-smtp')
    const stored = await db.selectFrom('settings').selectAll().where('section', '=', 'smtp').executeTakeFirstOrThrow()
    expect(JSON.stringify(stored)).not.toContain('mat-khau-smtp')
    expect(await loadSmtp(db, encryptionKey)).toMatchObject({ host: 'smtp.example.test', password: 'mat-khau-smtp' })

    // Bỏ trống mật khẩu: giữ mật khẩu cũ khi máy chủ, cổng và tên đăng nhập không đổi.
    await saveSmtpSettings(db, encryptionKey, confirmed, smtp({ password: '', fromEmail: 'crm@example.test' }, 1))
    expect(await loadSmtp(db, encryptionKey)).toMatchObject({ fromEmail: 'crm@example.test', password: 'mat-khau-smtp' })
    await expect(saveSmtpSettings(db, encryptionKey, confirmed, smtp({ password: '', host: 'smtp.khac.test' }, 2))).rejects.toThrow(/Nhập mật khẩu SMTP/)
    // Không đăng nhập SMTP: không lưu mật khẩu.
    await saveSmtpSettings(db, encryptionKey, confirmed, smtp({ username: '', password: 'bo-qua', port: 465, security: 'ssl' }, 2))
    expect(await readSmtpSettings(db)).toMatchObject({ revision: 3, passwordSet: false })
    await expect(saveSmtpSettings(db, encryptionKey, confirmed, smtp({}, 2))).rejects.toMatchObject({ code: 'conflict' })

    await testSmtpSettings(db, encryptionKey, { revision: 3 }, mailer)
    expect(verified).toMatchObject([{ host: 'smtp.example.test', port: 465, security: 'ssl', username: '', password: null }])
    await expect(testSmtpSettings(db, encryptionKey, { revision: 2 }, mailer)).rejects.toMatchObject({ code: 'conflict' })
    verifyFails = true
    await expect(testSmtpSettings(db, encryptionKey, { revision: 3 }, mailer)).rejects.toThrow(/từ chối tên đăng nhập/)

    // Sai ENCRYPTION_KEY: báo lỗi chứ không coi như chưa cấu hình (không tắt OTP ngầm).
    await saveSmtpSettings(db, encryptionKey, confirmed, smtp({}, 3))
    await expect(loadSmtp(db, Buffer.alloc(32, 6))).rejects.toBeInstanceOf(MailError)

    expect(await clearSmtpSettings(db)).toBe(true)
    expect(await smtpConfigured(db)).toBe(false)
    expect(await clearSmtpSettings(db)).toBe(false)
  })
})
