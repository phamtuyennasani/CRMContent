import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { sql, withTransaction, type Database, type DB } from '@crm/db'
import type { ExpressionBuilder } from 'kysely'
import { NetworkError, publicFetch } from '../ai/public-fetch.ts'
import { notFound, UserError } from '../errors.ts'
import type { SiteContext, SiteScope } from './sites.ts'
import { foldSearchText, indexTerms, normalizeInternalUrl, searchTerms } from './urls.ts'

/**
 * Danh mục liên kết nội bộ: CRM đọc một file JSON trên website (toàn bộ trang đã xuất bản)
 * để gợi ý liên kết khi viết bài. Không xác thực, không theo chuyển hướng, tối đa 5 MB, 2.000 mục, 15 giây.
 */

export interface CatalogItem {
  id: string
  url: string
  title: string
  summary: string
  categories: string[]
}

export class CatalogError extends UserError {
  readonly reason: string
  constructor(reason: string, message: string) {
    super('invalid_input', message)
    this.reason = reason
  }
}

const maxBytes = 5 * 1024 * 1024
const maxItems = 2000
const fetchTimeoutMs = 15_000
const leaseMs = 30_000
/** Đọc lại tự động không quá 5 phút một lần; "Kiểm tra danh mục" luôn đọc lại. */
const cacheMs = 5 * 60_000

export const contentIdSchema = z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/)
const plain = (max: number, required = false) => z.string().trim().max(max)
  .refine(value => !/[<>\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value))
  .refine(value => !required || value.length > 0)
const itemSchema = z.object({
  id: contentIdSchema, url: z.string().trim().min(1).max(2048),
  title: plain(300, true), summary: plain(1200).default(''), categories: z.array(plain(120, true)).max(10).default([]),
}).strict()
const legacyItemSchema = z.object({
  slug: contentIdSchema, name: plain(300, true), desc: plain(1200).default(''),
}).strict()
const itemsSchema = z.array(z.union([itemSchema, legacyItemSchema]))

/** Nhận mảng, hoặc {items, total?, next_cursor: null}; hỗ trợ cả {slug, name, desc} của website cũ. Không phân trang. */
export function validateCatalog(value: unknown, domain: string, catalogUrl?: string): CatalogItem[] {
  let input = value
  if (!Array.isArray(value)) {
    const root = z.object({ items: z.unknown(), next_cursor: z.null().optional(), total: z.number().int().nonnegative().optional() }).strict().safeParse(value)
    if (!root.success) throw new CatalogError('format', 'Danh mục cần JSON chứa toàn bộ items; không hỗ trợ dữ liệu phân trang.')
    input = root.data.items
    if (root.data.total != null && (!Array.isArray(input) || root.data.total !== input.length)) throw new CatalogError('format', 'Danh mục chưa chứa đủ toàn bộ nội dung.')
  }
  if (!Array.isArray(input)) throw new CatalogError('format', 'Danh mục cần là mảng JSON hoặc đối tượng chứa mảng items.')
  if (input.length > maxItems) throw new CatalogError('format', `Danh mục có ${input.length.toLocaleString('vi-VN')} nội dung, vượt giới hạn 2.000 nội dung.`)
  const parsed = itemsSchema.safeParse(input)
  if (!parsed.success) {
    const index = parsed.error.issues[0]?.path[0]
    const location = typeof index === 'number' ? `Nội dung thứ ${index + 1}` : 'Danh mục'
    throw new CatalogError('format', `${location} không đúng định dạng. Mỗi mục cần {id, url, title, summary?, categories?} hoặc {slug, name, desc?}; văn bản thuần và đúng giới hạn độ dài.`)
  }
  const ids = new Set<string>()
  const urls = new Set<string>()
  return parsed.data.map(entry => {
    // Slug cũ là một đoạn đường dẫn; ghép từ gốc website, không từ thư mục chứa file danh mục.
    const item = 'slug' in entry ? {
      id: entry.slug, url: new URL(`/${entry.slug}`, catalogUrl ?? `https://${domain}`).toString(),
      title: entry.name, summary: entry.desc, categories: [],
    } : entry
    const url = normalizeInternalUrl(item.url, domain)
    if (!url) throw new CatalogError('format', `URL "${item.url.slice(0, 100)}" không thuộc đúng website.`)
    if (ids.has(item.id) || urls.has(url)) throw new CatalogError('format', 'Danh mục chứa mã nội dung hoặc URL bị trùng.')
    ids.add(item.id)
    urls.add(url)
    return { id: item.id, url, title: item.title, summary: item.summary, categories: [...new Set(item.categories)] }
  })
}

