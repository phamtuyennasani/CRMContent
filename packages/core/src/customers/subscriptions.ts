import { randomUUID } from 'node:crypto'
import { ER_DUP_ENTRY, mysqlErrno, sql, withTransaction, type Database, type Tx } from '@crm/db'
import { notFound, requireCompany, UserError } from '../errors.ts'
import { paidFor, receivePayment } from './payments.ts'
import type { CrmMode } from '../mode.ts'
import { dayMs, integer, maxVnd, packageColumns, packageOf, type PackageColumns, type PackageContent, type Plan } from './plan.ts'

/**
 * Gói dịch vụ có thời hạn (sub).
 * - subscription_plans: danh mục gói công ty bán. Sửa hoặc xóa gói không đổi các lượt đã đăng ký.
 * - subscriptions: mỗi lần công ty đăng ký cho khách là một lượt, chép nguyên nội dung gói. Thời gian dùng tính từ lúc đăng ký,
 *   cộng đúng số ngày của gói. Hạn mức tính riêng cho từng lượt, không cộng dồn sang lượt sau.
 * - Tự gia hạn (auto_renew): lượt cuối cùng của khách hết hạn thì chu kỳ mới bắt đầu ngay lúc đó, chép nguyên nội dung lượt trước.
 *   Chỉ lượt cuối cùng được xét, nên gói nối tiếp công ty đăng ký luôn thay cho chu kỳ tự gia hạn.
 *   Worker tạo chu kỳ mới mỗi phút. Lúc giữ hạn mức, chu kỳ còn thiếu cũng được tạo, kể cả cho bài hẹn vào các chu kỳ sau;
 *   lúc chỉ đọc thì tính trước chu kỳ đó. Vì vậy khách không bị ngắt quãng khi worker chậm hoặc đang dừng.
 */

const contentColumns = ['name', 'kind', 'days', 'quantity', 'price_vnd', 'daily_limit', 'image_limit', 'credit_value_vnd', 'max_length', 'text_models', 'image_models'] as const

// ---------------------------------------------------------------------------
// Danh mục gói
// ---------------------------------------------------------------------------

export interface ServicePackage {
  id: string
  content: PackageContent
  /** Số khách đang dùng hoặc đang chờ dùng gói này. */
  customers: number
}

/** Model của gói theo số bài phải đang có trong hệ thống và đúng loại. */
async function checkModels(tx: Tx, content: PackageContent) {
  if (content.kind !== 'articles') return
  const all = [...content.models, ...content.imageModels]
  const found = await tx.selectFrom('ai_models').select(['code', 'purpose']).where('code', 'in', all).execute()
  for (const [purpose, label, codes] of [['text', 'viết bài', content.models], ['image', 'tạo ảnh', content.imageModels]] as const) {
    const missing = codes.filter(code => !found.some(row => row.code === code && row.purpose === purpose))
    if (missing.length) throw new UserError('invalid_input', `Model không tồn tại hoặc không phải model ${label}: ${missing.slice(0, 5).join(', ')}.`)
  }
}

/** Thêm gói (id null) hoặc sửa gói. Trả về id. */
export async function savePackage(db: Database, mode: CrmMode, id: string | null, content: PackageContent): Promise<string> {
  requireCompany(mode, 'Gói dịch vụ')
  const columns = packageColumns(content)
  try {
    return await withTransaction(db, async tx => {
      await checkModels(tx, content)
      if (id) {
        const current = await tx.selectFrom('subscription_plans').select('id').where('id', '=', id).forUpdate().executeTakeFirst()
        if (!current) throw notFound('gói')
        await tx.updateTable('subscription_plans').set(columns).where('id', '=', id).execute()
        return id
      }
      const created = randomUUID()
      await tx.insertInto('subscription_plans').values({ id: created, ...columns }).execute()
      return created
    })
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new UserError('conflict', `Tên gói "${columns.name}" đã được dùng.`)
    throw error
  }
}

export async function deletePackage(db: Database, mode: CrmMode, id: string): Promise<void> {
  requireCompany(mode, 'Gói dịch vụ')
  const result = await db.deleteFrom('subscription_plans').where('id', '=', id).executeTakeFirst()
  if (!Number(result.numDeletedRows)) throw notFound('gói')
}

