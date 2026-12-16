import { webhookReceiverLaravel, webhookReceiverPhp, type ReceiverFile } from './webhook-receiver.ts'
import { createPublicKey, randomUUID } from 'node:crypto'
import { z } from 'zod'
import { withTransaction, type Database, type Tx } from '@crm/db'
import { checkUrl, NetworkError, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'
import { digest, issueToken, seal, unseal } from '../crypto.ts'
import { notFound, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { ownerCustomerId } from '../system.ts'
import { normalizeDomain, normalizeInternalUrl } from './urls.ts'

/**
 * Website của khách hàng. Quản trị thấy mọi website; khách hàng chỉ thấy website của mình.
 * Kết nối gồm 4 bước: token API, khóa ký, webhook nhận bài, danh mục liên kết (tùy chọn).
 */

export interface SiteContext {
  db: Database
  encryptionKey: Buffer
  /** Webhook và danh mục liên kết: theo WEBHOOK_ALLOW_PRIVATE_NETWORK. */
  sitePolicy: FetchPolicy
  resolve?: Resolver
}

/** Phạm vi của người đang thao tác. customerId null: quản trị, thấy mọi website. */
export interface SiteScope {
  mode: CrmMode
  customerId: string | null
}

export interface SiteInput {
  /** Bắt buộc khi quản trị ở chế độ company tạo website. Không đổi được khi sửa. */
  customerId?: string
  name: string
  domain: string
  webhookUrl?: string | null
  catalogUrl?: string | null
}

export type WebhookState = 'missing_url' | 'missing_secret' | 'ready'
export type CatalogState = 'not_configured' | 'pending' | 'ok' | 'error'

export interface SiteConnection {
  token: { issued: boolean, prefix: string | null }
  signingKey: { fingerprint: string | null, required: boolean }
  webhook: WebhookState
  /** Đã cấp khóa webhook (tải được file nhận bài dựng sẵn). */
  webhookSecret: boolean
  catalog: { state: CatalogState, count: number, error: string | null, syncedAt: Date | null, checkedAt: Date | null }
  /** Số bước đã xong trên 4. */
  done: number
}

export interface SiteDetail {
  id: string
  customerId: string
  customerName: string
  name: string
  domain: string
  webhookUrl: string | null
  catalogUrl: string | null
  connection: SiteConnection
  articles: number
  lastUsedAt: Date | null
  createdAt: Date
}

export interface SiteListItem {
  id: string
  name: string
  domain: string
  customerId: string
  customerName: string
  done: number
  articles: number
  lastUsedAt: Date | null
}

const siteColumns = ['s.id', 's.customer_id', 's.name', 's.domain', 's.token_hash', 's.token_prefix', 's.signing_public_key', 's.proof_required',
  's.webhook_url', 's.webhook_secret_encrypted', 's.catalog_url', 's.catalog_count', 's.catalog_error', 's.catalog_checked_at', 's.catalog_synced_at',
  's.last_used_at', 's.created_at', 'c.name as customer_name'] as const

type SiteRow = {
  id: string, customer_id: string, name: string, domain: string, token_hash: string | null, token_prefix: string | null,
  signing_public_key: string | null, proof_required: number, webhook_url: string | null, webhook_secret_encrypted: string | null,
  catalog_url: string | null, catalog_count: number | null, catalog_error: string | null, catalog_checked_at: Date | null,
  catalog_synced_at: Date | null, last_used_at: Date | null, created_at: Date, customer_name: string,
}

export function connectionOf(row: Omit<SiteRow, 'id' | 'customer_id' | 'name' | 'domain' | 'last_used_at' | 'created_at' | 'customer_name'>): SiteConnection {
  const webhook: WebhookState = !row.webhook_url ? 'missing_url' : !row.webhook_secret_encrypted ? 'missing_secret' : 'ready'
  const catalog: CatalogState = !row.catalog_url ? 'not_configured' : row.catalog_error ? 'error' : row.catalog_synced_at ? 'ok' : 'pending'
  const steps = [Boolean(row.token_hash), Boolean(row.signing_public_key), webhook === 'ready', catalog === 'ok']
  return {
    token: { issued: Boolean(row.token_hash), prefix: row.token_prefix },
    signingKey: { fingerprint: row.signing_public_key ? digest(row.signing_public_key) : null, required: row.proof_required === 1 || Boolean(row.signing_public_key) },
    webhook, webhookSecret: Boolean(row.webhook_secret_encrypted),
    catalog: { state: catalog, count: row.catalog_count ?? 0, error: row.catalog_error, syncedAt: row.catalog_synced_at, checkedAt: row.catalog_checked_at },
    done: steps.filter(Boolean).length,
  }
}

const fields = z.object({
  name: z.string().trim().min(1, 'Nhập tên website.').max(160, 'Tên website tối đa 160 ký tự.'),
  domain: z.string().trim().min(1, 'Nhập tên miền.').max(260, 'Tên miền quá dài.'),
  webhookUrl: z.string().trim().max(2048, 'URL webhook tối đa 2.048 ký tự.').nullish().transform(value => value || null),
  catalogUrl: z.string().trim().max(2048, 'URL danh mục tối đa 2.048 ký tự.').nullish().transform(value => value || null),
})

/** Kiểm tra form website. URL webhook và danh mục phải là địa chỉ công khai (trừ khi env cho phép). */
export function parseSiteInput(input: SiteInput, policy: FetchPolicy) {
  const parsed = fields.safeParse(input)
  if (!parsed.success) throw new UserError('invalid_input', parsed.error.issues[0]?.message ?? 'Thông tin website không hợp lệ.')
  const domain = normalizeDomain(parsed.data.domain)
  const publicUrl = (value: string | null, label: string) => {
    if (!value) return null
    try { return checkUrl(value, policy).toString() } catch (error) {
      if (error instanceof NetworkError) throw new UserError('invalid_input', `${label}: ${error.message}`)
      throw error
    }
  }
  const webhookUrl = publicUrl(parsed.data.webhookUrl, 'URL webhook')
  let catalogUrl = publicUrl(parsed.data.catalogUrl, 'URL danh mục')
  if (catalogUrl) {
    catalogUrl = normalizeInternalUrl(catalogUrl, domain)
    if (!catalogUrl) throw new UserError('invalid_input', 'URL danh mục phải thuộc đúng tên miền website.')
  }
  return { name: parsed.data.name, domain, webhook_url: webhookUrl, catalog_url: catalogUrl }
}

async function siteRow(db: Database | Tx, scope: SiteScope, id: string, lock = false): Promise<SiteRow> {
  let query = db.selectFrom('sites as s').innerJoin('customers as c', 'c.id', 's.customer_id').select(siteColumns).where('s.id', '=', id)
  if (scope.customerId) query = query.where('s.customer_id', '=', scope.customerId)
  const row = await (lock ? query.forUpdate() : query).executeTakeFirst()
  if (!row) throw notFound('website')
  return row
}

async function articleCounts(db: Database, ids: string[]) {
  const counts = new Map<string, number>()
  if (!ids.length) return counts
  const rows = await db.selectFrom('jobs').select(['site_id', eb => eb.fn.countAll<number>().as('n')])
    .where('site_id', 'in', ids).where('status', '=', 'ready').groupBy('site_id').execute()
  for (const row of rows) counts.set(row.site_id, Number(row.n))
  return counts
}

/** Website thuộc khách nào: khách tự tạo thì là chính họ; chế độ single là khách hàng ẩn. */
async function ownerFor(db: Database | Tx, scope: SiteScope, requested?: string): Promise<string> {
  if (scope.customerId) {
    if (requested && requested !== scope.customerId) throw notFound('khách hàng')
    return scope.customerId
  }
  if (scope.mode === 'single') {
    const owner = await ownerCustomerId(db as Database)
    if (!owner) throw new UserError('not_available', 'CRM chưa được cài đặt xong. Khởi động lại CRM.')
    return owner
  }
  if (!requested) throw new UserError('invalid_input', 'Chọn khách hàng cho website.')
  return requested
}

export async function createSite(ctx: SiteContext, scope: SiteScope, input: SiteInput): Promise<string> {
  const values = parseSiteInput(input, ctx.sitePolicy)
  const id = randomUUID()
  await withTransaction(ctx.db, async tx => {
    const customerId = await ownerFor(tx, scope, input.customerId)
    // Khóa chia sẻ dòng khách hàng: xóa khách không chen được giữa lúc thêm website.
    const customer = await tx.selectFrom('customers').select('id').where('id', '=', customerId).forShare().executeTakeFirst()
    if (!customer) throw notFound('khách hàng')
    await tx.insertInto('sites').values({ id, customer_id: customerId, ...values, proof_required: 1 }).execute()
  })
  return id
}

export async function updateSite(ctx: SiteContext, scope: SiteScope, id: string, input: SiteInput): Promise<void> {
  const values = parseSiteInput(input, ctx.sitePolicy)
  await withTransaction(ctx.db, async tx => {
    const current = await siteRow(tx, scope, id, true)
    if (input.customerId && input.customerId !== current.customer_id) {
      throw new UserError('invalid_input', 'Không đổi được khách hàng của website. Tạo website mới cho khách hàng khác.')
    }
    const domainChanged = values.domain !== current.domain
    const catalogChanged = domainChanged || values.catalog_url !== current.catalog_url
    await tx.updateTable('sites').set({
      ...values,
      ...(catalogChanged ? { catalog_count: null, catalog_error: null, catalog_checked_at: null, catalog_synced_at: null, catalog_lease_token: null, catalog_lease_expires_at: null } : {}),
    }).where('id', '=', id).execute()
    if (catalogChanged) await tx.deleteFrom('site_contents').where('site_id', '=', id).execute()
  })
}

/** Không xóa website còn bài viết hay lịch: bài và lịch sử hạn mức phải truy được về website. */
export async function deleteSite(db: Database, scope: SiteScope, id: string): Promise<void> {
  await withTransaction(db, async tx => {
    await siteRow(tx, scope, id, true)
    if (await tx.selectFrom('jobs').select('id').where('site_id', '=', id).limit(1).executeTakeFirst()) {
      throw new UserError('in_use', 'Không xóa được website còn bài viết hoặc lịch đăng. Xóa các bài của website trước.')
    }
    if (await tx.selectFrom('keyword_analyses').select('id').where('site_id', '=', id)
      .where('status', 'in', ['queued', 'running']).limit(1).executeTakeFirst()) {
      throw new UserError('in_use', 'Website còn lượt phân tích từ khóa. Hãy hủy hoặc đợi phân tích xong trước khi xóa.')
    }
    await tx.deleteFrom('article_groups').where('site_id', '=', id).execute()
    await tx.deleteFrom('sites').where('id', '=', id).execute()
  })
}

export async function getSite(db: Database, scope: SiteScope, id: string): Promise<SiteDetail> {
  const row = await siteRow(db, scope, id)
  const articles = await articleCounts(db, [id])
  return {
    id: row.id, customerId: row.customer_id, customerName: row.customer_name, name: row.name, domain: row.domain,
    webhookUrl: row.webhook_url, catalogUrl: row.catalog_url, connection: connectionOf(row), articles: articles.get(id) ?? 0,
    lastUsedAt: row.last_used_at, createdAt: row.created_at,
  }
}

export interface SitePage {
  items: SiteListItem[]
  nextCursor: string | null
}

/** Tìm theo tên, tên miền (không phân biệt dấu); lọc theo khách hàng; phân trang theo (tên, id). */
export async function listSites(db: Database, scope: SiteScope, options: { q?: string, customerId?: string, cursor?: string, limit?: number } = {}): Promise<SitePage> {
  const limit = Math.min(Math.max(options.limit ?? 50, 1), 200)
  let query = db.selectFrom('sites as s').innerJoin('customers as c', 'c.id', 's.customer_id').select(siteColumns)
  if (scope.customerId) query = query.where('s.customer_id', '=', scope.customerId)
  if (options.customerId) query = query.where('s.customer_id', '=', options.customerId)
  const q = options.q?.trim().slice(0, 160)
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
    query = query.where(eb => eb.or([eb('s.name', 'like', like), eb('s.domain', 'like', like)]))
  }
  if (options.cursor) {
    const [name, id] = JSON.parse(Buffer.from(options.cursor, 'base64url').toString('utf8')) as [string, string]
    query = query.where(eb => eb.or([eb('s.name', '>', name), eb.and([eb('s.name', '=', name), eb('s.id', '>', id)])]))
  }
  const rows = await query.orderBy('s.name').orderBy('s.id').limit(limit + 1).execute()
  const page = rows.slice(0, limit)
  const articles = await articleCounts(db, page.map(row => row.id))
  const last = page.at(-1)
  return {
    items: page.map(row => ({
      id: row.id, name: row.name, domain: row.domain, customerId: row.customer_id, customerName: row.customer_name,
      done: connectionOf(row).done, articles: articles.get(row.id) ?? 0, lastUsedAt: row.last_used_at,
    })),
    nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify([last.name, last.id])).toString('base64url') : null,
  }
}

