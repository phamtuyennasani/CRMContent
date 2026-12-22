import { randomUUID } from 'node:crypto'
import { afterAll, beforeEach, expect, it, test } from 'vitest'
import { withTransaction, type Database } from '@crm/db'
import { describeDb, freshDatabase } from '../../db/test/helpers.ts'
import { createCustomer, deleteCustomer, getCustomer, listCustomers, updateCustomer } from '../src/customers/customers.ts'
import { packageColumns, planActive, type PackageContent } from '../src/customers/plan.ts'
import { customerBalance, customerSubscriptions, imageBalance, reserveImages, reserveQuota } from '../src/customers/quota.ts'
import { customerAccess, deletePackage, listPackages, renewSubscriptions, savePackage, setAutoRenew, stopSubscription, subscribe, type SubscribeInput } from '../src/customers/subscriptions.ts'
import { usageFor, widgetQuota } from '../src/public/writing.ts'

const base = { name: 'Cơ bản', days: 30, dailyLimit: null, maxLength: null, priceVnd: null }
const articles: PackageContent = { kind: 'articles', ...base, quantity: 3, imageLimit: 4, models: ['gpt'], imageModels: ['img'] }
const credits: PackageContent = { kind: 'credits', ...base, name: 'Credit', quantity: 1000, creditValueVnd: 1000 }

test('kiểm tra nội dung gói', () => {
  expect(() => packageColumns({ ...articles, name: ' ' })).toThrow(/Nhập tên gói/)
  for (const days of [0, 1.5, 3651, NaN]) expect(() => packageColumns({ ...articles, days })).toThrow(/Số ngày sử dụng/)
  expect(() => packageColumns({ ...credits, quantity: 0 })).toThrow(/Số Credit của gói/)
  expect(() => packageColumns({ ...articles, dailyLimit: 4 })).toThrow(/Số bài mỗi ngày/)
  expect(() => packageColumns({ ...credits, creditValueVnd: 0 })).toThrow(/Giá bán 1 Credit/)
  expect(() => packageColumns({ ...articles, maxLength: 300 })).toThrow(/Độ dài/)
  expect(() => packageColumns({ ...articles, models: [] })).toThrow(/ít nhất một model viết bài/)
  expect(() => packageColumns({ ...articles, imageModels: [] })).toThrow(/ít nhất một model tạo ảnh/)
  expect(packageColumns({ ...articles, imageLimit: 0 })).toMatchObject({ image_limit: 0, image_models: '[]', credit_value_vnd: null })
  expect(packageColumns(credits)).toMatchObject({ kind: 'credits', quantity: 1000, image_limit: null, text_models: '[]' })
})