export async function listPackages(db: Database, mode: CrmMode, at = new Date()): Promise<ServicePackage[]> {
  requireCompany(mode, 'Gói dịch vụ')
  const rows = await db.selectFrom('subscription_plans').select(['id', ...contentColumns]).orderBy('kind').orderBy('quantity').orderBy('name').execute()
  const used = await db.selectFrom('subscriptions as s').select(['s.plan_id', eb => eb.fn.count<number>('s.customer_id').distinct().as('n')])
    .where(notEnded(at)).where('s.plan_id', 'is not', null).groupBy('s.plan_id').execute()
  const customers = new Map(used.map(row => [row.plan_id, Number(row.n)]))
  return rows.map(row => ({ id: row.id, content: packageOf(row), customers: customers.get(row.id) ?? 0 }))
}

// ---------------------------------------------------------------------------
// Quyền dùng của khách tại một thời điểm
// ---------------------------------------------------------------------------

export const accessColumnNames = ['id', 'key_mode', 'quota_mode', 'max_length', 'starts_at', 'ends_at', 'allow_images', 'image_monthly_limit'] as const

export interface AccessRow {
  id: string
  key_mode: 'own' | 'service'
  quota_mode: string
  max_length: number | null
  starts_at: Date | null
  ends_at: Date | null
  allow_images: number
  image_monthly_limit: number | null
}

export interface CustomerAccess {
  plan: Plan
  /** Được tạo ảnh bằng model của công ty. */
  allowImages: boolean
  /** Số ảnh mỗi tháng của khách không dùng gói (key riêng, không giới hạn). null: không giới hạn. */
  imageMonthlyLimit: number | null
}

type SubscriptionRow = PackageColumns & { id: string, starts_at: Date, ends_at: Date, auto_renew: number, renewed_from: string | null }

/** Lượt cuối cùng của khách tự gia hạn: khi hết hạn thì vẫn được dùng, dù chu kỳ mới chưa kịp tạo. s: bảng subscriptions. */
const isLast = sql<boolean>`NOT EXISTS (SELECT 1 FROM subscriptions later WHERE later.customer_id = s.customer_id AND later.starts_at > s.starts_at)`
/** Điều kiện lượt đăng ký s chưa hết hạn, hoặc sẽ tự sang chu kỳ mới. */
export const notEnded = (at: Date) => sql<boolean>`(s.ends_at > ${at} OR (s.auto_renew = 1 AND ${isLast}))`

/**
 * Gói phủ thời điểm đó, kể cả chu kỳ tự gia hạn chưa tạo (id tạm, chưa có khoản giữ nào).
 * Không có thì gói vừa hết hạn, rồi tới gói chờ gần nhất, để màn hình nói rõ gói nào. rows xếp theo starts_at.
 */
function pick(rows: SubscriptionRow[], at: Date): SubscriptionRow | undefined {
  const current = rows.find(row => row.starts_at <= at && at < row.ends_at)
  if (current) return current
  const last = rows.at(-1)
  if (last?.auto_renew && last.ends_at <= at) {
    const cycle = last.days * dayMs
    const startsAt = last.ends_at.getTime() + Math.floor((at.getTime() - last.ends_at.getTime()) / cycle) * cycle
    return { ...last, id: `next:${last.id}`, starts_at: new Date(startsAt), ends_at: new Date(startsAt + cycle) }
  }
  return rows.findLast(row => row.starts_at <= at) ?? rows[0]
}

/** Hết hạn thì tự sang chu kỳ mới: chu kỳ đó đã tạo sẵn, hoặc đây là lượt cuối cùng và đang bật tự gia hạn. */
function renews(rows: SubscriptionRow[], row: SubscriptionRow): boolean {
  const next = rows.find(item => item.starts_at > row.starts_at)
  return next ? next.renewed_from === row.id : row.auto_renew === 1
}

const withoutPlan: Plan = { kind: 'none', maxLength: null, startsAt: null, endsAt: null }

export async function accessFor(db: Database | Tx, mode: CrmMode, customers: AccessRow[], at: Date): Promise<Map<string, CustomerAccess>> {
  const subscribed = mode === 'single' ? [] : customers.filter(row => row.key_mode === 'service' && row.quota_mode !== 'unlimited').map(row => row.id)
  const rows = subscribed.length ? await db.selectFrom('subscriptions').select(['id', 'customer_id', 'starts_at', 'ends_at', 'auto_renew', 'renewed_from', ...contentColumns])
    .where('customer_id', 'in', subscribed).orderBy('starts_at').execute() : []
  const byCustomer = Map.groupBy(rows, row => row.customer_id)
  return new Map(customers.map(row => {
    // Chủ website (chế độ single) luôn không giới hạn. Giữ nguyên cấu hình trong DB khi chuyển lại company.
    let plan: Plan = { kind: 'unlimited', maxLength: null, startsAt: null, endsAt: null }
    if (mode === 'company' && row.key_mode === 'own') plan = { kind: 'own' }
    else if (mode === 'company' && row.quota_mode === 'unlimited') plan = { kind: 'unlimited', maxLength: row.max_length, startsAt: row.starts_at, endsAt: row.ends_at }
    else if (mode === 'company') {
      const own = byCustomer.get(row.id) ?? []
      const current = pick(own, at)
      plan = current ? { ...packageOf(current), subscriptionId: current.id, startsAt: current.starts_at, endsAt: current.ends_at, autoRenew: renews(own, current) } : withoutPlan
    }
    return [row.id, { plan, allowImages: row.allow_images === 1, imageMonthlyLimit: row.image_monthly_limit }]
  }))
}

