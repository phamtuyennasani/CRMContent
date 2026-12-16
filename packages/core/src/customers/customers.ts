import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { ER_DUP_ENTRY, mysqlErrno, withTransaction, type Database, type Tx } from '@crm/db'
import { emailSchema, passwordSchema, usernameSchema } from '../accounts.ts'
import { hashPassword } from '../crypto.ts'
import { notFound, requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { planColumns, planOf, type Plan } from './plan.ts'
import { customerBalance, monthlyRemaining, type Balance } from './quota.ts'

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
  plan: Plan
  /** "Cho phép tạo ảnh" bằng model ảnh của công ty. Mặc định bật. */
  allowImages?: boolean
  /** Số ảnh mỗi tháng bằng model ảnh của công ty (gói không phải Credit). null: không giới hạn. undefined: giữ nguyên. */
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
  sites: number
  articles: number
  createdAt: Date
}

export interface CustomerListItem {
  id: string
  name: string
  email: string | null
  phone: string | null
  plan: Plan['kind']
  /** Hạn mức còn lại tháng này; null nếu gói không có hạn mức. */
  monthRemaining: number | null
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

/** Model của gói theo số bài phải là model viết bài đang có trong hệ thống. */
async function checkModels(tx: Tx, models: string[]) {
  if (!models.length) return
  const found = await tx.selectFrom('ai_models').select('code').where('code', 'in', models).where('purpose', '=', 'text').execute()
  const missing = models.filter(model => !found.some(row => row.code === model))
  if (missing.length) throw new UserError('invalid_input', `Model không tồn tại hoặc không phải model viết bài: ${missing.slice(0, 5).join(', ')}.`)
}

async function saveModels(tx: Tx, customerId: string, models: string[]) {
  await tx.deleteFrom('customer_models').where('customer_id', '=', customerId).execute()
  if (models.length) await tx.insertInto('customer_models').values(models.map(model_code => ({ customer_id: customerId, model_code }))).execute()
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

export async function createCustomer(db: Database, mode: CrmMode, input: CustomerInput): Promise<string> {
  requireCompany(mode, 'Quản lý khách hàng')
  const info = parseContact(input)
  const { columns, models } = planColumns(input.plan)
  const id = randomUUID()
  await withTransaction(db, async tx => {
    await checkModels(tx, models)
    await tx.insertInto('customers').values({ id, ...info, ...columns, ...grants(input), allow_images: input.allowImages === false ? 0 : 1 }).execute()
    await saveModels(tx, id, models)
    if (input.login) await saveLogin(tx, id, input.login, info.name)
  })
  return id
}

/** Form sửa gửi lại toàn bộ thông tin và gói. */
export async function updateCustomer(db: Database, mode: CrmMode, id: string, input: CustomerInput): Promise<void> {
  requireCompany(mode, 'Quản lý khách hàng')
  const info = parseContact(input)
  const { columns, models } = planColumns(input.plan)
  await withTransaction(db, async tx => {
    // Khóa dòng khách hàng: đổi gói không chen giữa lúc đang giữ hạn mức.
    const current = await tx.selectFrom('customers').select('id').where('id', '=', id).forUpdate().executeTakeFirst()
    if (!current) throw notFound('khách hàng')
    await checkModels(tx, models)
    await tx.updateTable('customers').set({ ...info, ...columns, ...grants(input), ...(input.allowImages === undefined ? {} : { allow_images: input.allowImages ? 1 : 0 }) })
      .where('id', '=', id).execute()
    await saveModels(tx, id, models)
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
  const { sites, articles } = await counts(db, [id])
  return {
    id, name: row.name, email: row.email, phone: row.phone, notes: row.notes, plan: balance.plan, allowImages: row.allow_images === 1,
    imageMonthlyLimit: row.image_monthly_limit, allowResearch: row.allow_research === 1,
    login: login ? { username: login.username, enabled: login.enabled === 1 } : null, balance,
    sites: sites.get(id) ?? 0, articles: articles.get(id) ?? 0, createdAt: row.created_at,
  }
}

export interface CustomerPage {
  items: CustomerListItem[]
  nextCursor: string | null
}

/** Danh sách theo tên. Tìm theo tên, email, điện thoại. Phân trang bằng (tên, id). */
export async function listCustomers(db: Database, mode: CrmMode, options: { q?: string, cursor?: string, limit?: number } = {}, at = new Date()): Promise<CustomerPage> {
  requireCompany(mode, 'Quản lý khách hàng')
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200)
  let query = db.selectFrom('customers as c').leftJoin('users as u', 'u.customer_id', 'c.id')
    .select(['c.id', 'c.name', 'c.email', 'c.phone', 'c.key_mode', 'c.quota_mode', 'c.daily_limit', 'c.monthly_limit', 'c.credit_value_vnd',
      'c.max_length', 'c.starts_at', 'c.ends_at', 'u.enabled as login_enabled', 'u.id as login_id'])
  const q = options.q?.trim().slice(0, 160)
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    query = query.where(eb => eb.or([eb('c.name', 'like', like), eb('c.email', 'like', like), eb('c.phone', 'like', like)]))
  }
  if (options.cursor) {
    const [name, id] = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8')) as [string, string]
    query = query.where(eb => eb.or([eb('c.name', '>', name), eb.and([eb('c.name', '=', name), eb('c.id', '>', id)])]))
  }
  const rows = await query.orderBy('c.name').orderBy('c.id').limit(limit + 1).execute()
  const page = rows.slice(0, limit)
  const ids = page.map(row => row.id)
  const remaining = await monthlyRemaining(db, page, at)
  const { sites, articles } = await counts(db, ids)
  const last = page.at(-1)
  return {
    items: page.map(row => ({
      id: row.id, name: row.name, email: row.email, phone: row.phone, plan: planOf(row, []).kind,
      monthRemaining: remaining.get(row.id) ?? null, sites: sites.get(row.id) ?? 0, articles: articles.get(row.id) ?? 0,
      login: row.login_id ? (row.login_enabled ? 'enabled' : 'disabled') : 'none',
    })),
    nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify([last.name, last.id])).toString('base64url') : null,
  }
}
