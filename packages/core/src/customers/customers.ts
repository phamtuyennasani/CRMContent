import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ER_DUP_ENTRY, mysqlErrno, withTransaction, type Database, type Tx } from '@crm/db'
import { emailSchema, passwordSchema, usernameSchema } from '../accounts.ts'
import { hashPassword } from '../crypto.ts'
import { notFound, requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { accessColumns, type Access, type Plan } from './plan.ts'
import { customerBalance, customerQuotas, imageBalance, type Balance, type CustomerQuota, type ImageBalance } from './quota.ts'
import { accessColumnNames, notEnded, subscribeInTx, type SubscribeInput } from './subscriptions.ts'

/**
 * Khách hàng của công ty (chế độ company). Chế độ single chỉ có một khách hàng ẩn,
 * không thêm, sửa hay xóa qua đây.
 */

export interface CustomerLoginInput {
  /** Cho phép đăng nhập. Tắt thì mọi phiên đang mở bị đăng xuất. */
  enabled: boolean
  username: string
  /** Bắt buộc khi tạo tài khoản. Khi sửa: bỏ trống để giữ mật khẩu cũ. */
  password?: string
}

export interface CustomerInput {
  name: string
  email?: string | null
  phone?: string | null
  notes?: string | null
  /** Cách dùng: theo gói dịch vụ, chỉ key riêng, hoặc không giới hạn. */
  access: Access
  /** Đăng ký luôn một gói khi tạo khách. Chỉ dùng với createCustomer. */
  subscribe?: Omit<SubscribeInput, 'start'> | null
  /** "Cho phép tạo ảnh" bằng model ảnh của công ty. Mặc định bật. */
  allowImages?: boolean
  /** Số ảnh mỗi tháng bằng model ảnh của công ty, cho khách không dùng gói. null: không giới hạn. undefined: giữ nguyên. */
  imageMonthlyLimit?: number | null
  /** Cho dùng API tìm kiếm của công ty. undefined: giữ nguyên. */
  allowResearch?: boolean
  /** undefined: giữ nguyên. null: xóa tài khoản đăng nhập. */
  login?: CustomerLoginInput | null
}

export interface CustomerLogin {
  username: string
  enabled: boolean
}

export interface CustomerDetail {
  id: string
  name: string
  email: string | null
  phone: string | null
  notes: string | null
  plan: Plan
  allowImages: boolean
  imageMonthlyLimit: number | null
  allowResearch: boolean
  login: CustomerLogin | null
  balance: Balance
  /** Số ảnh đã dùng và còn lại của gói, hoặc của tháng này với khách không dùng gói. null: không giới hạn hoặc không được tạo ảnh bằng API của công ty. */
  images: ImageBalance | null
  sites: number
  articles: number
  createdAt: Date
}

export interface CustomerListItem {
  id: string
  name: string
  email: string | null
  phone: string | null
  balance: Balance
  /** Số ảnh được cấp và còn lại; null nếu không có hạn mức ảnh. */
  images: CustomerQuota['images']
  sites: number
  articles: number
  login: 'none' | 'enabled' | 'disabled'
}

const contact = z.object({
  name: z.string().trim().min(1, 'Nhập tên khách hàng.').max(160, 'Tên tối đa 160 ký tự.'),
  email: z.union([z.literal(''), emailSchema]).nullish().transform(value => value || null),
  phone: z.string().trim().max(80, 'Số điện thoại tối đa 80 ký tự.').nullish().transform(value => value || null),
  notes: z.string().trim().max(4000, 'Ghi chú tối đa 4.000 ký tự.').nullish().transform(value => value || null),
})

function parseContact(input: CustomerInput) {
  const result = contact.safeParse(input)
  if (!result.success) throw new UserError('invalid_input', result.error.issues[0]?.message ?? 'Thông tin khách hàng không hợp lệ.')
  return result.data
}

async function saveLogin(tx: Tx, customerId: string, login: CustomerLoginInput | null, displayName: string) {
  const current = await tx.selectFrom('users').select(['id', 'username']).where('customer_id', '=', customerId).forUpdate().executeTakeFirst()
  if (login === null) {
    if (current) await tx.deleteFrom('users').where('id', '=', current.id).execute()
    return
  }
  const username = usernameSchema.safeParse(login.username)
  if (!username.success) throw new UserError('invalid_input', username.error.issues[0]?.message ?? 'Tên đăng nhập không hợp lệ.')
  let passwordHash: string | undefined
  if (login.password) {
    const password = passwordSchema.safeParse(login.password)
    if (!password.success) throw new UserError('invalid_input', password.error.issues[0]?.message ?? 'Mật khẩu không hợp lệ.')
    passwordHash = await hashPassword(login.password)
  } else if (!current) {
    throw new UserError('invalid_input', 'Nhập mật khẩu cho tài khoản đăng nhập.')
  }
  try {
    if (!current) {
      await tx.insertInto('users').values({
        id: randomUUID(), role: 'customer', customer_id: customerId, username: username.data, display_name: displayName,
        password_hash: passwordHash!, enabled: login.enabled ? 1 : 0, email: null, email_revision: 0,
      }).execute()
      return
    }
    await tx.updateTable('users').set({
      username: username.data, display_name: displayName, enabled: login.enabled ? 1 : 0, ...(passwordHash ? { password_hash: passwordHash } : {}),
    }).where('id', '=', current.id).execute()
    // Đặt lại mật khẩu, tắt đăng nhập hay đổi tên đăng nhập: đăng xuất mọi thiết bị.
    if (passwordHash || !login.enabled || username.data !== current.username) {
      await tx.deleteFrom('sessions').where('user_id', '=', current.id).execute()
      await tx.deleteFrom('trusted_devices').where('user_id', '=', current.id).execute()
    }
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new UserError('conflict', `Tên đăng nhập "${username.data}" đã được sử dụng.`)
    throw error
  }
}

/** Số ảnh mỗi tháng và quyền dùng API tìm kiếm của công ty. */
function grants(input: CustomerInput) {
  const limit = input.imageMonthlyLimit
  if (limit !== undefined && limit !== null && !(Number.isInteger(limit) && limit >= 1 && limit <= 1_000_000)) {
    throw new UserError('invalid_input', 'Số ảnh mỗi tháng phải là số nguyên từ 1 đến 1.000.000, bỏ trống nếu không giới hạn.')
  }
  return {
    ...(limit !== undefined ? { image_monthly_limit: limit } : {}),
    ...(input.allowResearch !== undefined ? { allow_research: input.allowResearch ? 1 : 0 } : {}),
  }
}

export async function createCustomer(db: Database, mode: CrmMode, input: CustomerInput, now = new Date()): Promise<string> {
  requireCompany(mode, 'Quản lý khách hàng')
  const info = parseContact(input)
  const columns = accessColumns(input.access)
  const id = randomUUID()
  await withTransaction(db, async tx => {
    await tx.insertInto('customers').values({ id, ...info, ...columns, ...grants(input), allow_images: input.allowImages === false ? 0 : 1 }).execute()
    if (input.subscribe) await subscribeInTx(tx, id, input.subscribe, now)
    if (input.login) await saveLogin(tx, id, input.login, info.name)
  })
  return id
}

/**
 * Form sửa gửi lại toàn bộ thông tin và cách dùng. Các gói đã đăng ký giữ nguyên, kể cả khi khách tạm chuyển sang cách dùng khác,
 * nhưng tự gia hạn bị tắt lúc đó: khách không dùng gói thì không phát sinh chu kỳ mới.
 */
export async function updateCustomer(db: Database, mode: CrmMode, id: string, input: CustomerInput): Promise<void> {
  requireCompany(mode, 'Quản lý khách hàng')
  const info = parseContact(input)
  const columns = accessColumns(input.access)
  await withTransaction(db, async tx => {
    // Khóa dòng khách hàng: đổi cách dùng không chen giữa lúc đang giữ hạn mức.
    const current = await tx.selectFrom('customers').select('id').where('id', '=', id).forUpdate().executeTakeFirst()
    if (!current) throw notFound('khách hàng')
    await tx.updateTable('customers').set({ ...info, ...columns, ...grants(input), ...(input.allowImages === undefined ? {} : { allow_images: input.allowImages ? 1 : 0 }) })
      .where('id', '=', id).execute()
    if (input.access.kind !== 'subscription') await tx.updateTable('subscriptions').set({ auto_renew: 0 }).where('customer_id', '=', id).where('auto_renew', '=', 1).execute()
    if (input.login !== undefined) await saveLogin(tx, id, input.login, info.name)
  })
}

/** Chỉ xóa được khách khi không còn website và bài viết. */
export async function deleteCustomer(db: Database, mode: CrmMode, id: string): Promise<void> {
  requireCompany(mode, 'Quản lý khách hàng')
  await withTransaction(db, async tx => {
    const current = await tx.selectFrom('customers').select('id').where('id', '=', id).forUpdate().executeTakeFirst()
    if (!current) throw notFound('khách hàng')
    const site = await tx.selectFrom('sites').select('id').where('customer_id', '=', id).limit(1).executeTakeFirst()
    const job = await tx.selectFrom('jobs').select('id').where('customer_id', '=', id).limit(1).executeTakeFirst()
    if (site || job) throw new UserError('in_use', 'Chỉ xóa được khách hàng khi không còn website và bài viết. Xóa website và bài viết của khách trước.')
    // Bảng nhóm từ khóa và nhật ký không có khóa ngoại cascade được xử lý ở đây khi có thêm.
    await tx.deleteFrom('users').where('customer_id', '=', id).execute()
    // Số tiền đã nhận được giữ cho báo cáo doanh thu. Ghi chú có thể có thông tin của khách nên xóa.
    await tx.updateTable('subscription_payments').set({ note: null }).where('customer_id', '=', id).execute()
    await tx.updateTable('credit_topups').set({ note: null }).where('customer_id', '=', id).execute()
    await tx.deleteFrom('customers').where('id', '=', id).execute()
  })
}

async function counts(db: Database, ids: string[]) {
  const sites = new Map<string, number>()
  const articles = new Map<string, number>()
  if (!ids.length) return { sites, articles }
  const siteRows = await db.selectFrom('sites').select(['customer_id', eb => eb.fn.countAll<number>().as('n')])
    .where('customer_id', 'in', ids).groupBy('customer_id').execute()
  const jobRows = await db.selectFrom('jobs').select(['customer_id', eb => eb.fn.countAll<number>().as('n')])
    .where('customer_id', 'in', ids).where('status', '=', 'ready').groupBy('customer_id').execute()
  for (const row of siteRows) sites.set(row.customer_id, Number(row.n))
  for (const row of jobRows) articles.set(row.customer_id, Number(row.n))
  return { sites, articles }
}

export async function getCustomer(db: Database, mode: CrmMode, id: string, at = new Date()): Promise<CustomerDetail> {
  requireCompany(mode, 'Quản lý khách hàng')
  const row = await db.selectFrom('customers').selectAll().where('id', '=', id).executeTakeFirst()
  if (!row) throw notFound('khách hàng')
  const login = await db.selectFrom('users').select(['username', 'enabled']).where('customer_id', '=', id).executeTakeFirst()
  const balance = await customerBalance(db, id, at)
  const images = await imageBalance(db, mode, id, at)
  const { sites, articles } = await counts(db, [id])
  return {
    id, name: row.name, email: row.email, phone: row.phone, notes: row.notes, plan: balance.plan, allowImages: row.allow_images === 1,
    imageMonthlyLimit: row.image_monthly_limit, allowResearch: row.allow_research === 1,
    login: login ? { username: login.username, enabled: login.enabled === 1 } : null, balance, images,
    sites: sites.get(id) ?? 0, articles: articles.get(id) ?? 0, createdAt: row.created_at,
  }
}

export interface CustomerPage {
  items: CustomerListItem[]
  nextCursor: string | null
}

export interface CustomerFilter {
  q?: string
  /** Gói đang dùng: articles, credits; none: chưa có gói hoặc gói đã hết hạn; own, unlimited: khách không dùng gói. */
  kind?: Plan['kind'] | null
  cursor?: string
  /** Bỏ qua số dòng này, thay cho cursor khi chuyển theo số trang. */
  offset?: number
  limit?: number
}

/** Danh sách theo tên. Tìm theo tên, email, điện thoại. Phân trang bằng (tên, id) hoặc số dòng bỏ qua. */
export async function listCustomers(db: Database, mode: CrmMode, options: CustomerFilter = {}, at = new Date()): Promise<CustomerPage> {
  requireCompany(mode, 'Quản lý khách hàng')
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200)
  let query = db.selectFrom('customers as c').leftJoin('users as u', 'u.customer_id', 'c.id')
    .select(accessColumnNames.map(name => `c.${name}` as const)).select(['c.name', 'c.email', 'c.phone', 'u.enabled as login_enabled', 'u.id as login_id'])
  const q = options.q?.trim().slice(0, 160)
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    query = query.where(eb => eb.or([eb('c.name', 'like', like), eb('c.email', 'like', like), eb('c.phone', 'like', like)]))
  }
  const kind = options.kind
  if (kind === 'own') query = query.where('c.key_mode', '=', 'own')
  else if (kind) {
    query = query.where('c.key_mode', '=', 'service').where('c.quota_mode', kind === 'unlimited' ? '=' : '<>', 'unlimited')
    if (kind !== 'unlimited') query = query.where(({ not, exists, selectFrom }) => {
      const current = selectFrom('subscriptions as s').select('s.id').whereRef('s.customer_id', '=', 'c.id').where('s.starts_at', '<=', at).where(notEnded(at))
      return kind === 'none' ? not(exists(current)) : exists(current.where('s.kind', '=', kind))
    })
  }
  if (options.cursor) {
    const [name, id] = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8')) as [string, string]
    query = query.where(eb => eb.or([eb('c.name', '>', name), eb.and([eb('c.name', '=', name), eb('c.id', '>', id)])]))
  }
  const rows = await query.orderBy('c.name').orderBy('c.id').limit(limit + 1).offset(options.offset ?? 0).execute()
  const page = rows.slice(0, limit)
  const ids = page.map(row => row.id)
  const quotas = await customerQuotas(db, mode, page, at)
  const { sites, articles } = await counts(db, ids)
  const last = page.at(-1)
  return {
    items: page.map(row => ({
      id: row.id, name: row.name, email: row.email, phone: row.phone, ...quotas.get(row.id)!, sites: sites.get(row.id) ?? 0, articles: articles.get(row.id) ?? 0,
      login: row.login_id ? (row.login_enabled ? 'enabled' : 'disabled') : 'none',
    })),
    nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify([last.name, last.id])).toString('base64url') : null,
  }
}