/**
 * lock: khóa dòng khách hàng trước khi đọc gói, để đăng ký hoặc dừng gói không chen giữa lúc giữ hạn mức.
 * Chu kỳ tự gia hạn phủ thời điểm at cũng được tạo lúc này, vì khoản giữ phải gắn với một lượt đăng ký có thật.
 */
export async function customerAccess(db: Database | Tx, mode: CrmMode, customerId: string, at: Date, lock = false): Promise<CustomerAccess> {
  let query = db.selectFrom('customers').select(accessColumnNames).where('id', '=', customerId)
  if (lock) query = query.forUpdate()
  const row = await query.executeTakeFirst()
  if (!row) throw notFound('khách hàng')
  if (lock && mode === 'company' && row.key_mode === 'service' && row.quota_mode !== 'unlimited') await renewInTx(db as Tx, customerId, at)
  return (await accessFor(db, mode, [row], at)).get(customerId)!
}

// ---------------------------------------------------------------------------
// Đăng ký, gia hạn, dừng gói
// ---------------------------------------------------------------------------

export interface SubscribeInput {
  /** Mã của form: gửi lại cùng mã thì không đăng ký lần nữa. */
  requestId: string
  packageId: string
  /** null khi không gắn với tài khoản nào. */
  actorId: string | null
  /**
   * Bắt buộc khi khách còn gói đang dùng hoặc gói chờ.
   * now: bắt đầu ngay, gói đang dùng dừng lại. after: nối tiếp lúc gói cuối cùng hết hạn.
   */
  start?: 'now' | 'after' | null
  /** Hết hạn thì tự sang chu kỳ mới cùng nội dung. Mặc định tắt. */
  autoRenew?: boolean
  /** Tiền khách phải trả cho lần này, khi khác giá của gói. null: không đặt giá. Các chu kỳ tự gia hạn sau giữ giá này. */
  priceVnd?: number | null
  /** Khách đã trả đủ tiền: ghi luôn một lần nhận tiền hôm nay. */
  paid?: boolean
}

export interface SubscriptionPeriod { id: string, startsAt: Date, endsAt: Date }

/** Tạo các chu kỳ tự gia hạn còn thiếu cho tới khi phủ thời điểm at. Dòng khách hàng phải đang được khóa. Trả về số chu kỳ vừa tạo. */
async function renewInTx(tx: Tx, customerId: string, at: Date): Promise<number> {
  const last = await tx.selectFrom('subscriptions').select(['id', 'plan_id', 'ends_at', 'auto_renew', ...contentColumns])
    .where('customer_id', '=', customerId).orderBy('starts_at', 'desc').limit(1).executeTakeFirst()
  if (!last?.auto_renew || last.ends_at > at) return 0
  const { id, ends_at, text_models, image_models, ...content } = last
  const rows = []
  for (let previous = id, startsAt = ends_at; startsAt <= at;) {
    const cycle = randomUUID()
    const endsAt = new Date(startsAt.getTime() + last.days * dayMs)
    rows.push({
      ...content, text_models: JSON.stringify(text_models), image_models: JSON.stringify(image_models),
      id: cycle, customer_id: customerId, request_id: randomUUID(), renewed_from: previous, starts_at: startsAt, ends_at: endsAt,
    })
    previous = cycle
    startsAt = endsAt
  }
  await tx.insertInto('subscriptions').values(rows).execute()
  return rows.length
}

/** Tự gia hạn cho mọi khách tới hạn, hoặc chỉ một khách. Worker gọi mỗi phút ở chế độ company. Trả về số chu kỳ vừa tạo. */
export async function renewSubscriptions(db: Database, now = new Date(), customerId?: string): Promise<number> {
  let query = db.selectFrom('subscriptions as s').innerJoin('customers as c', 'c.id', 's.customer_id').select('s.customer_id')
    .where('s.auto_renew', '=', 1).where('s.ends_at', '<=', now).where(isLast)
    .where('c.key_mode', '=', 'service').where('c.quota_mode', '<>', 'unlimited')
  if (customerId) query = query.where('s.customer_id', '=', customerId)
  let created = 0
  for (const row of await query.execute()) {
    created += await withTransaction(db, async tx => {
      await tx.selectFrom('customers').select('id').where('id', '=', row.customer_id).forUpdate().executeTakeFirst()
      return renewInTx(tx, row.customer_id, now)
    })
  }
  return created
}