/**
 * Cấp hoặc đổi token API. Token chỉ hiện một lần; CRM lưu SHA-256 và vài ký tự đầu.
 * Token cũ ngừng hoạt động ngay; quyền widget gắn với token cũ cũng mất.
 */
export async function issueSiteToken(db: Database, scope: SiteScope, id: string): Promise<string> {
  const token = issueToken()
  await withTransaction(db, async tx => {
    await siteRow(tx, scope, id, true)
    await tx.updateTable('sites').set({ token_hash: digest(token), token_prefix: token.slice(0, 9), last_used_at: null }).where('id', '=', id).execute()
  })
  return token
}

export async function revokeSiteToken(db: Database, scope: SiteScope, id: string): Promise<void> {
  await withTransaction(db, async tx => {
    await siteRow(tx, scope, id, true)
    await tx.updateTable('sites').set({ token_hash: null, token_prefix: null }).where('id', '=', id).execute()
  })
}

/** Khóa công khai EC P-256 dạng PEM do trình duyệt CRM hoặc máy chủ website tạo. */
export function normalizePublicKey(value: string): string {
  try {
    if (value.length > 1024 || !/^\s*-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----\s*$/.test(value)) throw new Error()
    const key = createPublicKey(value.trim())
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new Error()
    return key.export({ type: 'spki', format: 'pem' }).toString()
  } catch {
    throw new UserError('invalid_input', 'Cần khóa công khai EC P-256 ở định dạng PEM (bắt đầu bằng -----BEGIN PUBLIC KEY-----).')
  }
}

