import { afterAll, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { createAdmin } from '../src/accounts.ts'
import { changePassword, login, logout, readSession, rememberedMaxAgeSeconds, sessionIdleSeconds, type LoginInput } from '../src/auth.ts'
import { hashPassword } from '../src/crypto.ts'
import { deleteExpired } from '../src/maintenance.ts'
import { applyMode } from '../src/system.ts'

const password = 'mat-khau-quan-tri'
const input = (extra: Partial<LoginInput> = {}): LoginInput => ({ username: 'admin', password, remember: false, ip: '10.0.0.1', ...extra })

describeDb('đăng nhập và phiên', () => {
  let db: Database
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await applyMode(db, 'single')
    await createAdmin(db, { username: 'admin', email: 'admin@example.test', password })
  })
  afterAll(async () => { await db?.destroy() })

  it('đăng nhập đúng tạo phiên, phiên đọc lại được', async () => {
    const session = await login(db, 'single', input({ username: ' ADMIN ' }))
    expect(session.cookieMaxAgeSeconds).toBeUndefined()
    const user = await readSession(db, 'single', session.token)
    expect(user).toMatchObject({ username: 'admin', role: 'admin', rememberMe: false })
    expect(await readSession(db, 'single', 'x'.repeat(43))).toBeNull()
    expect(await readSession(db, 'single', undefined)).toBeNull()
  })

  it('sai mật khẩu và tài khoản không tồn tại báo cùng một câu', async () => {
    await expect(login(db, 'single', input({ password: 'sai-mat-khau-roi' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(login(db, 'single', input({ username: 'khong-co' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
  })

  it('tài khoản bị khóa chỉ báo khi đã nhập đúng mật khẩu', async () => {
    await db.updateTable('users').set({ enabled: 0 }).execute()
    await expect(login(db, 'single', input({ password: 'sai-mat-khau-roi' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(login(db, 'single', input())).rejects.toMatchObject({ code: 'account_disabled' })
  })

  it('giới hạn số lần thử theo IP và tên, IP khác vẫn đăng nhập được', async () => {
    for (let i = 0; i < 10; i++) await login(db, 'single', input({ password: 'sai-mat-khau-roi' })).catch(() => undefined)
    await expect(login(db, 'single', input())).rejects.toMatchObject({ code: 'too_many_attempts' })
    await expect(login(db, 'single', input({ ip: '10.0.0.2' }))).resolves.toHaveProperty('token')
  })

  it('phiên hết hạn khi không hoạt động, ghi nhớ đăng nhập thì lâu hơn', async () => {
    const start = new Date('2026-12-15T00:00:00Z')
    const short = await login(db, 'single', input(), start)
    const remembered = await login(db, 'single', input({ remember: true }), start)
    expect(remembered.cookieMaxAgeSeconds).toBe(rememberedMaxAgeSeconds)
    const later = new Date(start.getTime() + (sessionIdleSeconds + 1) * 1000)
    expect(await readSession(db, 'single', short.token, later)).toBeNull()
    expect(await readSession(db, 'single', remembered.token, later)).not.toBeNull()
  })

  it('hoạt động gia hạn thời gian chờ', async () => {
    const start = new Date('2026-12-15T00:00:00Z')
    const session = await login(db, 'single', input(), start)
    const half = new Date(start.getTime() + sessionIdleSeconds * 500)
    expect(await readSession(db, 'single', session.token, half)).not.toBeNull()
    const after = new Date(start.getTime() + (sessionIdleSeconds + 60) * 1000)
    expect(await readSession(db, 'single', session.token, after)).not.toBeNull()
  })

  it('đổi mật khẩu đăng xuất mọi phiên cũ', async () => {
    const first = await login(db, 'single', input())
    const second = await login(db, 'single', input({ ip: '10.0.0.3' }))
    const user = (await readSession(db, 'single', first.token))!
    await expect(changePassword(db, user, 'sai-mat-khau-roi', 'mat-khau-moi-dai-hon')).rejects.toMatchObject({ code: 'wrong_password' })
    await expect(changePassword(db, user, password, 'ngan')).rejects.toMatchObject({ code: 'invalid_password' })
    const renewed = await changePassword(db, user, password, 'mat-khau-moi-dai-hon')
    expect(await readSession(db, 'single', first.token)).toBeNull()
    expect(await readSession(db, 'single', second.token)).toBeNull()
    expect(await readSession(db, 'single', renewed.token)).not.toBeNull()
    await expect(login(db, 'single', input({ ip: '10.0.0.4' }))).rejects.toMatchObject({ code: 'invalid_credentials' })
    await expect(login(db, 'single', input({ ip: '10.0.0.4', password: 'mat-khau-moi-dai-hon' }))).resolves.toHaveProperty('token')
  })

  it('khách hàng chỉ đăng nhập được ở chế độ company', async () => {
    const customer = await db.selectFrom('customers').select('id').executeTakeFirstOrThrow()
    await db.insertInto('users').values({ id: 'k1', role: 'customer', customer_id: customer.id, username: 'khach', display_name: 'Khách',
      password_hash: await hashPassword(password) }).execute()
    await expect(login(db, 'single', input({ username: 'khach' }))).rejects.toMatchObject({ code: 'account_not_allowed' })
    const session = await login(db, 'company', input({ username: 'khach' }))
    expect(await readSession(db, 'company', session.token)).toMatchObject({ role: 'customer', customerId: customer.id })
    // Đổi về single thì phiên cũ của khách không còn dùng được.
    expect(await readSession(db, 'single', session.token)).toBeNull()
  })

  it('đăng nhập lại thay phiên cũ, đăng xuất xóa phiên', async () => {
    const first = await login(db, 'single', input())
    const second = await login(db, 'single', input({ previousToken: first.token }))
    expect(await readSession(db, 'single', first.token)).toBeNull()
    await logout(db, second.token)
    expect(await readSession(db, 'single', second.token)).toBeNull()
  })

  it('dọn phiên và bộ đếm hết hạn', async () => {
    const start = new Date('2026-12-15T00:00:00Z')
    await login(db, 'single', input(), start)
    const counts = await deleteExpired(db, new Date(start.getTime() + 2 * 86_400_000))
    expect(counts.sessions).toBe(1)
    expect(counts.attempt_counters).toBe(3)
  })
})