/** Chu kỳ tự gia hạn tạo trước cho bài hẹn mà bài đó đã hủy: coi như chưa có, không hiện và được bỏ khi công ty đổi gói. s: bảng subscriptions. */
export const unusedRenewal = (now: Date) => sql<boolean>`(s.renewed_from IS NOT NULL AND s.starts_at > ${now} AND NOT EXISTS (
  SELECT 1 FROM quota_reservations q WHERE q.subscription_id = s.id AND q.status IN ('reserved', 'used')))`

/** Gói đang dùng và các gói chờ theo thứ tự thời gian, sau khi tạo chu kỳ tới hạn và bỏ chu kỳ tạo trước không còn bài. Dòng khách hàng phải đang được khóa. */
async function openInTx(tx: Tx, customerId: string, now: Date) {
  await renewInTx(tx, customerId, now)
  const open = await tx.selectFrom('subscriptions as s').select(['s.id', 's.starts_at', 's.ends_at', 's.renewed_from', unusedRenewal(now).as('unused')])
    .where('s.customer_id', '=', customerId).where('s.ends_at', '>', now).orderBy('s.starts_at').execute()
  // Chỉ bỏ từ cuối lên để thời gian không bị hở giữa hai chu kỳ.
  while (Number(open.at(-1)?.unused)) await tx.deleteFrom('subscriptions').where('id', '=', open.pop()!.id).execute()
  return open
}

/** Đăng ký trong transaction có sẵn; dòng khách hàng phải đang được khóa. */
export async function subscribeInTx(tx: Tx, customerId: string, input: SubscribeInput, now: Date): Promise<SubscriptionPeriod> {
  if (!/^[0-9a-f-]{36}$/.test(input.requestId)) throw new UserError('invalid_input', 'Tải lại trang rồi thử lại.')
  const saved = await tx.selectFrom('subscriptions').select(['id', 'customer_id', 'plan_id', 'starts_at', 'ends_at']).where('request_id', '=', input.requestId).executeTakeFirst()
  if (saved) {
    if (saved.customer_id === customerId && saved.plan_id === input.packageId) return { id: saved.id, startsAt: saved.starts_at, endsAt: saved.ends_at }
    throw new UserError('conflict', 'Lần đăng ký này đã được lưu với gói khác. Tải lại trang rồi thử lại.')
  }
  const content = await tx.selectFrom('subscription_plans').select(contentColumns).where('id', '=', input.packageId).forShare().executeTakeFirst()
  if (!content) throw new UserError('invalid_input', 'Chọn gói.')
  const open = await openInTx(tx, customerId, now)
  let startsAt = now
  const last = open.at(-1)
  if (last) {
    if (input.start !== 'now' && input.start !== 'after') throw new UserError('invalid_input', 'Khách còn gói đang dùng hoặc gói chờ. Chọn thời điểm bắt đầu gói mới.')
    if (input.start === 'after') startsAt = last.ends_at
    else if (last.starts_at > now) throw new UserError('conflict', last.renewed_from ? 'Đã có bài hẹn viết sau ngày hết hạn. Hủy các bài đó trước khi bắt đầu gói mới ngay.' : 'Khách đang có gói chờ. Hủy gói chờ trước khi bắt đầu gói mới ngay.')
    else {
      // Bài đã nhận giữ nguyên khoản giữ ở gói cũ. Phần chưa dùng của gói cũ không chuyển sang gói mới.
      startsAt = new Date(Math.max(now.getTime(), last.starts_at.getTime() + 1))
      await tx.updateTable('subscriptions').set({ ends_at: startsAt, stopped_at: startsAt, auto_renew: 0 }).where('id', '=', last.id).execute()
    }
  }
  const id = randomUUID()
  const endsAt = new Date(startsAt.getTime() + content.days * dayMs)
  const price = input.priceVnd === undefined ? content.price_vnd : input.priceVnd === null ? null : String(integer(input.priceVnd, 'Giá phải trả', maxVnd, 0))
  if (input.paid && price === null) throw new UserError('invalid_input', 'Nhập giá phải trả để ghi nhận đã trả đủ.')
  await tx.insertInto('subscriptions').values({
    ...content, price_vnd: price, text_models: JSON.stringify(content.text_models), image_models: JSON.stringify(content.image_models),
    id, customer_id: customerId, plan_id: input.packageId, request_id: input.requestId, starts_at: startsAt, ends_at: endsAt, auto_renew: input.autoRenew ? 1 : 0, created_by: input.actorId,
  }).execute()
  // Cùng mã form với lần đăng ký, nên gửi lại form không ghi nhận tiền hai lần.
  if (input.paid && Number(price)) await receivePayment(tx, { kind: 'receive', requestId: input.requestId, customerId, subscriptionId: id, amountVnd: Number(price), note: null, actorId: input.actorId }, now)
  await tx.updateTable('customers').set({ key_mode: 'service', quota_mode: 'subscription' }).where('id', '=', customerId).execute()
  return { id, startsAt, endsAt }
}

