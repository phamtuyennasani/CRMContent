import { withTransaction, type Database, type Tx } from '@crm/db'
import { digest, hashPassword, issueToken, tokenPattern, verifyPassword } from './crypto.ts'
import { passwordSchema, usernameSchema } from './accounts.ts'
import { UserError } from './errors.ts'
import { MailError, smtpMailer, type Mailer, type SmtpConfig } from './mail.ts'
import { roleAllowed, type CrmMode, type Role } from './mode.ts'
import {
  challengeInfo, createOtp, deviceLabel, otpHash, otpLifetimeMs, otpMatches, otpMaxAttempts, otpPattern, otpResendMs,
  trustedDeviceMaxAgeSeconds, type OtpChallengeInfo,
} from './otp.ts'
import { consume } from './rate-limit.ts'
import { loadSmtp } from './settings/smtp.ts'

export const sessionMaxAgeSeconds = 12 * 60 * 60
export const rememberedMaxAgeSeconds = 30 * 24 * 60 * 60
export const sessionIdleSeconds = 30 * 60
export const rememberedIdleSeconds = 7 * 24 * 60 * 60
/** Ghi lại thời điểm hoạt động tối đa một lần mỗi phút, để mỗi trang không thành một lệnh UPDATE. */
const touchIntervalMs = 60_000

export type AuthErrorCode = 'invalid_credentials' | 'too_many_attempts' | 'account_disabled' | 'account_not_allowed' | 'busy'
  | 'wrong_password' | 'invalid_password' | 'same_password' | 'otp_invalid' | 'otp_expired' | 'otp_wait' | 'mail_unavailable'

export class AuthError extends Error {
  override name = 'AuthError'
  readonly code: AuthErrorCode
  readonly retryAfterSeconds: number | undefined
  constructor(code: AuthErrorCode, message: string, retryAfterSeconds?: number) {
    super(message)
    this.code = code
    this.retryAfterSeconds = retryAfterSeconds
  }
}

export interface SessionUser {
  sessionId: string
  userId: string
  username: string
  displayName: string
  email: string | null
  role: Role
  customerId: string | null
  rememberMe: boolean
  csrfToken: string
}

export interface NewSession {
  token: string
  expiresAt: Date
  /** Chỉ có khi chọn ghi nhớ đăng nhập; không có thì cookie hết khi đóng trình duyệt. */
  cookieMaxAgeSeconds?: number
}

// scrypt dùng chung luồng của libuv. Từ chối bớt thay vì xếp hàng không giới hạn.
let activePasswordWork = 0
async function passwordWork<T>(task: () => Promise<T>): Promise<T> {
  if (activePasswordWork >= 4) throw new AuthError('busy', 'Hệ thống đang bận xác thực. Vui lòng thử lại sau vài giây.', 2)
  activePasswordWork++
  try { return await task() } finally { activePasswordWork-- }
}

let dummyHash: Promise<string> | undefined
/** Tốn cùng thời gian khi tên đăng nhập không tồn tại, để không lộ tài khoản nào có thật. */
const comparisonHash = () => (dummyHash ??= hashPassword('not-a-real-password'))

const invalidCredentials = () => new AuthError('invalid_credentials', 'Tên đăng nhập hoặc mật khẩu không đúng.')

export interface AuthContext {
  db: Database
  mode: CrmMode
  /** Băm mã OTP và đọc mật khẩu SMTP. */
  encryptionKey: Buffer
  /** Thay được trong test. */
  mailer?: Mailer
}

export interface LoginInput {
  username: string
  password: string
  remember: boolean
  ip: string
  previousToken?: string | undefined
  /** Cookie thiết bị tin cậy: có và còn hạn thì không hỏi OTP. */
  deviceToken?: string | undefined
  /** Đặt tên cho thiết bị tin cậy. */
  userAgent?: string | undefined
}

/**
 * Đăng nhập xong ngay, hoặc cần nhập mã gửi qua email. Mã chỉ được hỏi khi đã lưu SMTP,
 * tài khoản có email đã xác minh và thiết bị chưa được tin cậy. Tài khoản chưa có email
 * (ví dụ tài khoản khách mới cấp) vẫn đăng nhập bằng mật khẩu, rồi thêm email ở trang Tài khoản.
 */
