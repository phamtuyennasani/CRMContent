import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, expect, it, test } from 'vitest'
import type { Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { login, readSession } from '../src/auth.ts'
import { createCustomer, deleteCustomer, getCustomer, listCustomers, updateCustomer, type CustomerInput } from '../src/customers/customers.ts'
import { periodsOf, vietnamDay } from '../src/customers/period.ts'
import { accessColumns } from '../src/customers/plan.ts'
import { registerPackage } from './subscription-fixture.ts'

test('ngày theo giờ Việt Nam', () => {
  expect(vietnamDay(new Date('2026-12-15T16:59:59Z'))).toBe('2026-12-15')
  expect(vietnamDay(new Date('2026-12-15T17:00:00Z'))).toBe('2026-12-16')
  const p = periodsOf(new Date('2026-12-31T18:00:00Z'))
  expect(p).toMatchObject({ day: '2027-01-01', monthStart: '2027-01-01', nextMonthStart: '2027-02-01' })
  expect(p.dayResetsAt.toISOString()).toBe('2027-01-01T17:00:00.000Z')
  expect(periodsOf(new Date('2026-12-10T00:00:00Z')).monthResetsAt.toISOString()).toBe('2026-12-31T17:00:00.000Z')
})

test('kiểm tra cách dùng', () => {
  const terms = { maxLength: null, startsAt: null, endsAt: null }
  expect(() => accessColumns({ kind: 'unlimited', ...terms, maxLength: 300 })).toThrow(/Độ dài/)
  expect(() => accessColumns({ kind: 'unlimited', ...terms, startsAt: new Date('2027-01-01'), endsAt: new Date('2026-01-01') })).toThrow(/sau ngày bắt đầu/)
  expect(accessColumns({ kind: 'own' })).toMatchObject({ key_mode: 'own', starts_at: null })
  expect(accessColumns({ kind: 'subscription' })).toMatchObject({ key_mode: 'service', quota_mode: 'subscription' })
})

describeDb('khách hàng', () => {
  let db: Database
  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await db.insertInto('ai_providers').values({ code: 'p', display_name: 'P', base_url: 'https://a.example.com/v1', api_key_encrypted: 'x' }).execute()
    await db.insertInto('ai_providers').values({ code: 'i', purpose: 'image', display_name: 'P', base_url: 'https://i.example.com/v1', api_key_encrypted: 'y' }).execute()
    await db.insertInto('ai_models').values([
      { code: 'gpt', provider_code: 'p', purpose: 'text', upstream_model: 'gpt', display_name: 'GPT' },
      { code: 'img', provider_code: 'i', purpose: 'image', upstream_model: 'img', display_name: 'IMG' },
    ]).execute()
  })
  afterAll(async () => { await db?.destroy() })

  const unlimited = { kind: 'unlimited' as const, maxLength: null, startsAt: null, endsAt: null }
  const articles = { kind: 'articles' as const, quantity: 30, models: ['gpt'], imageModels: ['img'], maxLength: 1500 }
  const input = (over: Partial<CustomerInput> = {}): CustomerInput => ({
    name: 'Công ty An Phát', email: 'lienhe@anphat.vn', phone: '0909 000 000',
    access: { kind: 'subscription' }, ...over,
  })

  it('chỉ có ở chế độ company', async () => {
    await expect(createCustomer(db, 'single', input())).rejects.toMatchObject({ code: 'not_available' })
    await expect(listCustomers(db, 'single')).rejects.toMatchObject({ code: 'not_available' })
  })

  it('tạo, xem, đổi cách dùng mà vẫn giữ gói đã đăng ký', async () => {
    await expect(createCustomer(db, 'company', input({ email: 'sai' }))).rejects.toMatchObject({ code: 'invalid_input' })
    const id = await createCustomer(db, 'company', input())
    expect(await getCustomer(db, 'company', id)).toMatchObject({
      name: 'Công ty An Phát', allowImages: true, login: null, sites: 0, articles: 0, plan: { kind: 'none' }, balance: { active: false, unit: null },
    })
    await registerPackage(db, id, articles)
    const detail = await getCustomer(db, 'company', id)
    expect(detail.plan).toMatchObject({ kind: 'articles', quantity: 30, dailyLimit: null, imageLimit: null, models: ['gpt'], imageModels: ['img'], maxLength: 1500 })
    expect(detail.balance).toMatchObject({ unit: 'articles', active: true, day: null, total: { limit: 30, used: 0, remaining: 30 } })

    await updateCustomer(db, 'company', id, input({ allowImages: false, access: { kind: 'own' } }))
    expect(await getCustomer(db, 'company', id)).toMatchObject({ allowImages: false, plan: { kind: 'own' }, balance: { unit: null, day: null, total: null } })
    await updateCustomer(db, 'company', id, input())
    expect((await getCustomer(db, 'company', id)).plan).toMatchObject({ kind: 'articles', quantity: 30 })
  })

  it('tài khoản đăng nhập: tạo, tắt, đặt lại mật khẩu, xóa', async () => {
    const id = await createCustomer(db, 'company', input({ login: { enabled: true, username: 'AnPhat', password: 'mat-khau-khach-hang' } }))
    await expect(createCustomer(db, 'company', input({ name: 'Khác', login: { enabled: true, username: 'anphat', password: 'mat-khau-khach-hang' } })))
      .rejects.toMatchObject({ code: 'conflict' })
    await expect(createCustomer(db, 'company', input({ name: 'Khác', login: { enabled: true, username: 'khac' } }))).rejects.toThrow(/Nhập mật khẩu/)
    expect(await db.selectFrom('customers').select('id').execute()).toHaveLength(1)

    const attempt = async (password = 'mat-khau-khach-hang', ip = '10.0.0.1') => {
      const result = await login({ db, mode: 'company', encryptionKey: Buffer.alloc(32, 1) }, { username: 'anphat', password, remember: false, ip })
      if (result.kind !== 'session') throw new Error('Không mong đợi bước nhập mã')
      return result.session
    }
    const session = await attempt()
    expect(await readSession(db, 'company', session.token)).toMatchObject({ role: 'customer', customerId: id })

    await updateCustomer(db, 'company', id, input({ login: { enabled: false, username: 'anphat' } }))
    expect(await readSession(db, 'company', session.token)).toBeNull()
    await expect(attempt()).rejects.toMatchObject({ code: 'account_disabled' })

    await updateCustomer(db, 'company', id, input({ login: { enabled: true, username: 'anphat', password: 'mat-khau-moi-cua-khach' } }))
    await expect(attempt(undefined, '10.0.0.2')).rejects.toMatchObject({ code: 'invalid_credentials' })
    const renewed = await attempt('mat-khau-moi-cua-khach', '10.0.0.3')
    expect((await getCustomer(db, 'company', id)).login).toEqual({ username: 'anphat', enabled: true })

    await updateCustomer(db, 'company', id, input())
    expect((await getCustomer(db, 'company', id)).login).not.toBeNull()
    await updateCustomer(db, 'company', id, input({ login: null }))
    expect((await getCustomer(db, 'company', id)).login).toBeNull()
    expect(await readSession(db, 'company', renewed.token)).toBeNull()
  })

  it('danh sách: tìm kiếm, phân trang', async () => {
    for (const name of ['Bình An', 'An Phát', 'Cửa hàng Cát', 'Đại Dương']) {
      await createCustomer(db, 'company', input({ name, email: null, phone: name === 'Đại Dương' ? '0912 345 678' : null }))
    }
    const first = await listCustomers(db, 'company', { limit: 2 })
    expect(first.items.map(item => item.name)).toEqual(['An Phát', 'Bình An'])
    const second = await listCustomers(db, 'company', { limit: 2, cursor: first.nextCursor! })
    expect(second.items.map(item => item.name)).toEqual(['Cửa hàng Cát', 'Đại Dương'])
    expect(second.nextCursor).toBeNull()
    // Tìm không phân biệt dấu: "an" khớp cả "hàng".
    expect((await listCustomers(db, 'company', { q: 'an' })).items.map(item => item.name)).toEqual(['An Phát', 'Bình An', 'Cửa hàng Cát'])
    expect((await listCustomers(db, 'company', { q: 'dai duong' })).items.map(item => item.name)).toEqual(['Đại Dương'])
    expect((await listCustomers(db, 'company', { q: '0912' })).items.map(item => item.name)).toEqual(['Đại Dương'])
    expect((await listCustomers(db, 'company', { q: '%' })).items).toEqual([])
    expect(first.items[0]).toMatchObject({ balance: { plan: { kind: 'none' }, active: false, total: null, available: null }, login: 'none', sites: 0 })
  })

  it('gói theo số bài có số bài và số ảnh riêng; khách không dùng gói tính ảnh theo tháng', async () => {
    const id = await createCustomer(db, 'company', input())
    const now = new Date()
    const { id: subscription } = await registerPackage(db, id, { ...articles, imageLimit: 50 })
    const reservation = (over: { job: string, unit: 'articles' | 'images', amount: string, status: 'used' | 'reserved', plan?: string | null, at?: Date }) => ({
      id: randomUUID(), customer_id: id, subscription_id: over.plan === undefined ? subscription : over.plan, job_id: over.job, charge_key: over.unit === 'images' ? 'images' : 'article',
      quota_mode: over.unit, quota_day: new Date(vietnamDay(over.at ?? now) + 'T00:00:00Z'), status: over.status, amount: over.amount,
    })
    await db.insertInto('quota_reservations').values([
      reservation({ job: 'a', unit: 'articles', amount: '1', status: 'used' }),
      reservation({ job: 'a', unit: 'images', amount: '2', status: 'used' }),
      reservation({ job: 'b', unit: 'images', amount: '3', status: 'reserved' }),
      // Không thuộc gói này; chỉ khoản trong tháng này tính vào số ảnh theo tháng.
      reservation({ job: 'c', unit: 'images', amount: '7', status: 'used', plan: null }),
      reservation({ job: 'd', unit: 'images', amount: '40', status: 'used', plan: null, at: new Date(Date.parse(periodsOf(now).monthStart) - 5 * 86_400_000) }),
    ]).execute()
    const detail = await getCustomer(db, 'company', id)
    expect(detail.balance.total).toMatchObject({ limit: 30, used: 1, remaining: 29 })
    expect(detail.images).toMatchObject({ limit: 50, used: 2, reserved: 3, remaining: 45, monthly: false })
    expect((await listCustomers(db, 'company')).items[0]).toMatchObject({ balance: { total: { remaining: 29 } }, images: { limit: 50, remaining: 45 } })

    await updateCustomer(db, 'company', id, input({ access: unlimited, imageMonthlyLimit: 20 }))
    expect((await getCustomer(db, 'company', id)).images).toMatchObject({ limit: 20, used: 7, remaining: 13, monthly: true })
    expect((await listCustomers(db, 'company')).items[0]!.images).toEqual({ limit: 20, remaining: 13 })
    // Không cho tạo ảnh, hoặc không giới hạn: không có thanh hạn mức ảnh.
    await updateCustomer(db, 'company', id, input({ access: unlimited, allowImages: false, imageMonthlyLimit: null }))
    expect(await getCustomer(db, 'company', id)).toMatchObject({ allowImages: false, images: null })
    await updateCustomer(db, 'company', id, input({ access: unlimited, allowImages: true, imageMonthlyLimit: null }))
    expect((await getCustomer(db, 'company', id)).images).toBeNull()
    expect((await listCustomers(db, 'company')).items[0]!.images).toBeNull()
  })

  it('chỉ xóa khi không còn website và bài viết', async () => {
    const id = await createCustomer(db, 'company', input({ login: { enabled: true, username: 'xoa-toi', password: 'mat-khau-khach-hang' } }))
    await db.insertInto('sites').values({ id: 's1', customer_id: id, name: 'Web', domain: 'web.vn' }).execute()
    await expect(deleteCustomer(db, 'company', id)).rejects.toMatchObject({ code: 'in_use' })
    await db.deleteFrom('sites').execute()
    await deleteCustomer(db, 'company', id)
    expect(await db.selectFrom('users').select('id').where('role', '=', 'customer').execute()).toEqual([])
    await expect(getCustomer(db, 'company', id)).rejects.toMatchObject({ code: 'not_found' })
  })
})