/**
 * Đăng ký hoặc thay khóa ký. expectedFingerprint là vân tay khóa người dùng đang thấy (null nếu chưa có),
 * để hai tab không ghi đè nhau.
 */
export async function setSigningKey(db: Database, scope: SiteScope, id: string, publicKey: string, expectedFingerprint: string | null): Promise<string> {
  const key = normalizePublicKey(publicKey)
  return withTransaction(db, async tx => {
    const site = await siteRow(tx, scope, id, true)
    const current = site.signing_public_key ? digest(site.signing_public_key) : null
    if (current !== expectedFingerprint) throw new UserError('conflict', 'Khóa ký vừa được thay đổi ở nơi khác. Tải lại trang trước khi xác nhận.')
    await tx.updateTable('sites').set({ signing_public_key: key, proof_required: 1 }).where('id', '=', id).execute()
    return digest(key)
  })
}

/** Cấp hoặc đổi khóa ký webhook. Khóa chỉ hiện một lần; CRM lưu bản mã hóa để ký khi gửi bài. */
export async function issueWebhookSecret(ctx: SiteContext, scope: SiteScope, id: string): Promise<string> {
  const secret = issueToken()
  await withTransaction(ctx.db, async tx => {
    await siteRow(tx, scope, id, true)
    await tx.updateTable('sites').set({ webhook_secret_encrypted: seal(secret, ctx.encryptionKey) }).where('id', '=', id).execute()
  })
  return secret
}