export async function subscribe(db: Database, mode: CrmMode, customerId: string, input: SubscribeInput, now = new Date()): Promise<SubscriptionPeriod> {
  requireCompany(mode, 'Gói dịch vụ')
  return withTransaction(db, async tx => {
    const customer = await tx.selectFrom('customers').select('id').where('id', '=', customerId).forUpdate().executeTakeFirst()
    if (!customer) throw notFound('khách hàng')
    return subscribeInTx(tx, customerId, input, now)
  })
}

/** Dừng gói đang dùng ngay bây giờ, hoặc hủy gói chờ. Gói đứng sau phải hủy trước để không bỏ trống khoảng giữa. */
export async function stopSubscription(db: Database, mode: CrmMode, customerId: string, id: string, now = new Date()): Promise<void> {
  requireCompany(mode, 'Gói dịch vụ')
  await withTransaction(db, async tx => {
    await tx.selectFrom('customers').select('id').where('id', '=', customerId).forUpdate().executeTakeFirst()
    const open = await openInTx(tx, customerId, now)
    const row = open.find(item => item.id === id)
    if (!row) throw new UserError('conflict', 'Gói này đã kết thúc.')
    if (row !== open.at(-1)) throw new UserError('conflict', 'Khách còn gói chờ sau gói này. Hủy gói chờ trước.')
    if (row.starts_at <= now) {
      const at = new Date(Math.max(now.getTime(), row.starts_at.getTime() + 1))
      await tx.updateTable('subscriptions').set({ ends_at: at, stopped_at: at, auto_renew: 0 }).where('id', '=', id).execute()
      return
    }
    const held = await tx.selectFrom('quota_reservations').select('id').where('subscription_id', '=', id).where('status', 'in', ['reserved', 'used']).executeTakeFirst()
    if (held) throw new UserError('in_use', 'Đã có bài hẹn viết trong thời gian của gói chờ này. Hủy các bài đó trước.')
    const { paid, refunded } = (await paidFor(tx, [id])).get(id)!
    if (paid > refunded) throw new UserError('in_use', 'Đã ghi nhận tiền của gói chờ này. Ghi hoàn tiền trước khi hủy gói.')
    await tx.deleteFrom('subscriptions').where('id', '=', id).execute()
  })
}

/** Bật hoặc tắt tự gia hạn cho gói cuối cùng của khách (gói đang dùng, hoặc gói nối tiếp nếu có). */
export async function setAutoRenew(db: Database, mode: CrmMode, customerId: string, id: string, enabled: boolean, now = new Date()): Promise<void> {
  requireCompany(mode, 'Gói dịch vụ')
  await withTransaction(db, async tx => {
    const customer = await tx.selectFrom('customers').select(['key_mode', 'quota_mode']).where('id', '=', customerId).forUpdate().executeTakeFirst()
    if (!customer) throw notFound('khách hàng')
    if (customer.key_mode === 'own' || customer.quota_mode === 'unlimited') throw new UserError('conflict', 'Khách đang không dùng gói. Đăng ký gói trước.')
    const last = (await openInTx(tx, customerId, now)).at(-1)
    if (last?.id !== id) throw new UserError('conflict', 'Gói của khách đã thay đổi. Tải lại trang rồi thử lại.')
    // Chu kỳ sau đã nhận bài hẹn: tắt lúc này thì bài đó nằm ngoài gói.
    if (!enabled && last.renewed_from && last.starts_at > now) throw new UserError('in_use', 'Đã có bài hẹn viết sau ngày hết hạn. Hủy hoặc đổi giờ các bài đó trước khi tắt tự gia hạn.')
    await tx.updateTable('subscriptions').set({ auto_renew: enabled ? 1 : 0 }).where('id', '=', id).execute()
  })
}
