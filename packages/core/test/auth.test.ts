import { afterAll, afterEach, beforeEach, expect, it, test, vi } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { listTrustedDevices, removeTrustedDevices, startEmailChange, verifyEmailChange } from '../src/account-security.ts'
import { createAdmin } from '../src/accounts.ts'
import {
  changePassword, confirmPassword, login, loginOtpEnabled, logout, readSession, rememberedMaxAgeSeconds, resendLoginOtp, sessionIdleSeconds, verifyLoginOtp,
  updateDisplayName, type AuthContext, type LoginInput, type SessionUser,
} from '../src/auth.ts'
import { hashPassword } from '../src/crypto.ts'
import { MailError, renderOtpEmail, type Mailer, type OtpMessage, type SmtpConfig } from '../src/mail.ts'
import { deleteExpired } from '../src/maintenance.ts'
import type { CrmMode } from '../src/mode.ts'
import { deviceLabel, maskEmail, otpLifetimeMs, otpResendMs } from '../src/otp.ts'
import { saveSmtpSettings } from '../src/settings/smtp.ts'
import { applyMode } from '../src/system.ts'

const password = 'mat-khau-quan-tri'
const encryptionKey = Buffer.alloc(32, 3)
const input = (extra: Partial<LoginInput> = {}): LoginInput => ({ username: 'admin', password, remember: false, ip: '10.0.0.1', ...extra })

afterEach(() => { vi.unstubAllEnvs() })

test.each(['production', 'test', undefined])('giữ OTP khi NODE_ENV là %s', value => {
  vi.stubEnv('NODE_ENV', value)
  expect(loginOtpEnabled()).toBe(true)
})