export type LoginResult =
  | { kind: 'session', session: NewSession }
  | { kind: 'otp', challenge: OtpChallengeInfo }

/** Cookie thiết bị tin cậy, tạo khi chọn "Không hỏi lại OTP trên thiết bị này trong 30 ngày". */
export interface TrustedDeviceCookie {
  token: string
  maxAgeSeconds: number
}

/** Phiên nhập mã không còn dùng được: giao diện quay về bước mật khẩu. */
const otpGone = (message = 'Mã không còn hiệu lực. Đăng nhập lại để nhận mã mới.') => new AuthError('otp_expired', message)
const mailUnavailable = () => new AuthError('mail_unavailable', 'Hệ thống chưa gửi được email chứa mã. Vui lòng thử lại sau ít phút hoặc liên hệ quản trị viên.')

async function smtpFor(ctx: AuthContext): Promise<SmtpConfig | null> {
  try { return await loadSmtp(ctx.db, ctx.encryptionKey) } catch (error) {
    if (error instanceof MailError) throw mailUnavailable()
    throw error
  }
}

const verifiedEmail = (user: { email: string | null, email_verified_at: Date | null }) => user.email_verified_at ? user.email : null

/** Chỉ bỏ OTP đăng nhập trong bản dev. Việc xác minh khi đổi email vẫn hoạt động. */
export function loginOtpEnabled(): boolean {
  return process.env.NODE_ENV !== 'development'
}

