import { ER_DUP_ENTRY, mysqlErrno, withTransaction, type Database } from '@crm/db'
import { emailSchema } from './accounts.ts'
import { createSession, type AuthContext, type NewSession, type PasswordConfirmed, type SessionUser } from './auth.ts'
import { digest, issueToken, tokenPattern } from './crypto.ts'
import { UserError } from './errors.ts'
import { MailError, smtpMailer, type SmtpConfig } from './mail.ts'
import { challengeInfo, createOtp, maskEmail, otpHash, otpLifetimeMs, otpMatches, otpMaxAttempts, otpPattern, otpResendMs, type OtpChallengeInfo } from './otp.ts'
import { consume } from './rate-limit.ts'
import { loadSmtp } from './settings/smtp.ts'

/** Trang Tài khoản: email nhận mã đăng nhập và thiết bị tin cậy. */

export interface EmailChallengeInfo extends OtpChallengeInfo {
  /** Có email cũ đã xác minh thì phải nhập thêm mã gửi tới email cũ. */
  currentEmailHint: string | null
}

async function smtpOrFail(ctx: AuthContext): Promise<SmtpConfig> {
  let smtp: SmtpConfig | null
  try { smtp = await loadSmtp(ctx.db, ctx.encryptionKey) } catch (error) {
    if (error instanceof MailError) throw new UserError('not_available', error.message)
    throw error
  }
  if (!smtp) throw new UserError('not_available', 'Chưa cấu hình email gửi mã. Quản trị cần lưu SMTP ở Cài đặt → Email / SMTP trước.')
  return smtp
}

const expired = () => new UserError('invalid_input', 'Mã đã hết hạn hoặc không còn dùng được. Bấm "Đổi email" để nhận mã mới.')

/**
 * Đặt hoặc đổi email nhận mã. Gửi mã tới email mới, và tới email cũ nếu đã có email xác minh,
 * để người lấy được phiên đăng nhập không tự đổi email sang hộp thư của họ.
 */
export async function startEmailChange(ctx: AuthContext, session: SessionUser, confirmed: PasswordConfirmed, input: { email: string },
  now = new Date()): Promise<EmailChallengeInfo> {
  const { db } = ctx
  if (confirmed.userId !== session.userId) throw new UserError('not_allowed', 'Xác nhận mật khẩu không thuộc phiên này.')
  const parsed = emailSchema.safeParse(input.email)
  if (!parsed.success) throw new UserError('invalid_input', parsed.error.issues[0]?.message ?? 'Email không hợp lệ.')
  const email = parsed.data
  const smtp = await smtpOrFail(ctx)
  const user = await db.selectFrom('users').select(['email', 'email_verified_at', 'email_revision', 'password_hash'])
    .where('id', '=', session.userId).executeTakeFirstOrThrow()
  const current = user.email_verified_at ? user.email : null
  if (current === email) throw new UserError('invalid_input', 'Đây đã là email nhận mã của tài khoản.')
  const taken = await db.selectFrom('users').select('id').where('verified_email', '=', email).where('id', '<>', session.userId).executeTakeFirst()
  if (taken) throw new UserError('conflict', 'Email này đã được dùng cho tài khoản khác.')
  const wait = await consume(db, { action: 'email-send', subject: session.userId, max: 3, windowSeconds: 15 * 60 }, now)
  if (wait) throw new UserError('too_many_attempts', 'Đã gửi mã quá nhiều lần. Vui lòng chờ 15 phút rồi thử lại.')

  const challengeId = issueToken()
  const code = createOtp()
  const currentCode = current ? createOtp() : null
  const expiresAt = new Date(now.getTime() + otpLifetimeMs)
  await withTransaction(db, async tx => {
    await tx.selectFrom('users').select('id').where('id', '=', session.userId).forUpdate().execute()
    const recent = await tx.selectFrom('otp_challenges').select('id').where('user_id', '=', session.userId).where('purpose', '=', 'change_email')
      .where('last_sent_at', '>', new Date(now.getTime() - otpResendMs)).executeTakeFirst()
    if (recent) throw new UserError('too_many_attempts', 'Mã vừa được gửi. Vui lòng chờ 60 giây rồi thử lại.')
    await tx.deleteFrom('otp_challenges').where('user_id', '=', session.userId).where('purpose', '=', 'change_email').execute()
    await tx.insertInto('otp_challenges').values({
      id: digest(challengeId), user_id: session.userId, purpose: 'change_email', email,
      code_hash: otpHash(ctx.encryptionKey, challengeId, 'email_new', code),
      current_code_hash: currentCode ? otpHash(ctx.encryptionKey, challengeId, 'email_current', currentCode) : null,
      credential_version: digest(user.password_hash), email_revision: user.email_revision, session_id: session.sessionId,
      remember_me: session.rememberMe ? 1 : 0, attempts: 0, send_revision: 0, last_sent_at: now, expires_at: expiresAt,
    }).execute()
  })
  const mailer = ctx.mailer ?? smtpMailer
  try {
    await mailer.sendOtp(smtp, { to: email, code, purpose: 'email_new' })
    if (current && currentCode) await mailer.sendOtp(smtp, { to: current, code: currentCode, purpose: 'email_current' })
  } catch (error) {
    await db.deleteFrom('otp_challenges').where('id', '=', digest(challengeId)).execute()
    if (error instanceof MailError) throw new UserError('not_available', `Chưa gửi được email chứa mã: ${error.message}`)
    throw error
  }
  return { ...challengeInfo(challengeId, email, expiresAt, now, now), currentEmailHint: current ? maskEmail(current) : null }
}

