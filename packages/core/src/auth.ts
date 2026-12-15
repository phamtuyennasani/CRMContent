import { withTransaction, type Database } from '@crm/db'
import { digest, hashPassword, issueToken, tokenPattern, verifyPassword } from './crypto.ts'
import { passwordSchema } from './accounts.ts'
import { roleAllowed, type CrmMode, type Role } from './mode.ts'
import { consume } from './rate-limit.ts'

export const sessionMaxAgeSeconds = 12 * 60 * 60
export const rememberedMaxAgeSeconds = 30 * 24 * 60 * 60
export const sessionIdleSeconds = 30 * 60
export const rememberedIdleSeconds = 7 * 24 * 60 * 60
/** Ghi lại thời điểm hoạt động tối đa một lần mỗi phút, để mỗi trang không thành một lệnh UPDATE. */
const touchIntervalMs = 60_000

export type AuthErrorCode = 'invalid_credentials' | 'too_many_attempts' | 'account_disabled' | 'account_not_allowed' | 'busy'
  | 'wrong_password' | 'invalid_password' | 'same_password'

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

export interface LoginInput {
  username: string
  password: string
  remember: boolean
  ip: string
  previousToken?: string | undefined
}

export async function login(db: Database, mode: CrmMode, input: LoginInput, now = new Date()): Promise<NewSession> {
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
    .select(['id', 'role', 'customer_id', 'password_hash', 'enabled', 'email_revision'])
    .where('username', '=', username).executeTakeFirst()
  const valid = await passwordWork(() => verifyPassword(input.password, user?.password_hash ?? '').then(async ok => {
    if (!user) await verifyPassword(input.password, await comparisonHash())
    return ok
  }))
  if (!user || !valid) throw invalidCredentials()
  if (!user.enabled) throw new AuthError('account_disabled', 'Tài khoản đã bị khóa. Vui lòng liên hệ quản trị viên.')
  if (!roleAllowed(mode, user.role)) throw new AuthError('account_not_allowed', 'Tài khoản này không dùng được trên CRM hiện tại. Vui lòng liên hệ quản trị viên.')

  return withTransaction(db, async tx => {
    if (input.previousToken && tokenPattern.test(input.previousToken)) {
      await tx.deleteFrom('sessions').where('id', '=', digest(input.previousToken)).execute()
    }
    return createSession(tx, { id: user.id, passwordHash: user.password_hash, emailRevision: user.email_revision }, input.remember, now)
  })
}

async function createSession(db: Pick<Database, 'insertInto'>, user: { id: string, passwordHash: string, emailRevision: number },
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