export async function fetchCatalog(ctx: SiteContext, url: string, domain: string): Promise<CatalogItem[]> {
  let response: Response
  let text: string
  try {
    response = await publicFetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(fetchTimeoutMs), maxBytes }, ctx.sitePolicy, ctx.resolve)
    if (response.status !== 200) throw new CatalogError('http', `Website trả mã ${response.status}; danh mục cần trả 200 trực tiếp.`)
    const type = response.headers.get('content-type') ?? ''
    if (!/^application\/(?:json|[a-z0-9!#$&^_.+-]+\+json)(?:\s*;|\s*$)/i.test(type)) throw new CatalogError('type', 'Website cần trả Content-Type application/json.')
    text = await response.text()
  } catch (error) {
    if (error instanceof CatalogError) throw error
    if (error instanceof NetworkError) {
      throw new CatalogError(error.code, error.code === 'timeout' ? 'Danh mục không phản hồi trong 15 giây.'
        : error.code === 'too_large' ? 'Danh mục vượt giới hạn 5 MB.' : error.message)
    }
    if (error instanceof DOMException) throw new CatalogError('timeout', 'Danh mục không phản hồi trong 15 giây.')
    throw new CatalogError('unreachable', 'Không kết nối được tới danh mục của website.')
  }
  let json: unknown
  try { json = JSON.parse(text) } catch { throw new CatalogError('format', 'Website không trả JSON hợp lệ.') }
  return validateCatalog(json, domain, url)
}

export interface CatalogSyncResult {
  status: 'synced' | 'cached' | 'busy'
  count: number
  syncedAt: Date | null
}

/**
 * Đọc danh mục và thay toàn bộ dữ liệu cũ của website, chỉ sau khi đã kiểm tra hết.
 * Lỗi thì giữ dữ liệu cũ và ghi lý do để hiện ở bước 4.
 */
export async function syncCatalog(ctx: SiteContext, scope: SiteScope, siteId: string, options: { force?: boolean, now?: Date } = {}): Promise<CatalogSyncResult> {
  let query = ctx.db.selectFrom('sites').select(['id', 'customer_id', 'domain', 'catalog_url', 'catalog_count', 'catalog_error', 'catalog_checked_at', 'catalog_synced_at'])
    .where('id', '=', siteId)
  if (scope.customerId) query = query.where('customer_id', '=', scope.customerId)
  const site = await query.executeTakeFirst()
  if (!site) throw notFound('website')
  if (!site.catalog_url) throw new UserError('invalid_input', 'Lưu URL danh mục liên kết trước khi kiểm tra.')
  const now = options.now ?? new Date()
  const existing = { count: site.catalog_count ?? 0, syncedAt: site.catalog_synced_at }
  if (!options.force && !site.catalog_error && site.catalog_synced_at && now.getTime() - site.catalog_synced_at.getTime() < cacheMs) {
    return { status: 'cached', ...existing }
  }

  // Giữ quyền đọc trong 30 giây; người khác đang đọc thì báo "đang kiểm tra".
  const token = randomUUID()
  const claimed = await ctx.db.updateTable('sites').set({ catalog_lease_token: token, catalog_lease_expires_at: new Date(now.getTime() + leaseMs) })
    .where('id', '=', siteId).where('domain', '=', site.domain).where('catalog_url', '=', site.catalog_url)
    .where(eb => eb.or([eb('catalog_lease_expires_at', 'is', null), eb('catalog_lease_expires_at', '<=', now)]))
    .executeTakeFirst()
  if (!Number(claimed.numUpdatedRows)) return { status: 'busy', ...existing }
  // Chỉ ghi khi vẫn giữ quyền đọc và cấu hình website không đổi giữa chừng.
  const owned = (eb: ExpressionBuilder<DB, 'sites'>) => eb.and([
    eb('id', '=', siteId), eb('catalog_lease_token', '=', token), eb('domain', '=', site.domain), eb('catalog_url', '=', site.catalog_url),
  ])

  try {
    const items = await fetchCatalog(ctx, site.catalog_url, site.domain)
    const syncedAt = new Date()
    await withTransaction(ctx.db, async tx => {
      const held = await tx.updateTable('sites').set({ catalog_count: items.length, catalog_error: null, catalog_checked_at: syncedAt,
        catalog_synced_at: syncedAt, catalog_lease_token: null, catalog_lease_expires_at: null })
        .where(owned).executeTakeFirst()
      if (!Number(held.numUpdatedRows)) throw new CatalogError('changed', 'Cấu hình website vừa thay đổi trong lúc kiểm tra. Thử lại.')
      await tx.deleteFrom('site_contents').where('site_id', '=', siteId).execute()
      for (let start = 0; start < items.length; start += 500) {
        await tx.insertInto('site_contents').values(items.slice(start, start + 500).map(item => ({
          site_id: siteId, external_id: item.id, url: item.url, title: item.title, summary: item.summary,
          categories: JSON.stringify(item.categories), search_terms: JSON.stringify(indexTerms([item.title, item.summary, ...item.categories].join(' '))),
        }))).execute()
      }
    })
    return { status: 'synced', count: items.length, syncedAt }
  } catch (error) {
    const safe = error instanceof CatalogError ? error : new CatalogError('storage', 'Không cập nhật được danh mục. Dữ liệu trước đó được giữ lại.')
    await ctx.db.updateTable('sites').set({ catalog_error: safe.message.slice(0, 500), catalog_checked_at: new Date(), catalog_lease_token: null, catalog_lease_expires_at: null })
      .where(owned).execute().catch(() => undefined)
    throw safe
  }
}

export interface LinkCandidate extends CatalogItem {}

/** Số trang ứng viên gửi cho AI khi viết bài. */
export const maxLinkCandidates = 12
/** Số dòng lấy từ database trước khi xếp hạng. */
const prefilterRows = 300

/** Tiêu đề để nhận ra trang trùng, như "Bài A" và "Bài A (1)". */
const titleKey = (title: string) => foldSearchText(title.replace(/\s*\(\d+\)\s*$/, ''))

/** Xếp hạng theo từ khóa, không gọi AI. Trả tối đa 12 trang phù hợp nhất, mỗi tiêu đề một trang. */
export function rankLinkCandidates(rows: readonly CatalogItem[], options: { domain: string, keyword: string, context?: string, excludeTitles?: string[], excludeIds?: string[] }): LinkCandidate[] {
  const mainTerms = searchTerms(options.keyword)
  if (!mainTerms.length) return []
  const queryTerms = new Set([...mainTerms, ...searchTerms(options.context ?? '')].slice(0, 24))
  const phrase = foldSearchText(options.keyword)
  const excludedTitles = new Set((options.excludeTitles ?? []).map(foldSearchText))
  const excludedIds = new Set(options.excludeIds ?? [])
  const seen = new Set<string>()
  const ranked = rows.flatMap(row => {
    const url = normalizeInternalUrl(row.url, options.domain)
    if (!url || excludedIds.has(row.id) || excludedTitles.has(foldSearchText(row.title)) || seen.has(url)) return []
    seen.add(url)
    const title = foldSearchText(row.title)
    const categories = foldSearchText(row.categories.join(' '))
    const text = foldSearchText([row.title, row.summary, ...row.categories].join(' '))
    const terms = new Set(indexTerms([row.title, row.summary, ...row.categories].join(' ')))
    const mainOverlap = mainTerms.filter(term => terms.has(term)).length
    const phraseMatch = phrase.length >= 2 && ` ${text} `.includes(` ${phrase} `)
    if (!phraseMatch && mainOverlap < Math.min(2, mainTerms.length)) return []
    // Một từ chung chung quá yếu, trừ khi khớp nguyên cụm.
    if (mainTerms.length === 1 && !phraseMatch) return []
    const score = mainOverlap * 5 + [...queryTerms].filter(term => terms.has(term)).length
      + mainTerms.filter(term => ` ${title} `.includes(` ${term} `)).length * 3
      + mainTerms.filter(term => ` ${categories} `.includes(` ${term} `)).length * 2
      + (phraseMatch ? 10 : 0)
    return [{ candidate: { ...row, url }, score }]
  }).sort((a, b) => b.score - a.score || a.candidate.id.localeCompare(b.candidate.id))
  // Website hay có bản sao "Bài A (1)": chỉ giữ trang điểm cao nhất của mỗi tiêu đề.
  const titles = new Set<string>()
  return ranked.filter(({ candidate }) => {
    const key = titleKey(candidate.title)
    if (titles.has(key)) return false
    titles.add(key)
    return true
  }).slice(0, maxLinkCandidates).map(row => row.candidate)
}

/**
 * Lấy tối đa 300 trang có chung từ với từ khóa chính (qua chỉ mục JSON), trang khớp nhiều từ trước, rồi xếp hạng.
 * Chỉ lọc theo từ khóa chính vì ứng viên bắt buộc khớp từ khóa chính; từ của dàn ý chỉ dùng để chấm điểm.
 * Lọc cả theo từ dàn ý thì gần như mọi trang đều khớp và giới hạn số dòng cắt mất trang phù hợp nhất.
 */
export async function selectLinkCandidates(db: Database, options: { siteId: string, domain: string, keyword: string, context?: string, excludeTitles?: string[], excludeIds?: string[] }): Promise<LinkCandidate[]> {
  const terms = searchTerms(options.keyword).slice(0, 24)
  if (!terms.length) return []
  const matched = sql.join(terms.map(term => sql`(${term} MEMBER OF (search_terms))`), sql` + `)
  let query = db.selectFrom('site_contents').select(['external_id', 'url', 'title', 'summary', 'categories'])
    .where('site_id', '=', options.siteId)
    .where(sql<boolean>`JSON_OVERLAPS(search_terms, CAST(${JSON.stringify(terms)} AS JSON))`)
  if (options.excludeIds?.length) query = query.where('external_id', 'not in', options.excludeIds.slice(0, 20))
  const rows = await query.orderBy(sql`(${matched})`, 'desc').orderBy('updated_at', 'desc').orderBy('external_id').limit(prefilterRows).execute()
  return rankLinkCandidates(rows.map(row => ({
    id: row.external_id, url: row.url, title: row.title, summary: row.summary, categories: (row.categories as string[] | null) ?? [],
  })), options)
}