test('mẫu thư OTP: có mã, không có liên kết hay ảnh ngoài, chống chèn HTML', () => {
  const mail = renderOtpEmail({ code: '01234567', purpose: 'login' })
  expect(mail.subject).toContain('Mã đăng nhập')
  expect(mail.text).toContain('01234567')
  expect(mail.html).toContain('01234567')
  expect(mail.html).not.toMatch(/<img|<a |https?:\/\//)
  expect(() => renderOtpEmail({ code: '<b>1</b>', purpose: 'login' })).toThrow()
  expect(maskEmail('quantri@example.test')).toBe('q***@example.test')
  expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36')).toBe('Chrome trên Windows')
  expect(deviceLabel(undefined)).toBe('Thiết bị không rõ')
})

test.each([' \t\n\u0000\u007f\u009f ', 'a'.repeat(81)])('từ chối tên hiển thị trống hoặc quá dài', async name => {
  await expect(updateDisplayName({} as Database, {} as SessionUser, name)).rejects.toMatchObject({ code: 'invalid_input' })
})

describeDb('đăng nhập và phiên', () => {
  let db: Database
  const sent: (OtpMessage & { config: SmtpConfig })[] = []
  let mailFails = false
  const mailer: Mailer = {
    async sendOtp(config, message) {
      if (mailFails) throw new MailError('mail_connect', 'Không kết nối được máy chủ SMTP.')
      sent.push({ ...message, config })
    },
    async verify() { /* Không dùng. */ },
  }
  const ctx = (mode: CrmMode = 'single'): AuthContext => ({ db, mode, encryptionKey, mailer })
  /** Đăng nhập khi không cần mã. */
  const signIn = async (extra: Partial<LoginInput> = {}, mode: CrmMode = 'single', now?: Date) => {
    const result = await login(ctx(mode), input(extra), now)
    if (result.kind !== 'session') throw new Error('Không mong đợi bước nhập mã')
    return result.session
  }
  const lastCode = () => sent[sent.length - 1]!.code

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    sent.length = 0
    mailFails = false
    await applyMode(db, 'single')
    await createAdmin(db, { username: 'admin', email: 'admin@example.test', password })
  })
  afterAll(async () => { await db?.destroy() })

  /** Lưu SMTP như quản trị làm ở Cài đặt → Email / SMTP. */
  const enableSmtp = async () => {
    const session = await signIn({ ip: '10.9.9.9' })
    const user = (await readSession(db, 'single', session.token))!
    await saveSmtpSettings(db, encryptionKey, await confirmPassword(db, user, password), {
      revision: 0, values: { host: 'smtp.example.test', port: 465, security: 'ssl', fromEmail: 'noreply@example.test', username: 'noreply', password: 'mat-khau-smtp' },
    })
    return user
  }

  it('đăng nhập đúng tạo phiên, phiên đọc lại được', async () => {
    const session = await signIn({ username: ' ADMIN ' })
    expect(session.cookieMaxAgeSeconds).toBeUndefined()
    const user = await readSession(db, 'single', session.token)
    expect(user).toMatchObject({ username: 'admin', role: 'admin', rememberMe: false })
    expect(await readSession(db, 'single', 'x'.repeat(43))).toBeNull()
    expect(await readSession(db, 'single', undefined)).toBeNull()
  })

  it('sai mật khẩu và tài khoản không tồn tại báo cùng một câu', async () => {
    await expect(login(ctx(), input({ password: 'sai-mat-khau-roi' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(login(ctx(), input({ username: 'khong-co' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
  })

  it('tài khoản bị khóa chỉ báo khi đã nhập đúng mật khẩu', async () => {
    await db.updateTable('users').set({ enabled: 0 }).execute()
    await expect(login(ctx(), input({ password: 'sai-mat-khau-roi' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(login(ctx(), input())).rejects.toMatchObject({ code: 'account_disabled' })
  })

  it('giới hạn số lần thử theo IP và tên, IP khác vẫn đăng nhập được', async () => {
    for (let i = 0; i < 10; i++) await login(ctx(), input({ password: 'sai-mat-khau-roi' })).catch(() => undefined)
    await expect(login(ctx(), input())).rejects.toMatchObject({ code: 'too_many_attempts' })
    await expect(signIn({ ip: '10.0.0.2' })).resolves.toHaveProperty('token')
  })

  it('phiên hết hạn khi không hoạt động, ghi nhớ đăng nhập thì lâu hơn', async () => {
    const start = new Date('2026-12-15T00:00:00Z')
    const short = await signIn({}, 'single', start)
    const remembered = await signIn({ remember: true }, 'single', start)
    expect(remembered.cookieMaxAgeSeconds).toBe(rememberedMaxAgeSeconds)
    const later = new Date(start.getTime() + (sessionIdleSeconds + 1) * 1000)
    expect(await readSession(db, 'single', short.token, later)).toBeNull()
    expect(await readSession(db, 'single', remembered.token, later)).not.toBeNull()
  })

  it('hoạt động gia hạn thời gian chờ', async () => {
    const start = new Date('2026-12-15T00:00:00Z')
    const session = await signIn({}, 'single', start)
    const half = new Date(start.getTime() + sessionIdleSeconds * 500)
    expect(await readSession(db, 'single', session.token, half)).not.toBeNull()
    const after = new Date(start.getTime() + (sessionIdleSeconds + 60) * 1000)
    expect(await readSession(db, 'single', session.token, after)).not.toBeNull()
  })

  it('đổi tên trong phiên hiện tại, loại ký tự điều khiển và giữ nguyên tên tài khoản khác', async () => {
    await createAdmin(db, { username: 'admin2', email: 'admin2@example.test', password })
    const { token } = await signIn()
    const user = (await readSession(db, 'single', token))!
    await updateDisplayName(db, user, '  Hà\u0000 \nAn\u0080  ')
    expect(await readSession(db, 'single', token)).toMatchObject({ displayName: 'Hà An', username: 'admin' })
    await updateDisplayName(db, user, 'A')
    await updateDisplayName(db, user, 'B'.repeat(80))
    expect((await readSession(db, 'single', token))?.displayName).toBe('B'.repeat(80))
    expect(await db.selectFrom('users').select('display_name').where('username', '=', 'admin2').executeTakeFirst())
      .toEqual({ display_name: 'admin2' })
  })

  it('đổi mật khẩu đăng xuất mọi phiên cũ', async () => {
    const first = await signIn()
    const second = await signIn({ ip: '10.0.0.3' })
    const user = (await readSession(db, 'single', first.token))!
    await expect(changePassword(db, user, 'sai-mat-khau-roi', 'mat-khau-moi-dai-hon')).rejects.toMatchObject({ code: 'wrong_password' })
    await expect(changePassword(db, user, password, 'ngan')).rejects.toMatchObject({ code: 'invalid_password' })
    const renewed = await changePassword(db, user, password, 'mat-khau-moi-dai-hon')
    expect(await readSession(db, 'single', first.token)).toBeNull()
    expect(await readSession(db, 'single', second.token)).toBeNull()
    expect(await readSession(db, 'single', renewed.token)).not.toBeNull()
    await expect(login(ctx(), input({ ip: '10.0.0.4' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(signIn({ ip: '10.0.0.4', password: 'mat-khau-moi-dai-hon' })).resolves.toHaveProperty('token')
  })

  it('khách hàng chỉ đăng nhập được ở chế độ company', async () => {
    const customer = await db.selectFrom('customers').select('id').executeTakeFirstOrThrow()
    await db.insertInto('users').values({ id: 'k1', role: 'customer', customer_id: customer.id, username: 'khach', display_name: 'Khách',
      password_hash: await hashPassword(password) }).execute()
    await expect(login(ctx(), input({ username: 'khach' }))).rejects.toMatchObject({ code: 'account_not_allowed' })
    const session = await signIn({ username: 'khach' }, 'company')
    expect(await readSession(db, 'company', session.token)).toMatchObject({ role: 'customer', customerId: customer.id })
    // Đổi về single thì phiên cũ của khách không còn dùng được.
    expect(await readSession(db, 'single', session.token)).toBeNull()
  })

  it('đăng nhập lại thay phiên cũ, đăng xuất xóa phiên', async () => {
    const first = await signIn()
    const second = await signIn({ previousToken: first.token })
    expect(await readSession(db, 'single', first.token)).toBeNull()
    await logout(db, second.token)
    expect(await readSession(db, 'single', second.token)).toBeNull()
  })

  it('dọn phiên và bộ đếm hết hạn', async () => {
    const start = new Date('2026-12-15T00:00:00Z')
    await db.insertInto('realtime_events').values([
      { topic: 'job', entity_id: 'old', created_at: start },
      { topic: 'job', entity_id: 'recent', created_at: new Date(start.getTime() + 2 * 86_400_000) },
    ]).execute()
    await signIn({}, 'single', start)
    const counts = await deleteExpired(db, new Date(start.getTime() + 2 * 86_400_000))
    expect(counts.realtime_events).toBe(1)
    expect(await db.selectFrom('realtime_events').select('entity_id').execute()).toEqual([{ entity_id: 'recent' }])
    expect(counts.sessions).toBe(1)
    expect(counts.attempt_counters).toBe(3)
  })

  it('xác nhận mật khẩu trước thao tác nhạy cảm', async () => {
    const user = (await readSession(db, 'single', (await signIn()).token))!
    await expect(confirmPassword(db, user, 'sai-mat-khau-roi')).rejects.toMatchObject({ code: 'wrong_password' })
    await expect(confirmPassword(db, user, '')).rejects.toMatchObject({ code: 'wrong_password' })
    expect(await confirmPassword(db, user, password)).toMatchObject({ userId: user.userId, role: 'admin', sessionId: user.sessionId })
    for (let i = 0; i < 8; i++) await confirmPassword(db, user, 'sai-mat-khau-roi').catch(() => undefined)
    await expect(confirmPassword(db, user, password)).rejects.toMatchObject({ code: 'too_many_attempts' })
  })

  it('dev kiểm tra mật khẩu và cấp phiên ngay trên thiết bị mới, không tạo hoặc gửi OTP dù đã lưu SMTP', async () => {
    await enableSmtp()
    vi.stubEnv('NODE_ENV', 'development')
    mailFails = true
    await expect(login(ctx(), input({ password: 'sai-mat-khau' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
    const session = await signIn({ remember: true })
    expect(await readSession(db, 'single', session.token)).toMatchObject({ username: 'admin', rememberMe: true })
    expect(await db.selectFrom('otp_challenges').select('id').execute()).toEqual([])
    expect(await db.selectFrom('trusted_devices').select('id').execute()).toEqual([])
    expect(sent).toHaveLength(0)
    await db.updateTable('users').set({ enabled: 0 }).where('username', '=', 'admin').execute()
    await expect(login(ctx(), input())).rejects.toMatchObject({ code: 'account_disabled' })
  })

  it('dev không xử lý mã đăng nhập cũ, production vẫn yêu cầu và xác minh OTP', async () => {
    await enableSmtp()
    vi.stubEnv('NODE_ENV', 'production')
    const start = new Date()
    const result = await login(ctx(), input(), start)
    if (result.kind !== 'otp') throw new Error('Production phải yêu cầu OTP')
    const challengeId = result.challenge.challengeId
    const verify = { challengeId, code: lastCode(), ip: '10.0.0.1', trustDevice: false }
    vi.stubEnv('NODE_ENV', 'development')
    await expect(resendLoginOtp(ctx(), { challengeId }, new Date(start.getTime() + otpResendMs))).rejects.toMatchObject({ code: 'otp_expired' })
    await expect(verifyLoginOtp(ctx(), verify, start)).rejects.toMatchObject({ code: 'otp_expired' })
    expect(sent).toHaveLength(1)
    vi.stubEnv('NODE_ENV', 'production')
    const { session } = await verifyLoginOtp(ctx(), verify, start)
    expect(await readSession(db, 'single', session.token)).toMatchObject({ username: 'admin' })
  })

  it('có SMTP: thiết bị mới phải nhập mã gửi qua email; tin cậy thiết bị thì lần sau không hỏi', async () => {
    await enableSmtp()
    const start = new Date('2026-12-15T01:00:00Z')
    const first = await login(ctx(), input({ ip: '10.1.0.2', remember: true, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Firefox/130.0' }), start)
    if (first.kind !== 'otp') throw new Error('Phải hỏi mã')
    expect(first.challenge).toMatchObject({ emailHint: 'a***@example.test', expiresInSeconds: otpLifetimeMs / 1000, resendAfterSeconds: otpResendMs / 1000 })
    const mail = sent[sent.length - 1]!
    expect(mail).toMatchObject({ to: 'admin@example.test', purpose: 'login', config: { host: 'smtp.example.test', password: 'mat-khau-smtp' } })
    expect(mail.code).toMatch(/^\d{8}$/)
    // Mã chỉ lưu dạng băm.
    expect(JSON.stringify(await db.selectFrom('otp_challenges').selectAll().execute())).not.toContain(mail.code)

    const wrong = mail.code === '00000000' ? '11111111' : '00000000'
    await expect(verifyLoginOtp(ctx(), { challengeId: first.challenge.challengeId, code: wrong, trustDevice: true, ip: '10.1.0.2' }, start))
      .rejects.toMatchObject({ code: 'otp_invalid', message: 'Mã không đúng. Còn 4 lần thử.' })
    const done = await verifyLoginOtp(ctx(), { challengeId: first.challenge.challengeId, code: ` ${mail.code} `, trustDevice: true, ip: '10.1.0.2' }, start)
    expect(done.session.cookieMaxAgeSeconds).toBe(rememberedMaxAgeSeconds)
    expect(done.device?.token).toBeTruthy()
    const user = (await readSession(db, 'single', done.session.token, start))!
    expect(user).toMatchObject({ username: 'admin', rememberMe: true })
    // Mã đã dùng không dùng lại được.
    await expect(verifyLoginOtp(ctx(), { challengeId: first.challenge.challengeId, code: mail.code, trustDevice: false, ip: '10.1.0.2' }, start))
      .rejects.toMatchObject({ code: 'otp_expired' })

    // Thiết bị tin cậy: đăng nhập không hỏi mã.
    const trusted = await login(ctx(), input({ ip: '10.1.0.3', deviceToken: done.device!.token }), start)
    expect(trusted.kind).toBe('session')
    expect(await listTrustedDevices(db, user, done.device!.token, start)).toMatchObject([{ label: 'Firefox trên macOS', current: true }])
    // Đổi mật khẩu: thiết bị tin cậy hết hiệu lực.
    const renewed = await changePassword(db, user, password, 'mat-khau-moi-dai-hon', start)
    const after = await login(ctx(), input({ ip: '10.1.0.4', password: 'mat-khau-moi-dai-hon', deviceToken: done.device!.token }), new Date(start.getTime() + 120_000))
    expect(after.kind).toBe('otp')
    const renewedUser = (await readSession(db, 'single', renewed.token, start))!
    expect(await listTrustedDevices(db, renewedUser, undefined, start)).toEqual([])
  })

  it('mã sai quá 5 lần, mã hết hạn, gửi lại mã sau 60 giây', async () => {
    await enableSmtp()
    const start = new Date('2026-12-15T02:00:00Z')
    const step = await login(ctx(), input({ ip: '10.2.0.1' }), start)
    if (step.kind !== 'otp') throw new Error('Phải hỏi mã')
    const { challengeId } = step.challenge
    const verify = (code: string, at = start) => verifyLoginOtp(ctx(), { challengeId, code, trustDevice: false, ip: '10.2.0.1' }, at)
    const code = lastCode()

    // Gửi lại trước 60 giây bị từ chối, đăng nhập lại cũng vậy.
    await expect(resendLoginOtp(ctx(), { challengeId }, new Date(start.getTime() + 10_000))).rejects.toMatchObject({ code: 'otp_wait' })
    await expect(login(ctx(), input({ ip: '10.2.0.1' }), new Date(start.getTime() + 10_000))).rejects.toMatchObject({ code: 'otp_wait' })
    const later = new Date(start.getTime() + otpResendMs + 1000)
    const resent = await resendLoginOtp(ctx(), { challengeId }, later)
    expect(resent.challengeId).toBe(challengeId)
    const fresh = lastCode()
    expect(sent).toHaveLength(2)

    // Mã cũ hết hiệu lực sau khi gửi lại. 4 lần sai còn thử tiếp được, lần sai thứ 5 thì phải đăng nhập lại.
    const wrong = fresh === '00000000' ? '11111111' : '00000000'
    for (const attempt of [code !== fresh ? code : wrong, wrong, wrong, wrong]) {
      await expect(verify(attempt, later)).rejects.toMatchObject({ code: 'otp_invalid' })
    }
    await expect(verify(wrong, later)).rejects.toMatchObject({ code: 'too_many_attempts' })
    await expect(verify(fresh, later)).rejects.toMatchObject({ code: 'too_many_attempts' })

    // Mã hết hạn sau 10 phút.
    const next = await login(ctx(), input({ ip: '10.2.0.2' }), new Date(later.getTime() + otpResendMs))
    if (next.kind !== 'otp') throw new Error('Phải hỏi mã')
    await expect(verifyLoginOtp(ctx(), { challengeId: next.challenge.challengeId, code: lastCode(), trustDevice: false, ip: '10.2.0.2' },
      new Date(later.getTime() + otpResendMs + otpLifetimeMs + 1))).rejects.toMatchObject({ code: 'otp_expired' })
  })

  it('không gửi được email: không tạo mã, báo lỗi rõ', async () => {
    await enableSmtp()
    mailFails = true
    await expect(login(ctx(), input({ ip: '10.3.0.1' }))).rejects.toMatchObject({ code: 'mail_unavailable' })
    expect(await db.selectFrom('otp_challenges').selectAll().execute()).toEqual([])
  })

  it('tài khoản chưa có email xác minh vẫn đăng nhập bằng mật khẩu', async () => {
    await enableSmtp()
    const customer = await db.selectFrom('customers').select('id').executeTakeFirstOrThrow()
    await db.insertInto('users').values({ id: 'k1', role: 'customer', customer_id: customer.id, username: 'khach', display_name: 'Khách',
      password_hash: await hashPassword(password), email: 'khach@example.test' }).execute()
    expect((await login(ctx('company'), input({ username: 'khach' }))).kind).toBe('session')
  })

  it('đổi email nhận mã: cần mã ở cả email mới và email cũ; mọi phiên cũ hết hiệu lực', async () => {
    await enableSmtp()
    const start = new Date('2026-12-15T03:00:00Z')
    const step = await login(ctx(), input({ ip: '10.4.0.1' }), start)
    if (step.kind !== 'otp') throw new Error('Phải hỏi mã')
    const signedIn = await verifyLoginOtp(ctx(), { challengeId: step.challenge.challengeId, code: lastCode(), trustDevice: true, ip: '10.4.0.1' }, start)
    const user: SessionUser = (await readSession(db, 'single', signedIn.session.token, start))!
    const confirmed = await confirmPassword(db, user, password, start)

    await expect(startEmailChange(ctx(), user, confirmed, { email: 'khong-phai-email' }, start)).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(startEmailChange(ctx(), user, confirmed, { email: 'ADMIN@example.test' }, start)).rejects.toMatchObject({ code: 'invalid_input' })
    await db.insertInto('users').values({ id: 'a2', role: 'admin', customer_id: null, username: 'admin2', display_name: 'A2',
      password_hash: await hashPassword(password), email: 'da-dung@example.test', email_verified_at: start }).execute()
    await expect(startEmailChange(ctx(), user, confirmed, { email: 'da-dung@example.test' }, start)).rejects.toMatchObject({ code: 'conflict' })

    sent.length = 0
    const change = await startEmailChange(ctx(), user, confirmed, { email: 'Moi@Example.test' }, start)
    expect(change).toMatchObject({ emailHint: 'm***@example.test', currentEmailHint: 'a***@example.test' })
    expect(sent.map(mail => [mail.to, mail.purpose])).toEqual([['moi@example.test', 'email_new'], ['admin@example.test', 'email_current']])
    const [newCode, currentCode] = [sent[0]!.code, sent[1]!.code]

    const other = (code: string) => code === '00000000' ? '11111111' : '00000000'
    await expect(verifyEmailChange(ctx(), user, { challengeId: change.challengeId, code: newCode, currentCode: other(currentCode) }, start))
      .rejects.toThrow(/email hiện tại không đúng/)
    await expect(verifyEmailChange(ctx(), user, { challengeId: change.challengeId, code: newCode }, start)).rejects.toThrow(/email hiện tại/)
    const renewed = await verifyEmailChange(ctx(), user, { challengeId: change.challengeId, code: newCode, currentCode }, start)

    expect(await readSession(db, 'single', signedIn.session.token, start)).toBeNull()
    expect(await readSession(db, 'single', renewed.token, start)).toMatchObject({ email: 'moi@example.test' })
    expect(await db.selectFrom('trusted_devices').selectAll().execute()).toEqual([])
    // Lần đăng nhập sau gửi mã tới email mới.
    const next = await login(ctx(), input({ ip: '10.4.0.2', deviceToken: signedIn.device!.token }), new Date(start.getTime() + otpResendMs))
    expect(next.kind).toBe('otp')
    expect(sent[sent.length - 1]!.to).toBe('moi@example.test')
  })

  it('xóa thiết bị tin cậy', async () => {
    await enableSmtp()
    const start = new Date('2026-12-15T04:00:00Z')
    const devices: string[] = []
    let user: SessionUser | null = null
    for (const [index, ip] of ['10.5.0.1', '10.5.0.2'].entries()) {
      const at = new Date(start.getTime() + index * (otpResendMs + 1000))
      const step = await login(ctx(), input({ ip }), at)
      if (step.kind !== 'otp') throw new Error('Phải hỏi mã')
      const done = await verifyLoginOtp(ctx(), { challengeId: step.challenge.challengeId, code: lastCode(), trustDevice: true, ip }, at)
      devices.push(done.device!.token)
      user = (await readSession(db, 'single', done.session.token, at))!
    }
    const listed = await listTrustedDevices(db, user!, devices[1], start)
    expect(listed).toHaveLength(2)
    expect(await removeTrustedDevices(db, user!, listed.find(device => !device.current)!.id)).toBe(1)
    expect(await listTrustedDevices(db, user!, devices[1], start)).toMatchObject([{ current: true }])
    expect(await removeTrustedDevices(db, user!, 'all')).toBe(1)
  })
})