describeDb('gói dịch vụ', () => {
  let db: Database
  let id: string
  const actorId = randomUUID()
  // 10:00 ngày 15/12 giờ Việt Nam.
  const now = new Date('2026-12-15T03:00:00Z')
  const after = (days: number, from = now) => new Date(from.getTime() + days * 86_400_000)

  beforeEach(async () => {
    await db?.destroy()
    db = (await freshDatabase()).db
    await db.insertInto('users').values({ id: actorId, role: 'admin', username: 'quan-tri', password_hash: 'x', display_name: 'Quản trị' }).execute()
    await db.insertInto('ai_providers').values((['text', 'image'] as const).map(code => ({
      code, purpose: code, display_name: code, base_url: 'https://a.example.com/v1', api_key_encrypted: 'x',
    }))).execute()
    await db.insertInto('ai_models').values([
      { code: 'gpt', provider_code: 'text', purpose: 'text', upstream_model: 'gpt', display_name: 'GPT' },
      { code: 'img', provider_code: 'image', purpose: 'image', upstream_model: 'img', display_name: 'IMG' },
    ]).execute()
    id = await createCustomer(db, 'company', { name: 'Khách', access: { kind: 'subscription' } })
  })
  afterAll(async () => { await db?.destroy() })

  const save = (content: PackageContent) => savePackage(db, 'company', null, content)
  const register = (packageId: string, over: Partial<SubscribeInput> = {}, at = now) =>
    subscribe(db, 'company', id, { requestId: randomUUID(), packageId, actorId, ...over }, at)
  const write = (when: Date) => withTransaction(db, tx => reserveQuota(tx, { customerId: id, jobId: randomUUID(), when, keyMode: 'service' }))
  const draw = (when: Date, count: number) => withTransaction(db, tx => reserveImages(tx, 'company', { customerId: id, jobId: randomUUID(), count, when }))
  const list = (at = now) => customerSubscriptions(db, id, 1, 30, at)

  it('danh mục gói: thêm, sửa, xóa; tên không trùng, model phải đúng loại, chỉ ở chế độ công ty', async () => {
    await expect(savePackage(db, 'single', null, articles)).rejects.toMatchObject({ code: 'not_available' })
    await expect(save({ ...articles, models: ['img'] })).rejects.toThrow(/không phải model viết bài: img/)
    await expect(save({ ...articles, imageModels: ['gpt'] })).rejects.toThrow(/không phải model tạo ảnh: gpt/)
    const packageId = await save(articles)
    await expect(save({ ...credits, name: articles.name })).rejects.toMatchObject({ code: 'conflict' })
    await savePackage(db, 'company', packageId, { ...articles, name: 'Cơ bản mới', quantity: 5 })
    await register(packageId)
    expect(await listPackages(db, 'company', now)).toEqual([{ id: packageId, customers: 1, content: { ...articles, name: 'Cơ bản mới', quantity: 5 } }])
    await expect(savePackage(db, 'company', randomUUID(), articles)).rejects.toMatchObject({ code: 'not_found' })
    await deletePackage(db, 'company', packageId)
    await expect(deletePackage(db, 'company', packageId)).rejects.toMatchObject({ code: 'not_found' })
    // Khách đã đăng ký vẫn dùng tiếp gói đã xóa.
    expect((await customerAccess(db, 'company', id, now)).plan).toMatchObject({ name: 'Cơ bản mới', quantity: 5 })
  })

  it('gói 30 ngày: bắt đầu lúc đăng ký, hết hạn đúng 30 ngày sau, không cấp lại khi sang tháng', async () => {
    await expect(write(now)).rejects.toThrow('Khách hàng chưa đăng ký gói.')
    const packageId = await save(articles)
    const { id: subscriptionId, startsAt, endsAt } = await register(packageId)
    expect([startsAt, endsAt]).toEqual([now, new Date('2027-01-14T03:00:00Z')])
    await write(now)
    // Tháng 1 vẫn là gói này: còn 2 lượt, không phải 3.
    expect((await customerBalance(db, id, after(20))).total).toMatchObject({ limit: 3, reserved: 1, remaining: 2, resetsAt: endsAt })
    const last = new Date(endsAt.getTime() - 1)
    await write(last)
    await expect(write(endsAt)).rejects.toThrow('Ngày viết nằm ngoài thời hạn gói.')
    await expect(write(after(-1))).rejects.toThrow('Ngày viết nằm ngoài thời hạn gói.')
    await write(last)
    await expect(write(last)).rejects.toThrow('Đã hết lượt viết của gói.')
    expect(await db.selectFrom('quota_reservations').select('subscription_id').distinct().execute()).toEqual([{ subscription_id: subscriptionId }])
    // Hết hạn: không dùng được phần còn lại.
    expect(await customerBalance(db, id, endsAt)).toMatchObject({ active: false, available: 0 })
  })

  it('số ảnh tính riêng cho cả gói', async () => {
    await register(await save(articles))
    await draw(now, 3)
    await expect(draw(after(20), 2)).rejects.toThrow('Gói chỉ còn 1 ảnh, cần 2 ảnh.')
    await draw(after(20), 1)
    await expect(draw(after(20), 1)).rejects.toMatchObject({ apiCode: 'images_exhausted' })
    expect(await imageBalance(db, 'company', id, now)).toMatchObject({ limit: 4, reserved: 4, remaining: 0, monthly: false, resetsAt: after(30) })
  })

  it('sửa gói trong danh mục không đổi gói khách đã đăng ký', async () => {
    const packageId = await save(articles)
    await register(packageId)
    await savePackage(db, 'company', packageId, { ...articles, name: 'Khác', days: 7, quantity: 99 })
    expect((await customerAccess(db, 'company', id, now)).plan).toMatchObject({ name: 'Cơ bản', days: 30, quantity: 3, endsAt: after(30) })
    expect(await register(packageId, { start: 'after' })).toMatchObject({ startsAt: after(30), endsAt: after(37) })
  })

  it('còn gói thì phải chọn thời điểm: nối tiếp giữ gói cũ, bắt đầu ngay dừng gói cũ', async () => {
    const packageId = await save(articles)
    const other = await save(credits)
    const first = await register(packageId)
    await expect(register(other, {}, after(10))).rejects.toThrow(/Chọn thời điểm bắt đầu gói mới/)
    const next = await register(other, { start: 'after' }, after(10))
    expect(next).toMatchObject({ startsAt: first.endsAt, endsAt: after(60) })
    // Mỗi thời điểm một gói: trước mốc là gói cũ, từ mốc là gói mới.
    expect((await customerAccess(db, 'company', id, after(29))).plan.kind).toBe('articles')
    expect((await customerAccess(db, 'company', id, after(30))).plan.kind).toBe('credits')
    await expect(register(packageId, { start: 'now' }, after(10))).rejects.toThrow(/Hủy gói chờ trước/)

    await stopSubscription(db, 'company', id, next.id, after(10))
    await write(after(20))
    const replaced = await register(other, { start: 'now' }, after(11))
    expect(replaced).toMatchObject({ startsAt: after(11), endsAt: after(41) })
    const items = await list(after(11))
    expect(items.map(item => [item.name, item.state])).toEqual([['Credit', 'active'], ['Cơ bản', 'stopped']])
    // Bài hẹn đã nhận giữ lượt ở gói cũ, không tính vào gói mới.
    expect(items[1]).toMatchObject({ endsAt: after(11), reserved: 1, createdBy: 'Quản trị' })
    expect((await customerBalance(db, id, after(11))).total).toMatchObject({ limit: 1000, reserved: 0 })
  })

  it('gửi lại cùng mã không đăng ký hai lần, kể cả khi bấm cùng lúc', async () => {
    const packageId = await save(articles)
    const requestId = randomUUID()
    const results = await Promise.all(Array.from({ length: 4 }, () => register(packageId, { requestId })))
    expect(new Set(results.map(item => item.id)).size).toBe(1)
    expect(await list()).toHaveLength(1)
    await expect(register(await save(credits), { requestId })).rejects.toMatchObject({ code: 'conflict' })
    await expect(register(randomUUID(), { start: 'after' })).rejects.toThrow('Chọn gói.')
  })

  it('dừng gói đang dùng, hủy gói chờ; gói chờ đã có bài hẹn thì không hủy được', async () => {
    const packageId = await save(articles)
    const first = await register(packageId)
    const second = await register(packageId, { start: 'after' })
    await expect(stopSubscription(db, 'company', id, first.id, after(1))).rejects.toThrow(/Hủy gói chờ trước/)
    await write(after(31))
    await expect(stopSubscription(db, 'company', id, second.id, after(1))).rejects.toMatchObject({ code: 'in_use' })
    await db.updateTable('quota_reservations').set({ status: 'released' }).execute()
    await stopSubscription(db, 'company', id, second.id, after(1))
    expect(await list()).toHaveLength(1)
    await stopSubscription(db, 'company', id, first.id, after(1))
    expect(await list(after(1))).toMatchObject([{ state: 'stopped', endsAt: after(1) }])
    await expect(write(after(2))).rejects.toThrow(/thời hạn gói/)
    await expect(stopSubscription(db, 'company', id, first.id, after(2))).rejects.toThrow(/đã kết thúc/)
    // Dừng rồi thì đăng ký lại không cần chọn thời điểm.
    expect(await register(packageId, {}, after(3))).toMatchObject({ startsAt: after(3), endsAt: after(33) })
  })

  it('đăng ký luôn khi tạo khách; khách dùng key riêng chuyển sang dùng gói khi đăng ký', async () => {
    const packageId = await save(credits)
    const created = await createCustomer(db, 'company', { name: 'Mới', access: { kind: 'subscription' }, subscribe: { requestId: randomUUID(), packageId, actorId } }, now)
    expect((await customerAccess(db, 'company', created, now)).plan).toMatchObject({ kind: 'credits', startsAt: now, endsAt: after(30) })
    const own = await createCustomer(db, 'company', { name: 'Riêng', access: { kind: 'own' } })
    expect((await customerAccess(db, 'company', own, now)).plan).toEqual({ kind: 'own' })
    await subscribe(db, 'company', own, { requestId: randomUUID(), packageId, actorId }, now)
    expect((await customerAccess(db, 'company', own, now)).plan.kind).toBe('credits')
    // Gói sai thì không tạo khách dở dang.
    await expect(createCustomer(db, 'company', { name: 'Lỗi', access: { kind: 'subscription' }, subscribe: { requestId: randomUUID(), packageId: randomUUID(), actorId } }, now)).rejects.toThrow('Chọn gói.')
    expect((await listCustomers(db, 'company', { q: 'Lỗi' })).items).toEqual([])
    await deleteCustomer(db, 'company', created)
    expect(await db.selectFrom('subscriptions').select('customer_id').execute()).toEqual([{ customer_id: own }])
  })

  it('lọc khách theo gói đang dùng; gói hết hạn nằm trong nhóm chưa có gói', async () => {
    const packageId = await save(articles)
    await register(packageId)
    const credit = await createCustomer(db, 'company', { name: 'Credit', access: { kind: 'subscription' }, subscribe: { requestId: randomUUID(), packageId: await save(credits), actorId } }, after(20))
    await createCustomer(db, 'company', { name: 'Riêng', access: { kind: 'own' } })
    await createCustomer(db, 'company', { name: 'Tự do', access: { kind: 'unlimited', maxLength: null, startsAt: null, endsAt: null } })
    await createCustomer(db, 'company', { name: 'Chưa', access: { kind: 'subscription' } })
    const names = async (kind: 'articles' | 'credits' | 'none' | 'own' | 'unlimited', at: Date) => (await listCustomers(db, 'company', { kind }, at)).items.map(item => item.name)
    expect(await names('articles', after(21))).toEqual(['Khách'])
    expect(await names('none', after(21))).toEqual(['Chưa'])
    expect(await names('none', after(31))).toEqual(['Chưa', 'Khách'])
    expect(await names('credits', after(31))).toEqual(['Credit'])
    expect([await names('own', now), await names('unlimited', now)]).toEqual([['Riêng'], ['Tự do']])
    expect((await listCustomers(db, 'company', { limit: 2, offset: 2 }, now)).items.map(item => item.name)).toEqual(['Khách', 'Riêng'])
    expect((await getCustomer(db, 'company', credit)).plan).toMatchObject({ kind: 'credits' })
  })

  const plan = async (at: Date) => (await customerAccess(db, 'company', id, at)).plan
  const cycles = async () => (await db.selectFrom('subscriptions').select(['starts_at', 'ends_at', 'auto_renew']).where('customer_id', '=', id).orderBy('starts_at').execute())
    .map(row => [row.starts_at, row.ends_at, row.auto_renew])

  it('tự gia hạn: hết hạn thì sang chu kỳ mới liền mạch, cấp lại đủ hạn mức; tắt thì hết hạn là ngừng', async () => {
    const packageId = await save(articles)
    await register(packageId, { autoRenew: true })
    await write(now)
    await draw(now, 4)
    // Worker chưa chạy: đọc vẫn thấy chu kỳ mới ngay lúc hết hạn.
    expect(await plan(after(29))).toMatchObject({ endsAt: after(30), autoRenew: true })
    expect(await plan(after(30))).toMatchObject({ startsAt: after(30), endsAt: after(60), autoRenew: true })
    expect(await customerBalance(db, id, after(30))).toMatchObject({ active: true, total: { limit: 3, reserved: 0, remaining: 3 } })
    expect(await imageBalance(db, 'company', id, after(30))).toMatchObject({ remaining: 4 })
    expect(await renewSubscriptions(db, after(29.9))).toBe(0)
    expect(await renewSubscriptions(db, after(30))).toBe(1)
    expect(await renewSubscriptions(db, after(30))).toBe(0)
    expect(await cycles()).toEqual([[now, after(30), 1], [after(30), after(60), 1]])
    const items = await list(after(31))
    expect(items).toMatchObject([
      { state: 'active', name: 'Cơ bản', quantity: 3, used: 0, reserved: 0, imagesUsed: 0, renewed: true, autoRenew: true, createdBy: null },
      { state: 'expired', reserved: 1, imagesUsed: 4, renewed: false, createdBy: 'Quản trị' },
    ])
    await setAutoRenew(db, 'company', id, items[0]!.id, false, after(31))
    expect(await plan(after(31))).toMatchObject({ autoRenew: false })
    expect(await renewSubscriptions(db, after(61))).toBe(0)
    expect(await customerBalance(db, id, after(61))).toMatchObject({ active: false, available: 0 })
    await expect(write(after(61))).rejects.toThrow('Ngày viết nằm ngoài thời hạn gói.')
  })

  it('không bật tự gia hạn thì hết hạn là ngừng; bật giữa chừng thì được gia hạn', async () => {
    const { id: first } = await register(await save(credits))
    expect(await plan(after(1))).toMatchObject({ autoRenew: false })
    expect(planActive(await plan(after(30)), after(30))).toBe(false)
    await setAutoRenew(db, 'company', id, first, true, after(10))
    expect(await plan(after(45))).toMatchObject({ startsAt: after(30), endsAt: after(60) })
    await expect(setAutoRenew(db, 'company', id, randomUUID(), true, after(10))).rejects.toMatchObject({ code: 'conflict' })
    await expect(setAutoRenew(db, 'single', id, first, true, after(10))).rejects.toMatchObject({ code: 'not_available' })
    await setAutoRenew(db, 'company', id, first, false, after(10))
    // Đã hết hạn thì phải đăng ký lại, không bật lại được.
    await expect(setAutoRenew(db, 'company', id, first, true, after(31))).rejects.toMatchObject({ code: 'conflict' })
  })

  it('worker dừng lâu: tạo bù đủ chu kỳ, không trùng khi nhiều nơi cùng tạo', async () => {
    await register(await save({ ...articles, days: 7 }), { autoRenew: true })
    const results = await Promise.all([renewSubscriptions(db, after(22)), renewSubscriptions(db, after(22)), write(after(22)), renewSubscriptions(db, after(22), id)])
    expect(results[0] + results[1] + results[3]).toBeLessThanOrEqual(3)
    expect(await cycles()).toEqual([0, 7, 14, 21].map(day => [after(day), after(day + 7), 1]))
    expect((await customerBalance(db, id, after(22))).total).toMatchObject({ reserved: 1, resetsAt: after(28) })
  })

  it('chu kỳ mới giữ nội dung lúc đăng ký, kể cả khi gói trong danh mục đã sửa hoặc xóa', async () => {
    const packageId = await save(articles)
    await register(packageId, { autoRenew: true })
    await savePackage(db, 'company', packageId, { ...articles, days: 7, quantity: 99, models: ['gpt'] })
    await renewSubscriptions(db, after(30))
    expect(await plan(after(31))).toMatchObject({ days: 30, quantity: 3, imageLimit: 4, models: ['gpt'], imageModels: ['img'], endsAt: after(60) })
    expect((await listPackages(db, 'company', after(60)))[0]).toMatchObject({ customers: 1 })
    await deletePackage(db, 'company', packageId)
    await renewSubscriptions(db, after(60))
    expect(await plan(after(61))).toMatchObject({ quantity: 3, endsAt: after(90) })
  })

  it('bài hẹn sau ngày hết hạn giữ lượt ở chu kỳ sau; còn bài hẹn thì chưa tắt được', async () => {
    const packageId = await save({ ...articles, days: 10 })
    const { id: first } = await register(packageId, { autoRenew: true })
    await write(after(25))
    expect(await cycles()).toHaveLength(3)
    expect((await customerBalance(db, id, now)).total).toMatchObject({ reserved: 0 })
    expect((await customerBalance(db, id, after(25))).total).toMatchObject({ reserved: 1, remaining: 2, resetsAt: after(30) })
    // Chu kỳ trống ở giữa không hiện trong danh sách.
    const [held, ...rest] = await list()
    expect(held).toMatchObject({ state: 'upcoming', renewed: true, startsAt: after(20) })
    expect(rest.map(item => item.id)).toEqual([first])
    await expect(setAutoRenew(db, 'company', id, held!.id, false, after(1))).rejects.toMatchObject({ code: 'in_use' })
    await expect(register(packageId, { start: 'now' }, after(1))).rejects.toThrow(/Hủy các bài đó trước/)
    // Hủy bài hẹn: các chu kỳ tạo trước không còn giá trị, tắt được và hết hạn đúng ngày cũ.
    await db.updateTable('quota_reservations').set({ status: 'released' }).execute()
    expect((await list()).map(item => item.id)).toEqual([first])
    await setAutoRenew(db, 'company', id, first, false, after(1))
    expect(await cycles()).toEqual([[now, after(10), 0]])
  })

  it('gói nối tiếp thay cho tự gia hạn; hủy gói chờ thì tự gia hạn lại; dừng gói thì hết tự gia hạn', async () => {
    const packageId = await save(articles)
    const first = await register(packageId, { autoRenew: true })
    const next = await register(await save(credits), { start: 'after' }, after(5))
    expect(next).toMatchObject({ startsAt: after(30), endsAt: after(60) })
    expect(await plan(after(5))).toMatchObject({ kind: 'articles', autoRenew: false })
    expect(await renewSubscriptions(db, after(35))).toBe(0)
    expect(planActive(await plan(after(60)), after(60))).toBe(false)
    await stopSubscription(db, 'company', id, next.id, after(5))
    expect(await plan(after(5))).toMatchObject({ autoRenew: true })
    await stopSubscription(db, 'company', id, first.id, after(6))
    expect(await renewSubscriptions(db, after(40))).toBe(0)
    expect(planActive(await plan(after(40)), after(40))).toBe(false)
  })

  it('đổi sang gói mới ngay hoặc đổi cách dùng thì gói cũ không gia hạn nữa', async () => {
    const packageId = await save(articles)
    await register(packageId, { autoRenew: true })
    await register(await save(credits), { start: 'now', autoRenew: true }, after(5))
    expect(await cycles()).toEqual([[now, after(5), 0], [after(5), after(35), 1]])
    expect(await plan(after(40))).toMatchObject({ kind: 'credits', startsAt: after(35) })
    await updateCustomer(db, 'company', id, { name: 'Khách', access: { kind: 'own' } })
    expect(await renewSubscriptions(db, after(40))).toBe(0)
    await updateCustomer(db, 'company', id, { name: 'Khách', access: { kind: 'subscription' } })
    expect(planActive(await plan(after(40)), after(40))).toBe(false)
  })

  it('khách tự gia hạn nằm trong nhóm đang dùng gói ngay cả khi chu kỳ mới chưa tạo', async () => {
    await register(await save(articles), { autoRenew: true })
    const names = async (kind: 'articles' | 'none') => (await listCustomers(db, 'company', { kind }, after(31))).items.map(item => item.name)
    expect([await names('articles'), await names('none')]).toEqual([['Khách'], []])
    const created = await createCustomer(db, 'company', { name: 'Mới', access: { kind: 'subscription' }, subscribe: { requestId: randomUUID(), packageId: await save(credits), actorId, autoRenew: true } }, now)
    expect((await customerAccess(db, 'company', created, after(31))).plan).toMatchObject({ kind: 'credits', startsAt: after(30) })
  })

  it('API trả hạn mức cả gói và ngày hết hạn, không có giới hạn ngày thì để trống', async () => {
    await register(await save(credits), {}, new Date(Date.now() - 86_400_000))
    const { plan } = await customerAccess(db, 'company', id, new Date())
    expect(planActive(plan, new Date())).toBe(true)
    const ends = 'endsAt' in plan ? plan.endsAt : null
    expect(await usageFor(db, id, new Date(), [])).toMatchObject({
      quota_mode: 'credits', plan_name: 'Credit', plan_days: 30, auto_renew: false, active: true, active_until: ends, day: null, month: { limit: 1000, remaining: 1000, resets_at: ends },
    })
    const quota = await widgetQuota(db, id, true)
    expect(quota).toMatchObject({ quota_mode: 'credits', credits: { active: true, month: 1000, name: 'Credit', ends_at: ends, auto_renew: false } })
    expect(JSON.parse(JSON.stringify(quota)).credits).not.toHaveProperty('today')
  })
})
