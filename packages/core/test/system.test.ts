import { afterAll, beforeEach, expect, it } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { applyMode, assertMode, ensureEncryptionContext, ownerCustomerId } from '../src/system.ts'
import { createAdmin, hasAdmin } from '../src/accounts.ts'

const key = Buffer.alloc(32, 9)

describeDb('cài đặt và chế độ chạy', () => {
  let db: Database
  beforeEach(async () => { await db?.destroy(); db = (await freshDatabase()).db })
  afterAll(async () => { await db?.destroy() })

  it('ENCRYPTION_KEY: tạo một lần, sai khóa thì từ chối', async () => {
    await expect(ensureEncryptionContext(db, key, { initialize: false })).rejects.toThrow(/chưa được cài đặt/)
    await ensureEncryptionContext(db, key, { initialize: true })
    await ensureEncryptionContext(db, key, { initialize: true })
    await ensureEncryptionContext(db, key, { initialize: false })
    await expect(ensureEncryptionContext(db, Buffer.alloc(32, 1), { initialize: true })).rejects.toThrow(/không khớp/)
  })

  it('single tạo đúng một khách hàng ẩn, chạy lại không tạo thêm', async () => {
    expect(await applyMode(db, 'single')).toEqual({ previous: null, current: 'single' })
    expect(await applyMode(db, 'single')).toEqual({ previous: 'single', current: 'single' })
    const customers = await db.selectFrom('customers').selectAll().execute()
    expect(customers).toHaveLength(1)
    expect(customers[0]).toMatchObject({ quota_mode: 'unlimited', key_mode: 'service' })
    expect(await ownerCustomerId(db)).toBe(customers[0]!.id)
  })

  it('chạy song song vẫn chỉ có một khách hàng ẩn', async () => {
    const changes = await Promise.all(Array.from({ length: 12 }, () => applyMode(db, 'single')))
    expect(changes.filter(c => c.previous === null)).toHaveLength(1)
    expect(changes.filter(c => c.previous === 'single')).toHaveLength(11)
    expect(await db.selectFrom('customers').select('id').execute()).toEqual([{ id: await ownerCustomerId(db) }])
  })

  it('single → company → single giữ nguyên dữ liệu', async () => {
    await applyMode(db, 'single')
    const owner = await ownerCustomerId(db)
    expect(await applyMode(db, 'company')).toEqual({ previous: 'single', current: 'company' })
    expect(await ownerCustomerId(db)).toBeNull()
    await applyMode(db, 'single')
    expect(await ownerCustomerId(db)).toBe(owner)
  })

  it('từ chối về single khi có nhiều khách hàng hoặc khách có tài khoản', async () => {
    await applyMode(db, 'company')
    await db.insertInto('customers').values([{ id: 'c1', name: 'A' }, { id: 'c2', name: 'B' }]).execute()
    await expect(applyMode(db, 'single')).rejects.toThrow(/nhiều hơn một khách hàng/)
    await db.deleteFrom('customers').where('id', '=', 'c2').execute()
    await db.insertInto('users').values({ id: 'u1', role: 'customer', customer_id: 'c1', username: 'khach', password_hash: 'x', display_name: 'K' }).execute()
    await expect(applyMode(db, 'single')).rejects.toThrow(/tài khoản đăng nhập của khách hàng/)
    expect((await db.selectFrom('system_meta').select('content').where('name', '=', 'crm_mode').executeTakeFirstOrThrow()).content).toBe('company')
  })

  it('worker phải cùng chế độ với CRM', async () => {
    await expect(assertMode(db, 'single')).rejects.toThrow(/chưa ghi chế độ/)
    await applyMode(db, 'company')
    await assertMode(db, 'company')
    await expect(assertMode(db, 'single')).rejects.toThrow(/CRM_MODE=company/)
  })

  it('tạo quản trị: kiểm tra dữ liệu và trùng tên', async () => {
    expect(await hasAdmin(db)).toBe(false)
    await expect(createAdmin(db, { username: 'ad', email: 'x', password: 'ngan' })).rejects.toThrow(/3–100 ký tự/)
    await createAdmin(db, { username: 'Admin', email: 'Admin@Example.test', password: 'mot-mat-khau-dai' })
    expect(await hasAdmin(db)).toBe(true)
    const user = await db.selectFrom('users').selectAll().executeTakeFirstOrThrow()
    expect(user).toMatchObject({ username: 'admin', email: 'admin@example.test', role: 'admin' })
    await expect(createAdmin(db, { username: 'admin', email: 'khac@example.test', password: 'mot-mat-khau-dai' })).rejects.toThrow(/đã được sử dụng/)
  })
})