export interface VerifyEmailInput {
  challengeId: string
  /** Mã gửi tới email mới. */
  code: string
  /** Mã gửi tới email hiện tại, khi đã có email xác minh. */
  currentCode?: string | null
}

/**
 * Xác minh email mới. Mọi phiên khác, thiết bị tin cậy và mã đang chờ của tài khoản đều mất hiệu lực;
 * trả về phiên mới cho trình duyệt đang thao tác.
 */
export async function verifyEmailChange(ctx: AuthContext, session: SessionUser, input: VerifyEmailInput, now = new Date()): Promise<NewSession> {
  const { db } = ctx
  if (!tokenPattern.test(input.challengeId)) throw expired()
  const code = input.code.replace(/\s+/g, '')
  const currentCode = input.currentCode?.replace(/\s+/g, '') ?? ''
  if (!otpPattern.test(code)) throw new UserError('invalid_input', 'Mã gửi tới email mới gồm 8 chữ số.')
  const id = digest(input.challengeId)
  const challenge = await db.selectFrom('otp_challenges').selectAll().where('id', '=', id).where('purpose', '=', 'change_email')
    .where('user_id', '=', session.userId).where('session_id', '=', session.sessionId).executeTakeFirst()
  if (!challenge || challenge.expires_at <= now || challenge.attempts >= otpMaxAttempts) throw expired()
  if (challenge.current_code_hash && !otpPattern.test(currentCode)) throw new UserError('invalid_input', 'Nhập mã 8 chữ số gửi tới email hiện tại.')
  const counted = await db.updateTable('otp_challenges').set(eb => ({ attempts: eb('attempts', '+', 1) }))
    .where('id', '=', id).where('attempts', '<', otpMaxAttempts).where('expires_at', '>', now).executeTakeFirst()
  if (!Number(counted.numUpdatedRows)) throw expired()
  const newOk = otpMatches(challenge.code_hash, otpHash(ctx.encryptionKey, input.challengeId, 'email_new', code))
  const currentOk = !challenge.current_code_hash || otpMatches(challenge.current_code_hash, otpHash(ctx.encryptionKey, input.challengeId, 'email_current', currentCode))
  if (!newOk || !currentOk) {
    const left = otpMaxAttempts - challenge.attempts - 1
    const which = !newOk && !currentOk ? 'Cả hai mã đều không đúng.' : !newOk ? 'Mã gửi tới email mới không đúng.' : 'Mã gửi tới email hiện tại không đúng.'
    throw new UserError('invalid_input', left > 0 ? `${which} Còn ${left} lần thử.` : `${which} Bạn đã nhập sai quá nhiều lần, hãy bấm "Đổi email" để nhận mã mới.`)
  }

  try {
    return await withTransaction(db, async tx => {
      const user = await tx.selectFrom('users').select(['password_hash', 'email_revision']).where('id', '=', session.userId).forUpdate().executeTakeFirstOrThrow()
      if (digest(user.password_hash) !== challenge.credential_version || user.email_revision !== challenge.email_revision) {
        throw new UserError('conflict', 'Mật khẩu hoặc email vừa được đổi ở nơi khác. Tải lại trang rồi thử lại.')
      }
      const consumed = await tx.deleteFrom('otp_challenges').where('id', '=', id).where('send_revision', '=', challenge.send_revision).executeTakeFirst()
      if (!Number(consumed.numDeletedRows)) throw expired()
      const revision = user.email_revision + 1
      await tx.updateTable('users').set({ email: challenge.email, email_verified_at: now, email_revision: revision }).where('id', '=', session.userId).execute()
      await tx.deleteFrom('otp_challenges').where('user_id', '=', session.userId).execute()
      await tx.deleteFrom('trusted_devices').where('user_id', '=', session.userId).execute()
      await tx.deleteFrom('sessions').where('user_id', '=', session.userId).execute()
      return createSession(tx, { id: session.userId, passwordHash: user.password_hash, emailRevision: revision }, session.rememberMe, now)
    })
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new UserError('conflict', 'Email này vừa được dùng cho tài khoản khác.')
    throw error
  }
}

export interface TrustedDevice {
  id: string
  label: string
  lastUsedAt: Date
  expiresAt: Date
  /** Thiết bị đang dùng. */
  current: boolean
}

/** Chỉ liệt kê thiết bị còn dùng được: đổi mật khẩu hoặc email làm thiết bị cũ hết hiệu lực. */
export async function listTrustedDevices(db: Database, session: SessionUser, currentDeviceToken?: string, now = new Date()): Promise<TrustedDevice[]> {
  const user = await db.selectFrom('users').select(['password_hash', 'email_revision']).where('id', '=', session.userId).executeTakeFirstOrThrow()
  const rows = await db.selectFrom('trusted_devices').select(['id', 'label', 'last_used_at', 'expires_at'])
    .where('user_id', '=', session.userId).where('credential_version', '=', digest(user.password_hash))
    .where('email_revision', '=', user.email_revision).where('expires_at', '>', now).orderBy('last_used_at', 'desc').limit(100).execute()
  const current = currentDeviceToken && tokenPattern.test(currentDeviceToken) ? digest(currentDeviceToken) : null
  return rows.map(row => ({ id: row.id, label: row.label, lastUsedAt: row.last_used_at, expiresAt: row.expires_at, current: row.id === current }))
}

/** Xóa một thiết bị, hoặc tất cả. Lần đăng nhập sau trên thiết bị đó phải nhập mã. */
export async function removeTrustedDevices(db: Database, session: SessionUser, which: string | 'all'): Promise<number> {
  let query = db.deleteFrom('trusted_devices').where('user_id', '=', session.userId)
  if (which !== 'all') query = query.where('id', '=', which)
  const result = await query.executeTakeFirst()
  return Number(result.numDeletedRows)
}