export async function login(ctx: AuthContext, input: LoginInput, now = new Date()): Promise<LoginResult> {
  const { db, mode } = ctx
  const username = input.username.trim().toLowerCase()
  if (!/^[\w.@-]{3,100}$/.test(username) || !input.password || input.password.length > 256) throw invalidCredentials()

  // Không khóa tài khoản chỉ vì biết tên đăng nhập: giới hạn chặt theo IP và tên,
  // giới hạn theo tên chỉ là lớp chặn cuối khi kẻ tấn công đổi IP liên tục.
  const waits = await Promise.all([
    consume(db, { action: 'login-ip', subject: input.ip, max: 30, windowSeconds: 15 * 60 }, now),
    consume(db, { action: 'login-ip-user', subject: `${input.ip}|${username}`, max: 10, windowSeconds: 15 * 60 }, now),
    consume(db, { action: 'login-user', subject: username, max: 50, windowSeconds: 60 * 60 }, now),
  ])
  const wait = Math.max(...waits)
  if (wait) throw new AuthError('too_many_attempts', 'Bạn đã thử quá nhiều lần. Vui lòng chờ rồi thử lại.', wait)

  const user = await db.selectFrom('users')
    .select(['id', 'role', 'customer_id', 'password_hash', 'enabled', 'email', 'email_verified_at', 'email_revision'])
    .where('username', '=', username).executeTakeFirst()
  const valid = await passwordWork(() => verifyPassword(input.password, user?.password_hash ?? '').then(async ok => {
    if (!user) await verifyPassword(input.password, await comparisonHash())
    return ok
  }))
  if (!user || !valid) throw invalidCredentials()
  if (!user.enabled) throw new AuthError('account_disabled', 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.')
  if (!roleAllowed(mode, user.role)) throw new AuthError('account_not_allowed', 'Tài khoản này không dùng được trên CRM hiện tại. Vui lòng liên hệ quản trị viên.')

  const email = verifiedEmail(user)
  const smtp = email && loginOtpEnabled() ? await smtpFor(ctx) : null
  const credentialVersion = digest(user.password_hash)
  const direct = await withTransaction(db, async tx => {
    if (smtp && email) {
      const device = input.deviceToken && tokenPattern.test(input.deviceToken)
        ? await tx.updateTable('trusted_devices').set({ last_used_at: now })
          .where('id', '=', digest(input.deviceToken)).where('user_id', '=', user.id).where('credential_version', '=', credentialVersion)
          .where('email_revision', '=', user.email_revision).where('expires_at', '>', now).executeTakeFirst()
        : undefined
      if (!Number(device?.numUpdatedRows ?? 0)) return null
    }
    if (input.previousToken && tokenPattern.test(input.previousToken)) {
      await tx.deleteFrom('sessions').where('id', '=', digest(input.previousToken)).execute()
    }
    return createSession(tx, { id: user.id, passwordHash: user.password_hash, emailRevision: user.email_revision }, input.remember, now)
  })
  if (direct) return { kind: 'session', session: direct }

  // Thiết bị mới: gửi mã 8 số tới email đã xác minh.
  const sends = await consume(db, { action: 'otp-send', subject: user.id, max: 5, windowSeconds: 15 * 60 }, now)
  if (sends) throw new AuthError('too_many_attempts', 'Đã gửi mã quá nhiều lần. Vui lòng chờ rồi đăng nhập lại.', sends)
  const challengeId = issueToken()
  const code = createOtp()
  const expiresAt = new Date(now.getTime() + otpLifetimeMs)
  await withTransaction(db, async tx => {
    // Khóa tài khoản để hai lần đăng nhập cùng lúc không gửi hai mã.
    await tx.selectFrom('users').select('id').where('id', '=', user.id).forUpdate().execute()
    const recent = await tx.selectFrom('otp_challenges').select('last_sent_at').where('user_id', '=', user.id).where('purpose', '=', 'login')
      .where('last_sent_at', '>', new Date(now.getTime() - otpResendMs)).orderBy('last_sent_at', 'desc').executeTakeFirst()
    if (recent) {
      const seconds = Math.max(1, Math.ceil((recent.last_sent_at.getTime() + otpResendMs - now.getTime()) / 1000))
      throw new AuthError('otp_wait', 'Mã đăng nhập vừa được gửi tới email. Vui lòng chờ rồi đăng nhập lại để nhận mã mới.', seconds)
    }
    // Mỗi tài khoản chỉ có một mã đăng nhập còn dùng được.
    await tx.deleteFrom('otp_challenges').where('user_id', '=', user.id).where('purpose', '=', 'login').execute()
    await tx.insertInto('otp_challenges').values({
      id: digest(challengeId), user_id: user.id, purpose: 'login', email: email!, code_hash: otpHash(ctx.encryptionKey, challengeId, 'login', code),
      credential_version: credentialVersion, email_revision: user.email_revision,
      session_id: input.previousToken && tokenPattern.test(input.previousToken) ? digest(input.previousToken) : null,
      remember_me: input.remember ? 1 : 0, device_label: deviceLabel(input.userAgent), attempts: 0, send_revision: 0,
      last_sent_at: now, expires_at: expiresAt,
    }).execute()
  })
  try {
    await (ctx.mailer ?? smtpMailer).sendOtp(smtp!, { to: email!, code, purpose: 'login' })
  } catch (error) {
    await db.deleteFrom('otp_challenges').where('id', '=', digest(challengeId)).execute()
    if (error instanceof MailError) throw mailUnavailable()
    throw error
  }
  return { kind: 'otp', challenge: challengeInfo(challengeId, email!, expiresAt, now, now) }
}

export interface VerifyOtpInput {
  challengeId: string
  code: string
  /** "Không hỏi lại OTP trên thiết bị này trong 30 ngày". */
  trustDevice: boolean
  ip: string
}

/** Bước 2 của đăng nhập: nhập mã. Sai quá 5 lần thì phải đăng nhập lại để nhận mã mới. */
export async function verifyLoginOtp(ctx: AuthContext, input: VerifyOtpInput, now = new Date()): Promise<{ session: NewSession, device?: TrustedDeviceCookie }> {
  if (!loginOtpEnabled()) throw otpGone('Bản phát triển chỉ cần đăng nhập bằng mật khẩu.')
  const { db } = ctx
  const code = input.code.replace(/\s+/g, '')
  if (!tokenPattern.test(input.challengeId)) throw otpGone()
  if (!otpPattern.test(code)) throw new AuthError('otp_invalid', 'Mã gồm 8 chữ số.')
  const wait = await consume(db, { action: 'otp-verify-ip', subject: input.ip, max: 30, windowSeconds: 15 * 60 }, now)
  if (wait) throw new AuthError('too_many_attempts', 'Bạn đã thử quá nhiều lần. Vui lòng chờ rồi thử lại.', wait)

  const id = digest(input.challengeId)
  const challenge = await db.selectFrom('otp_challenges').selectAll().where('id', '=', id).where('purpose', '=', 'login').executeTakeFirst()
  if (!challenge) throw otpGone()
  if (challenge.expires_at <= now) throw new AuthError('otp_expired', 'Mã đã hết hạn. Đăng nhập lại để nhận mã mới.')
  const exhausted = () => new AuthError('too_many_attempts', 'Bạn đã nhập sai quá nhiều lần. Đăng nhập lại để nhận mã mới.')
  if (challenge.attempts >= otpMaxAttempts) throw exhausted()
  // Tăng số lần thử trước khi so mã, để các yêu cầu song song không thử quá giới hạn.
  const counted = await db.updateTable('otp_challenges').set(eb => ({ attempts: eb('attempts', '+', 1) }))
    .where('id', '=', id).where('attempts', '<', otpMaxAttempts).where('expires_at', '>', now).executeTakeFirst()
  if (!Number(counted.numUpdatedRows)) throw exhausted()
  if (!otpMatches(challenge.code_hash, otpHash(ctx.encryptionKey, input.challengeId, 'login', code))) {
    const left = otpMaxAttempts - challenge.attempts - 1
    throw left > 0 ? new AuthError('otp_invalid', `Mã không đúng. Còn ${left} lần thử.`) : exhausted()
  }

  return withTransaction(db, async tx => {
    const user = await tx.selectFrom('users').select(['id', 'role', 'enabled', 'password_hash', 'email', 'email_verified_at', 'email_revision'])
      .where('id', '=', challenge.user_id).forUpdate().executeTakeFirst()
    if (!user || !user.enabled) throw new AuthError('account_disabled', 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.')
    if (!roleAllowed(ctx.mode, user.role)) throw new AuthError('account_not_allowed', 'Tài khoản này không dùng được trên CRM hiện tại. Vui lòng liên hệ quản trị viên.')
    if (digest(user.password_hash) !== challenge.credential_version || user.email_revision !== challenge.email_revision || verifiedEmail(user) !== challenge.email) {
      throw otpGone('Mật khẩu hoặc email của tài khoản vừa thay đổi. Đăng nhập lại.')
    }
    const consumed = await tx.deleteFrom('otp_challenges').where('id', '=', id).where('send_revision', '=', challenge.send_revision).executeTakeFirst()
    if (!Number(consumed.numDeletedRows)) throw otpGone()
    if (challenge.session_id) await tx.deleteFrom('sessions').where('id', '=', challenge.session_id).execute()
    let device: TrustedDeviceCookie | undefined
    if (input.trustDevice) {
      device = { token: issueToken(), maxAgeSeconds: trustedDeviceMaxAgeSeconds }
      await tx.insertInto('trusted_devices').values({
        id: digest(device.token), user_id: user.id, label: challenge.device_label ?? 'Thiết bị không rõ',
        credential_version: challenge.credential_version, email_revision: user.email_revision,
        last_used_at: now, expires_at: new Date(now.getTime() + trustedDeviceMaxAgeSeconds * 1000), created_at: now,
      }).execute()
    }
    const session = await createSession(tx, { id: user.id, passwordHash: user.password_hash, emailRevision: user.email_revision }, challenge.remember_me === 1, now)
    return { session, ...(device ? { device } : {}) }
  })
}

/** "Gửi lại mã" sau 60 giây. Mã cũ hết hiệu lực, số lần thử và thời hạn tính lại từ đầu. */
export async function resendLoginOtp(ctx: AuthContext, input: { challengeId: string }, now = new Date()): Promise<OtpChallengeInfo> {
  if (!loginOtpEnabled()) throw otpGone('Bản phát triển chỉ cần đăng nhập bằng mật khẩu.')
  const { db } = ctx
  const gone = () => new AuthError('otp_expired', 'Phiên nhập mã đã hết. Đăng nhập lại để nhận mã mới.')
  if (!tokenPattern.test(input.challengeId)) throw gone()
  const id = digest(input.challengeId)
  const challenge = await db.selectFrom('otp_challenges').selectAll().where('id', '=', id).where('purpose', '=', 'login').executeTakeFirst()
  if (!challenge || challenge.expires_at <= now || challenge.attempts >= otpMaxAttempts) throw gone()
  const cooldown = Math.ceil((challenge.last_sent_at.getTime() + otpResendMs - now.getTime()) / 1000)
  if (cooldown > 0) throw new AuthError('otp_wait', 'Vui lòng chờ rồi bấm "Gửi lại mã".', cooldown)
  const sends = await consume(db, { action: 'otp-send', subject: challenge.user_id, max: 5, windowSeconds: 15 * 60 }, now)
  if (sends) throw new AuthError('too_many_attempts', 'Đã gửi mã quá nhiều lần. Vui lòng chờ rồi thử lại.', sends)
  const user = await db.selectFrom('users').select(['enabled', 'password_hash', 'email', 'email_verified_at', 'email_revision'])
    .where('id', '=', challenge.user_id).executeTakeFirst()
  if (!user?.enabled || digest(user.password_hash) !== challenge.credential_version || user.email_revision !== challenge.email_revision || verifiedEmail(user) !== challenge.email) throw gone()
  const smtp = await smtpFor(ctx)
  if (!smtp) throw gone()

  const code = createOtp()
  const expiresAt = new Date(now.getTime() + otpLifetimeMs)
  const updated = await db.updateTable('otp_challenges').set(eb => ({
    code_hash: otpHash(ctx.encryptionKey, input.challengeId, 'login', code), attempts: 0, last_sent_at: now, expires_at: expiresAt,
    send_revision: eb('send_revision', '+', 1),
  })).where('id', '=', id).where('send_revision', '=', challenge.send_revision).executeTakeFirst()
  if (!Number(updated.numUpdatedRows)) throw new AuthError('otp_wait', 'Mã vừa được gửi lại. Kiểm tra email.', Math.ceil(otpResendMs / 1000))
  try {
    await (ctx.mailer ?? smtpMailer).sendOtp(smtp, { to: challenge.email, code, purpose: 'login' })
  } catch (error) {
    await db.deleteFrom('otp_challenges').where('id', '=', id).execute()
    if (error instanceof MailError) throw mailUnavailable()
    throw error
  }
  return challengeInfo(input.challengeId, challenge.email, expiresAt, now, now)
}

/** Chỉ gửi tới địa chỉ đã xác minh. Không để yêu cầu quên mật khẩu làm gián đoạn mã đăng nhập. */
export async function requestPasswordReset(ctx: AuthContext & { publicUrl: URL }, input: { username: string, ip: string }, now = new Date()): Promise<void> {
  const { db } = ctx
  const username = usernameSchema.safeParse(input.username)
  if (!username.success) return
  if (await consume(db, { action: 'reset-send-ip', subject: input.ip, max: 20, windowSeconds: 900 }, now)) return
  if (await consume(db, { action: 'reset-send', subject: username.data, max: 5, windowSeconds: 900 }, now)) return
  const smtp = await smtpFor(ctx)
  if (!smtp) throw mailUnavailable()

  const token = issueToken()
  const id = digest(token)
  const code = createOtp()
  const email = await withTransaction(db, async tx => {
    // Cùng thứ tự khóa với bước đổi mật khẩu. Hai yêu cầu đồng thời chỉ gửi một thư.
    const user = await tx.selectFrom('users')
      .select(['id', 'enabled', 'role', 'verified_email', 'email_revision', 'password_hash'])
      .where('username', '=', username.data).forUpdate().executeTakeFirst()
    if (!user?.enabled || !user.verified_email || !roleAllowed(ctx.mode, user.role)) return
    const recent = await tx.selectFrom('otp_challenges').select('id')
      .where('user_id', '=', user.id).where('purpose', '=', 'password_reset')
      .where('last_sent_at', '>', new Date(now.getTime() - otpResendMs)).executeTakeFirst()
    if (recent) return
    await tx.deleteFrom('otp_challenges').where('user_id', '=', user.id).where('purpose', '=', 'password_reset').execute()
    await tx.insertInto('otp_challenges').values({
      id, user_id: user.id, purpose: 'password_reset', email: user.verified_email,
      code_hash: otpHash(ctx.encryptionKey, token, 'password_reset', code),
      credential_version: digest(user.password_hash), email_revision: user.email_revision,
      last_sent_at: now, expires_at: new Date(now.getTime() + otpLifetimeMs),
    }).execute()
    return user.verified_email
  })
  if (!email) return

  // Fragment không đi vào URL của HTTP GET. Mở thư hoặc xem trước liên kết chưa tiêu thụ mã.
  const resetUrl = new URL('/dat-lai-mat-khau#token=' + token, ctx.publicUrl).href
  try {
    await (ctx.mailer ?? smtpMailer).sendOtp(smtp, { to: email, purpose: 'password_reset', code, resetUrl })
  } catch (error) {
    await db.deleteFrom('otp_challenges').where('id', '=', id).execute()
    if (error instanceof MailError) throw mailUnavailable()
    throw error
  }
}

async function readPasswordReset(ctx: AuthContext, token: string, now: Date) {
  if (!tokenPattern.test(token)) return
  const row = await ctx.db.selectFrom('otp_challenges as c').innerJoin('users as u', 'u.id', 'c.user_id')
    .select(['c.id', 'c.user_id', 'c.code_hash', 'c.credential_version', 'c.email_revision', 'c.email', 'c.expires_at',
      'u.role', 'u.password_hash', 'u.verified_email'])
    .where('c.id', '=', digest(token)).where('c.purpose', '=', 'password_reset')
    .where('c.expires_at', '>', now).where('c.attempts', '<', otpMaxAttempts)
    .where('u.enabled', '=', 1).whereRef('u.email_revision', '=', 'c.email_revision').executeTakeFirst()
  if (row && roleAllowed(ctx.mode, row.role) && row.verified_email === row.email && digest(row.password_hash) === row.credential_version) return row
}

export async function passwordResetSeconds(ctx: AuthContext, token: string, now = new Date()): Promise<number> {
  const row = await readPasswordReset(ctx, token, now)
  return row ? Math.ceil((row.expires_at.getTime() - now.getTime()) / 1000) : 0
}

const resetExpired = () => otpGone('Liên kết đã hết hạn hoặc không còn hiệu lực. Vui lòng yêu cầu liên kết mới.')

export interface PasswordResetInput {
  token: string
  code: string
  password: string
  confirm: string
  ip: string
}

export async function resetPassword(ctx: AuthContext, input: PasswordResetInput, now?: Date): Promise<void> {
  const { db } = ctx
  const at = now ?? new Date()
  const wait = await consume(db, { action: 'reset-verify-ip', subject: input.ip, max: 30, windowSeconds: 900 }, at)
  if (wait) throw new AuthError('too_many_attempts', 'Bạn đã thử quá nhiều lần. Vui lòng thử lại sau.', wait)
  const challenge = await readPasswordReset(ctx, input.token, at)
  if (!challenge) throw resetExpired()
  const parsed = passwordSchema.safeParse(input.password)
  if (!parsed.success) throw new AuthError('invalid_password', parsed.error.issues[0]?.message ?? 'Mật khẩu mới không hợp lệ.')
  if (input.password !== input.confirm) throw new AuthError('invalid_password', 'Hai lần nhập mật khẩu không khớp.')
  const code = input.code.replace(/\s/g, '')
  if (!otpPattern.test(code)) throw new AuthError('otp_invalid', 'Mã OTP gồm 8 chữ số.')
  if (!otpMatches(challenge.code_hash, otpHash(ctx.encryptionKey, input.token, 'password_reset', code))) {
    // Ghi nhận lần sai ngay cả khi yêu cầu bị từ chối, kể cả khi nhiều máy thử cùng lúc.
    await db.updateTable('otp_challenges').set(eb => ({ attempts: eb('attempts', '+', 1) }))
      .where('id', '=', challenge.id).where('attempts', '<', otpMaxAttempts).execute()
    const row = await db.selectFrom('otp_challenges').select('attempts').where('id', '=', challenge.id).executeTakeFirst()
    if (!row || row.attempts >= otpMaxAttempts) throw resetExpired()
    throw new AuthError('otp_invalid', `Mã OTP không đúng. Còn ${otpMaxAttempts - row.attempts} lần thử.`)
  }
  const passwordHash = await passwordWork(async () => {
    if (await verifyPassword(input.password, challenge.password_hash)) {
      throw new AuthError('same_password', 'Mật khẩu mới phải khác mật khẩu hiện tại.')
    }
    return hashPassword(input.password)
  })

  await withTransaction(db, async tx => {
    const user = await tx.selectFrom('users').select(['enabled', 'role', 'verified_email', 'email_revision', 'password_hash'])
      .where('id', '=', challenge.user_id).forUpdate().executeTakeFirst()
    if (!user?.enabled || !roleAllowed(ctx.mode, user.role) || user.password_hash !== challenge.password_hash ||
        user.email_revision !== challenge.email_revision || user.verified_email !== challenge.email) throw resetExpired()

    // Kiểm tra lại sau khi băm và chờ khóa. Chỉ giao dịch xóa được đúng mã mới được cập nhật mật khẩu.
    const consumed = await tx.deleteFrom('otp_challenges').where('id', '=', challenge.id)
      .where('purpose', '=', 'password_reset').where('attempts', '<', otpMaxAttempts)
      .where('expires_at', '>', now ?? new Date()).executeTakeFirst()
    if (!consumed.numDeletedRows) throw resetExpired()
    await tx.updateTable('users').set({ password_hash: passwordHash }).where('id', '=', challenge.user_id).execute()
    await tx.deleteFrom('otp_challenges').where('user_id', '=', challenge.user_id).execute()
    await tx.deleteFrom('trusted_devices').where('user_id', '=', challenge.user_id).execute()
    await tx.deleteFrom('sessions').where('user_id', '=', challenge.user_id).execute()
  })
}

export async function createSession(db: Pick<Database | Tx, 'insertInto'>, user: { id: string, passwordHash: string, emailRevision: number },
  remember: boolean, now: Date): Promise<NewSession> {
  const token = issueToken()
  const maxAge = remember ? rememberedMaxAgeSeconds : sessionMaxAgeSeconds
  const expiresAt = new Date(now.getTime() + maxAge * 1000)
  await db.insertInto('sessions').values({
    id: digest(token), user_id: user.id, csrf_token: issueToken(), credential_version: digest(user.passwordHash),
    email_revision: user.emailRevision, remember_me: remember ? 1 : 0,
    idle_timeout_sec: remember ? rememberedIdleSeconds : sessionIdleSeconds,
    last_active_at: now, expires_at: expiresAt, created_at: now,
  }).execute()
  return { token, expiresAt, ...(remember ? { cookieMaxAgeSeconds: maxAge } : {}) }
}

/** Phiên còn hiệu lực, hoặc null. Đổi mật khẩu, đổi email hay khóa tài khoản đều làm phiên cũ mất hiệu lực. */
export async function readSession(db: Database, mode: CrmMode, token: string | undefined, now = new Date()): Promise<SessionUser | null> {
  if (!token || !tokenPattern.test(token)) return null
  const row = await db.selectFrom('sessions as s').innerJoin('users as u', 'u.id', 's.user_id')
    .select(['s.id as session_id', 's.csrf_token', 's.credential_version', 's.email_revision as session_email_revision', 's.remember_me',
      's.idle_timeout_sec', 's.last_active_at', 'u.id as user_id', 'u.username', 'u.display_name', 'u.email', 'u.role',
      'u.customer_id', 'u.enabled', 'u.password_hash', 'u.email_revision'])
    .where('s.id', '=', digest(token)).where('s.expires_at', '>', now).executeTakeFirst()
  if (!row) return null
  if (row.last_active_at.getTime() <= now.getTime() - row.idle_timeout_sec * 1000) return null
  if (!row.enabled || row.credential_version !== digest(row.password_hash) || row.session_email_revision !== row.email_revision) return null
  if (!roleAllowed(mode, row.role)) return null

  if (now.getTime() - row.last_active_at.getTime() > touchIntervalMs) {
    await db.updateTable('sessions').set({ last_active_at: now })
      .where('id', '=', row.session_id).where('last_active_at', '<', now).execute()
  }
  return {
    sessionId: row.session_id, userId: row.user_id, username: row.username, displayName: row.display_name,
    email: row.email, role: row.role, customerId: row.customer_id, rememberMe: row.remember_me === 1, csrfToken: row.csrf_token,
  }
}

export async function logout(db: Database, token: string | undefined) {
  if (token && tokenPattern.test(token)) await db.deleteFrom('sessions').where('id', '=', digest(token)).execute()
}

/** Chỉ đổi tên hiển thị của chính tài khoản đang đăng nhập. */
export async function updateDisplayName(db: Database, session: SessionUser, displayName: string): Promise<string> {
  const name = displayName.replace(/\p{Cc}/gu, '').trim()
  if (!name || name.length > 80) throw new UserError('invalid_input', 'Tên hiển thị phải dài từ 1 đến 80 ký tự.')
  await db.updateTable('users').set({ display_name: name }).where('id', '=', session.userId).execute()
  return name
}

/**
 * Đổi mật khẩu: mọi phiên cũ, kể cả trên thiết bị khác, mất hiệu lực.
 * Trả về phiên mới cho trình duyệt đang thao tác.
 */
export async function changePassword(db: Database, session: SessionUser, current: string, next: string, now = new Date()): Promise<NewSession> {
  const parsed = passwordSchema.safeParse(next)
  if (!parsed.success) throw new AuthError('invalid_password', parsed.error.issues[0]?.message ?? 'Mật khẩu mới không hợp lệ.')
  if (current === next) throw new AuthError('same_password', 'Mật khẩu mới phải khác mật khẩu hiện tại.')
  const wait = await consume(db, { action: 'password-change', subject: session.userId, max: 10, windowSeconds: 15 * 60 }, now)
  if (wait) throw new AuthError('too_many_attempts', 'Bạn đã thử quá nhiều lần. Vui lòng chờ rồi thử lại.', wait)

  const user = await db.selectFrom('users').select(['password_hash', 'email_revision']).where('id', '=', session.userId).executeTakeFirstOrThrow()
  if (!await passwordWork(() => verifyPassword(current, user.password_hash))) {
    throw new AuthError('wrong_password', 'Mật khẩu hiện tại không đúng.')
  }
  const passwordHash = await passwordWork(() => hashPassword(next))
  return withTransaction(db, async tx => {
    const updated = await tx.updateTable('users').set({ password_hash: passwordHash })
      .where('id', '=', session.userId).where('password_hash', '=', user.password_hash).executeTakeFirst()
    if (!updated.numUpdatedRows) throw new AuthError('wrong_password', 'Mật khẩu vừa được đổi ở nơi khác. Hãy tải lại trang.')
    await tx.deleteFrom('sessions').where('user_id', '=', session.userId).execute()
    return createSession(tx, { id: session.userId, passwordHash, emailRevision: user.email_revision }, session.rememberMe, now)
  })
}

const confirmedMark: unique symbol = Symbol('password-confirmed')

/**
 * Bằng chứng vừa nhập lại mật khẩu ("Xác nhận bảo mật"). Hàm lưu cài đặt bắt buộc nhận giá trị này,
 * nên không gọi được nếu chưa hỏi mật khẩu.
 */
export interface PasswordConfirmed {
  readonly userId: string
  readonly role: Role
  readonly sessionId: string
  readonly [confirmedMark]: true
}

/** Nhập sai thì báo ngay, giao diện giữ nguyên nội dung đang sửa. Tối đa 10 lần mỗi 15 phút. */
export async function confirmPassword(db: Database, session: SessionUser, password: string, now = new Date()): Promise<PasswordConfirmed> {
  if (!password || password.length > 256) throw new AuthError('wrong_password', 'Mật khẩu không đúng.')
  const wait = await consume(db, { action: 'reauth', subject: session.userId, max: 10, windowSeconds: 15 * 60 }, now)
  if (wait) throw new AuthError('too_many_attempts', 'Bạn đã nhập sai mật khẩu quá nhiều lần. Vui lòng chờ rồi thử lại.', wait)
  const user = await db.selectFrom('users').select(['password_hash', 'enabled']).where('id', '=', session.userId).executeTakeFirst()
  if (!user?.enabled) throw new AuthError('account_disabled', 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.')
  if (!await passwordWork(() => verifyPassword(password, user.password_hash))) throw new AuthError('wrong_password', 'Mật khẩu không đúng.')
  return { userId: session.userId, role: session.role, sessionId: session.sessionId, [confirmedMark]: true }
}