/** Code PHP nhận bài dựng sẵn, gắn khóa webhook hiện tại. Chỉ người quản lý website xem được. */
export async function webhookReceiverCode(ctx: SiteContext, scope: SiteScope, id: string, crmUrl: string): Promise<{ php: string, laravel: ReceiverFile[] }> {
  const row = await siteRow(ctx.db, scope, id)
  const stored = await ctx.db.selectFrom('sites').select('webhook_secret_encrypted').where('id', '=', row.id).executeTakeFirstOrThrow()
  if (!stored.webhook_secret_encrypted) throw new UserError('not_available', 'Cấp khóa webhook trước khi lấy code nhận bài.')
  const secret = unseal(stored.webhook_secret_encrypted, ctx.encryptionKey)
  return { php: webhookReceiverPhp({ secret, siteName: row.name, crmUrl }), laravel: webhookReceiverLaravel({ secret, crmUrl }) }
}

/** Cho worker giao bài: URL và khóa ký webhook đã giải mã, hoặc null nếu chưa đủ. */
export async function webhookTarget(db: Database, encryptionKey: Buffer, siteId: string): Promise<{ url: string, secret: string } | null> {
  const row = await db.selectFrom('sites').select(['webhook_url', 'webhook_secret_encrypted']).where('id', '=', siteId).executeTakeFirst()
  if (!row?.webhook_url || !row.webhook_secret_encrypted) return null
  return { url: row.webhook_url, secret: unseal(row.webhook_secret_encrypted, encryptionKey) }
}
