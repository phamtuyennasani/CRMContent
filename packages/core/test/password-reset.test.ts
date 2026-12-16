import { afterEach, beforeEach, expect, it } from 'vitest'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import {
  applyMode, confirmPassword, createAdmin, digest, hashPassword, login, MailError, otpHash, passwordResetSeconds,
  readSession, requestPasswordReset, resetPassword, saveSmtpSettings, verifyLoginOtp, verifyPassword,
  type AuthContext, type OtpMessage,
} from '../src/index.ts'

const start = new Date('2026-12-15T03:00:00Z')
const after = (seconds: number) => new Date(start.getTime() + seconds * 1000)
const account = { username: 'admin', password: 'mat-khau-hien-tai', email: 'admin@example.test' }
const ip = '10.0.0.1'
const next = 'mat-khau-sau-khi-khoi-phuc'

describeDb('Quên mật khẩu', () => {
  let ctx: AuthContext & { publicUrl: URL }
  const sent: OtpMessage[] = []
  const request = (at = start, username = account.username) => requestPasswordReset(ctx, { username, ip }, at)

  function fromEmail() {
    const mail = sent.at(-1)
    if (mail?.purpose !== 'password_reset' || !mail.resetUrl) throw new Error('Chưa nhận được thư đặt lại mật khẩu')
    const url = new URL(mail.resetUrl)
    expect(url.origin).toBe(ctx.publicUrl.origin)
    expect(url.pathname).toBe('/dat-lai-mat-khau')
    expect(url.search).toBe('')
    expect(url.hash).toMatch(/^#token=[\w-]{43}$/)
    expect(mail.code).toMatch(/^\d{8}$/)
    return { token: url.hash.slice('#token='.length), code: mail.code, password: next, confirm: next, ip }
  }

  beforeEach(async () => {
    const { db } = await freshDatabase()
    sent.length = 0
    ctx = {
      db, mode: 'single', encryptionKey: Buffer.alloc(32, 3), publicUrl: new URL('https://crm.example.test'),
      mailer: { async sendOtp(_, mail) { sent.push(mail) }, async verify() {} },
    }
    await applyMode(db, ctx.mode)
    await createAdmin(db, account)
    const first = await login(ctx, { ...account, remember: false, ip }, start)
    if (first.kind !== 'session') throw new Error('Chưa cấu hình SMTP')
    const user = (await readSession(db, ctx.mode, first.session.token, start))!
    await saveSmtpSettings(db, ctx.encryptionKey, await confirmPassword(db, user, account.password, start), {
      revision: 0, values: { host: 'smtp.example.test', port: 465, security: 'ssl', fromEmail: 'crm@example.test', username: '' },
    })
  })
  afterEach(async () => { await ctx?.db.destroy() })

  it('chỉ lưu dạng băm, mở link không tiêu thụ mã, đổi xong thu hồi mọi phiên và thiết bị cũ', async () => {
    const step = await login(ctx, { ...account, ip, remember: true }, start)
    if (step.kind !== 'otp') throw new Error('Thiết bị mới phải xác minh OTP')
    const old = await verifyLoginOtp(ctx, {
      challengeId: step.challenge.challengeId, code: sent.at(-1)!.code, trustDevice: true, ip,
    }, start)
    expect(old.device).toBeDefined()
    await request(start, ' ADMIN ')
    expect(sent.at(-1)?.to).toBe(account.email)
    const input = fromEmail()
    const { token, code } = input
    const row = await ctx.db.selectFrom('otp_challenges').selectAll().where('purpose', '=', 'password_reset').executeTakeFirstOrThrow()
    expect(row.id).toBe(digest(token))
    expect(row.code_hash).toBe(otpHash(ctx.encryptionKey, token, 'password_reset', code))
    expect(await passwordResetSeconds(ctx, token, start)).toBe(600)
    expect(await passwordResetSeconds(ctx, token, after(25))).toBe(575)
    await expect(verifyLoginOtp(ctx, { challengeId: token, code, trustDevice: true, ip }, after(25)))
      .rejects.toMatchObject({ code: 'otp_expired' })
    expect(await readSession(ctx.db, ctx.mode, old.session.token, after(25))).not.toBeNull()
    await resetPassword(ctx, input, after(26))
    expect(await passwordResetSeconds(ctx, token, after(27))).toBe(0)
    await expect(resetPassword(ctx, input, after(27))).rejects.toMatchObject({ code: 'otp_expired' })
    expect(await ctx.db.selectFrom('sessions').select('id').execute()).toEqual([])
    expect(await ctx.db.selectFrom('trusted_devices').select('id').execute()).toEqual([])
    await expect(login(ctx, { ...account, ip, remember: false }, after(90))).rejects.toMatchObject({ code: 'invalid_credentials' })
    const fresh = await login(ctx, { ...account, password: next, remember: false, deviceToken: old.device!.token, ip }, after(90))
    expect(fresh.kind).toBe('otp')
  })

  it('từ chối mật khẩu yếu, hai lần nhập khác nhau hoặc trùng mật khẩu cũ mà vẫn cho sửa lại', async () => {
    await request()
    const input = fromEmail()
    for (const confirm of ['', 'xac-nhan-khong-khop']) {
      await expect(resetPassword(ctx, { ...input, confirm }, start)).rejects.toMatchObject({ code: 'invalid_password' })
    }
    await expect(resetPassword(ctx, { ...input, password: 'ngan', confirm: 'ngan' }, start))
      .rejects.toMatchObject({ code: 'invalid_password' })
    await expect(resetPassword(ctx, { ...input, password: account.password, confirm: account.password }, start))
      .rejects.toMatchObject({ code: 'same_password' })
    await resetPassword(ctx, input, start)
  })

  it('chỉ một lần đổi thành công khi hai yêu cầu cùng dùng link và mã hợp lệ', async () => {
    await request()
    const input = fromEmail()
    const passwords = [next, next + '-khac']
    const results = await Promise.allSettled(passwords.map(password =>
      resetPassword(ctx, { ...input, password, confirm: password }, start)))
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    expect(results.find(r => r.status === 'rejected')).toMatchObject({ reason: { code: 'otp_expired' } })
    const winner = passwords[results.findIndex(r => r.status === 'fulfilled')]!
    const user = await ctx.db.selectFrom('users').select('password_hash').executeTakeFirstOrThrow()
    expect(await verifyPassword(winner, user.password_hash)).toBe(true)
  })

  it('chờ 60 giây mới gửi lại, thu hồi link trước và hết hạn đúng 10 phút sau khi gửi', async () => {
    await request()
    const old = fromEmail()
    await request(after(59))
    expect(sent).toHaveLength(1)
    expect(await passwordResetSeconds(ctx, old.token, after(59))).toBe(541)
    await request(after(60))
    expect(sent).toHaveLength(2)
    const fresh = fromEmail()
    expect(fresh.token).not.toBe(old.token)
    await expect(resetPassword(ctx, old, after(61))).rejects.toMatchObject({ code: 'otp_expired' })
    expect(await passwordResetSeconds(ctx, fresh.token, after(659))).toBe(1)
    expect(await passwordResetSeconds(ctx, fresh.token, after(660))).toBe(0)
    await expect(resetPassword(ctx, fresh, after(660))).rejects.toMatchObject({ code: 'otp_expired' })
  })

  it('đòi hỏi cả link và OTP, khóa link sau 5 lần sai kể cả khi đổi IP', async () => {
    await request()
    const input = fromEmail()
    await expect(resetPassword(ctx, { ...input, token: 'x'.repeat(43) }, start)).rejects.toMatchObject({ code: 'otp_expired' })
    const code = input.code === '00000000' ? '11111111' : '00000000'
    for (let i = 1; i <= 5; i++) {
      await expect(resetPassword(ctx, { ...input, code, ip: '10.1.0.' + i }, start))
        .rejects.toMatchObject({ code: i === 5 ? 'otp_expired' : 'otp_invalid' })
    }
    expect(await passwordResetSeconds(ctx, input.token, start)).toBe(0)
    await expect(resetPassword(ctx, input, start)).rejects.toMatchObject({ code: 'otp_expired' })
  })

  it('từ chối link nếu mật khẩu, email hoặc trạng thái tài khoản thay đổi sau khi gửi', async () => {
    const changes = [{ password_hash: await hashPassword(next + '-khac') }, { email_revision: 2 }, { enabled: 0 }]
    for (const [i, change] of changes.entries()) {
      const now = after(65 * i)
      await request(now)
      expect(sent).toHaveLength(i + 1)
      const input = fromEmail()
      await ctx.db.updateTable('users').set(change).execute()
      expect(await passwordResetSeconds(ctx, input.token, now)).toBe(0)
      await expect(resetPassword(ctx, input, now)).rejects.toMatchObject({ code: 'otp_expired' })
    }
  })

  it('xử lý giống nhau khi tên đăng nhập không tồn tại, bị khóa hoặc chưa có email xác minh', async () => {
    await expect(request(start, 'khong-co')).resolves.toBeUndefined()
    await ctx.db.updateTable('users').set({ enabled: 0 }).execute()
    await expect(request()).resolves.toBeUndefined()
    await ctx.db.updateTable('users').set({ enabled: 1, email_verified_at: null }).execute()
    await expect(request()).resolves.toBeUndefined()
    expect(sent).toHaveLength(0)
    expect(await ctx.db.selectFrom('otp_challenges').select('id').execute()).toEqual([])
  })

  it('chỉ cho khách khôi phục ở chế độ công ty, không ảnh hưởng phiên quản trị', async () => {
    const customer = await ctx.db.selectFrom('customers').select('id').executeTakeFirstOrThrow()
    await ctx.db.insertInto('users').values({
      id: 'khach', role: 'customer', customer_id: customer.id, username: 'khach', display_name: 'Khách',
      password_hash: await hashPassword(account.password), email: 'khach@example.test', email_verified_at: start,
    }).execute()
    await request(start, 'khach')
    expect(sent).toHaveLength(0)
    const company = { ...ctx, mode: 'company' as const }
    await requestPasswordReset(company, { username: 'khach', ip }, after(65))
    expect(sent.at(-1)?.to).toBe('khach@example.test')
    const input = fromEmail()
    expect(await passwordResetSeconds(ctx, input.token, after(66))).toBe(0)
    await resetPassword(company, input, after(67))
    expect(await ctx.db.selectFrom('sessions').select('id').execute()).toHaveLength(1)
  })

  it('hai lần bấm gửi đồng thời chỉ cấp một link và không hủy mã đăng nhập đang chờ', async () => {
    const loginStep = await login(ctx, { ...account, remember: false, ip }, start)
    if (loginStep.kind !== 'otp') throw new Error('Thiếu mã đăng nhập')
    const loginCode = sent.at(-1)!.code
    await Promise.all([request(), request()])
    expect(sent.map(mail => mail.purpose)).toEqual(['login', 'password_reset'])
    expect(await passwordResetSeconds(ctx, fromEmail().token, start)).toBe(600)
    await expect(verifyLoginOtp(ctx, {
      challengeId: loginStep.challenge.challengeId, code: loginCode, trustDevice: false, ip,
    }, start)).resolves.toHaveProperty('session')
  })

  it('giới hạn yêu cầu theo tài khoản kể cả khi đổi IP, vẫn dùng được thư cuối', async () => {
    for (let i = 0; i < 6; i++) {
      await requestPasswordReset(ctx, { username: account.username, ip: '10.1.0.' + i }, after(i * 65))
    }
    expect(sent).toHaveLength(5)
    await resetPassword(ctx, fromEmail(), after(330))
  })

  it('gửi email thất bại không để lại link hoạt động', async () => {
    ctx.mailer!.sendOtp = async () => { throw new MailError('mail_connect', 'Lỗi SMTP') }
    await expect(request()).rejects.toMatchObject({ code: 'mail_unavailable' })
    expect(await ctx.db.selectFrom('otp_challenges').select('id').execute()).toEqual([])
  })
})
