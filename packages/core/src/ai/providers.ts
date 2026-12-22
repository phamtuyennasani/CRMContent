import { randomUUID } from 'node:crypto'
import { ER_DUP_ENTRY, mysqlErrno, withTransaction, type Database, type Tx } from '@crm/db'
import { seal, unseal } from '../crypto.ts'
import { notFound, UserError } from '../errors.ts'
import { defaultImageSize } from '../media/image-size.ts'
import { outlineTokenLimit, outlineTokenRange } from '../writing/outline-limit.ts'
import { creditPriceText } from './credits.ts'
import { checkApiKey, generateImage, imageSizePattern, listModels, normalizeBaseUrl, ProviderError, testChatModel, type Connection } from './openai.ts'
import type { FetchPolicy, Resolver } from './public-fetch.ts'

/**
 * Nhà cung cấp API tương thích OpenAI do quản trị thêm, và các model đã chọn từ /models.
 * Phân quyền (chỉ quản trị) nằm ở tầng gọi; các hàm ở đây kiểm tra dữ liệu và trạng thái.
 */

export type Purpose = 'text' | 'image'

export interface AiContext {
  db: Database
  encryptionKey: Buffer
  /** Cho nhà cung cấp do quản trị thêm: theo AI_ALLOW_PRIVATE_NETWORK. */
  policy: FetchPolicy
  /**
   * Cho key riêng của khách. Mặc định luôn chặn mạng nội bộ và bắt buộc https;
   * chỉ test mới đặt khác để gọi máy chủ giả lập trên máy.
   */
  customerPolicy?: FetchPolicy
  resolve?: Resolver
}

export type ProviderStatus = 'active' | 'disabled' | 'key_error' | 'error'

export interface ProviderSummary {
  code: string
  purpose: Purpose
  name: string
  baseUrl: string
  enabled: boolean
  status: ProviderStatus
  lastErrorCode: string | null
  lastCheckedAt: Date | null
  enabledModels: Record<Purpose, number>
  limits: ProviderLimits
}

export interface ProviderLimits {
  maxConcurrency: number
  requestsPerMinute: number
  tokensPerMinute: number
}

export interface ModelInfo {
  code: string
  providerCode: string
  purpose: Purpose
  upstreamModel: string
  name: string
  enabled: boolean
  isDefault: boolean
  imageSize: string | null
  /** Trần token đầu ra khi lập dàn ý của model viết bài. null: dùng mặc định của hệ thống. */
  outlineTokens: number | null
  /** Credit cho 1 triệu token hoặc 1 ảnh (chế độ company). null: chưa dùng được với gói Credit. */
  creditPrice: string | null
  /** Nhà cung cấp không còn liệt kê model này trong /models. */
  missing: boolean
}

/** Model trong danh sách /models, kèm mã đã lưu nếu đã chọn. */
export interface ListedModel {
  id: string
  saved: Partial<Record<Purpose, string>>
}

const activeJobStatuses = ['scheduled', 'queued', 'writing'] as const

/** Dùng chung số luồng giữa viết bài và phân nhóm từ khóa. */
export async function providerBusy(tx: Tx, code: string) {
  const provider = await tx.selectFrom('ai_providers').select('max_concurrency').where('code', '=', code).forUpdate().executeTakeFirst()
  if (!provider) return false
  const writing = await tx.selectFrom('jobs').select(eb => eb.fn.countAll().as('n'))
    .where('status', '=', 'writing').where('key_mode', '=', 'service').where('provider_code', '=', code).executeTakeFirstOrThrow()
  const keywords = await tx.selectFrom('keyword_analyses as k').innerJoin('ai_calls as a', 'a.analysis_id', 'k.id')
    .select(eb => eb.fn.countAll().as('n')).where('k.status', '=', 'running')
    .where('a.status', '=', 'running').where('a.provider_code', '=', code).executeTakeFirstOrThrow()
  return Number(writing.n) + Number(keywords.n) >= provider.max_concurrency
}

const nameOf = (value: string) => {
  const name = value.trim().replace(/\s+/g, ' ')
  if (!name) throw new UserError('invalid_input', 'Nhập tên nhà cung cấp.')
  if (name.length > 160) throw new UserError('invalid_input', 'Tên tối đa 160 ký tự.')
  return name
}

function statusOf(row: { enabled: number, last_error_code: string | null }): ProviderStatus {
  if (!row.enabled) return 'disabled'
  if (row.last_error_code === 'unauthorized') return 'key_error'
  return row.last_error_code ? 'error' : 'active'
}

const toModel = (row: {
  code: string, provider_code: string, purpose: Purpose, upstream_model: string, display_name: string,
  enabled: number, is_default: number, image_size: string | null, outline_tokens: number | null, credit_price: string | null, missing_since: Date | null,
}): ModelInfo => ({
  code: row.code, providerCode: row.provider_code, purpose: row.purpose, upstreamModel: row.upstream_model, name: row.display_name,
  enabled: row.enabled === 1, isDefault: row.is_default === 1, imageSize: row.image_size, outlineTokens: row.outline_tokens,
  creditPrice: creditPriceText(row.credit_price), missing: row.missing_since !== null,
})

const modelColumns = ['code', 'provider_code', 'purpose', 'upstream_model', 'display_name', 'enabled', 'is_default', 'image_size', 'outline_tokens', 'credit_price', 'missing_since'] as const

async function providerRow(db: Database | Tx, code: string) {
  const row = await db.selectFrom('ai_providers').selectAll().where('code', '=', code).executeTakeFirst()
  if (!row) throw notFound('nhà cung cấp')
  return row
}

function connectionOf(row: { base_url: string, api_key_encrypted: string }, key: Buffer): Connection {
  return { baseUrl: row.base_url, apiKey: unseal(row.api_key_encrypted, key) }
}

/** Ghi kết quả gọi nhà cung cấp, để danh sách hiện "Lỗi key" mà không phải gọi lại. */
async function recordCheck<T>(ctx: AiContext, code: string, work: () => Promise<T>): Promise<T> {
  try {
    const result = await work()
    await ctx.db.updateTable('ai_providers').set({ last_error_code: null, last_checked_at: new Date() }).where('code', '=', code).execute()
    return result
  } catch (error) {
    if (error instanceof ProviderError) {
      await ctx.db.updateTable('ai_providers').set({ last_error_code: error.code, last_checked_at: new Date() }).where('code', '=', code).execute()
    }
    throw error
  }
}

export async function listProviders(db: Database): Promise<ProviderSummary[]> {
  const rows = await db.selectFrom('ai_providers as p')
    .select(['p.code', 'p.purpose', 'p.display_name', 'p.base_url', 'p.enabled', 'p.last_error_code', 'p.last_checked_at',
      'p.max_concurrency', 'p.requests_per_minute', 'p.tokens_per_minute'])
    .select(eb => [
      eb.selectFrom('ai_models').select(eb.fn.countAll<number>().as('n')).whereRef('provider_code', '=', 'p.code').where('purpose', '=', 'text').where('enabled', '=', 1).as('text_models'),
      eb.selectFrom('ai_models').select(eb.fn.countAll<number>().as('n')).whereRef('provider_code', '=', 'p.code').where('purpose', '=', 'image').where('enabled', '=', 1).as('image_models'),
    ])
    .orderBy('p.display_name').execute()
  return rows.map(row => ({
    code: row.code, purpose: row.purpose, name: row.display_name, baseUrl: row.base_url, enabled: row.enabled === 1, status: statusOf(row),
    lastErrorCode: row.last_error_code, lastCheckedAt: row.last_checked_at,
    enabledModels: { text: Number(row.text_models ?? 0), image: Number(row.image_models ?? 0) },
    limits: { maxConcurrency: row.max_concurrency, requestsPerMinute: row.requests_per_minute, tokensPerMinute: row.tokens_per_minute },
  }))
}

export async function getProvider(db: Database, code: string): Promise<ProviderSummary & { models: ModelInfo[] }> {
  const provider = (await listProviders(db)).find(item => item.code === code)
  if (!provider) throw notFound('nhà cung cấp')
  const models = await db.selectFrom('ai_models').select(modelColumns).where('provider_code', '=', code)
    .orderBy('purpose').orderBy('display_name').execute()
  return { ...provider, models: models.map(toModel) }
}

export interface ConnectInput {
  purpose?: Purpose
  name: string
  baseUrl: string
  apiKey: string
}

/**
 * Bước "Kết nối": gọi /models bằng key vừa nhập. Chỉ lưu khi lấy được danh sách,
 * để không có nhà cung cấp sai địa chỉ hay sai key nằm trong hệ thống.
 */
export async function connectProvider(ctx: AiContext, input: ConnectInput): Promise<{ code: string, models: string[] }> {
  const purpose = input.purpose ?? 'text'
  if (purpose !== 'text' && purpose !== 'image') throw new UserError('invalid_input', 'Chọn loại API.')
  const name = nameOf(input.name)
  const connection = { baseUrl: normalizeBaseUrl(input.baseUrl, ctx.policy), apiKey: checkApiKey(input.apiKey) }
  if (await ctx.db.selectFrom('ai_providers').select('code').where('purpose', '=', purpose).where('display_name', '=', name).executeTakeFirst()) {
    throw new UserError('conflict', `Đã có nhà cung cấp tên "${name}".`)
  }
  const models = await listModels(connection, ctx)
  const code = randomUUID()
  try {
    await ctx.db.insertInto('ai_providers').values({
      code, purpose, display_name: name, base_url: connection.baseUrl, api_key_encrypted: seal(connection.apiKey, ctx.encryptionKey),
      enabled: 1, last_error_code: null, last_checked_at: new Date(),
    }).execute()
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new UserError('conflict', `Đã có nhà cung cấp tên "${name}".`)
    throw error
  }
  return { code, models }
}

export interface ProviderUpdate {
  name?: string
  baseUrl?: string
  /** Có thể bỏ trống để giữ key cũ nếu Base URL không đổi. */
  apiKey?: string
  enabled?: boolean
  limits?: Partial<ProviderLimits>
}

function checkLimit(value: number | undefined, label: string, max: number): number | undefined {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || value < 1 || value > max) throw new UserError('invalid_input', `${label} phải là số nguyên từ 1 đến ${max.toLocaleString('vi-VN')}.`)
  return value
}

/** Đổi Base URL hoặc key thì kiểm tra lại bằng /models trước khi lưu. */
export async function updateProvider(ctx: AiContext, code: string, update: ProviderUpdate): Promise<void> {
  const row = await providerRow(ctx.db, code)
  const values: Record<string, unknown> = {}
  if (update.name !== undefined) values.display_name = nameOf(update.name)
  if (update.enabled !== undefined) values.enabled = update.enabled ? 1 : 0
  const limits = update.limits ?? {}
  const concurrency = checkLimit(limits.maxConcurrency, 'Số yêu cầu đồng thời', 1000)
  const rpm = checkLimit(limits.requestsPerMinute, 'Số yêu cầu mỗi phút', 1_000_000)
  const tpm = checkLimit(limits.tokensPerMinute, 'Số token mỗi phút', 1_000_000_000)
  if (concurrency !== undefined) values.max_concurrency = concurrency
  if (rpm !== undefined) values.requests_per_minute = rpm
  if (tpm !== undefined) values.tokens_per_minute = tpm

  const newBase = update.baseUrl !== undefined ? normalizeBaseUrl(update.baseUrl, ctx.policy) : row.base_url
  const newKey = update.apiKey?.trim() ? checkApiKey(update.apiKey) : undefined
  if (newBase !== row.base_url && !newKey) {
    throw new UserError('invalid_input', 'Nhập API key cho Base URL mới để tránh gửi key cũ đến địa chỉ khác.')
  }
  let models: string[] | undefined
  if (newKey) {
    models = await listModels({ baseUrl: newBase, apiKey: newKey }, ctx)
    values.base_url = newBase
    values.api_key_encrypted = seal(newKey, ctx.encryptionKey)
    values.last_error_code = null
    values.last_checked_at = new Date()
  }
  if (!Object.keys(values).length) return
  try {
    await withTransaction(ctx.db, async tx => {
      await tx.updateTable('ai_providers').set(values).where('code', '=', code).execute()
      if (models) await markSeen(tx, code, models)
    })
  } catch (error) {
    if (mysqlErrno(error) === ER_DUP_ENTRY) throw new UserError('conflict', `Đã có nhà cung cấp tên "${String(values.display_name)}".`)
    throw error
  }
}

/** Cập nhật dấu "Không còn trong danh sách". Không tự tắt hay xóa model. */
async function markSeen(db: Database | Tx, code: string, listed: string[]) {
  const now = new Date()
  const seen = new Set(listed)
  const saved = await db.selectFrom('ai_models').select(['code', 'upstream_model', 'missing_since']).where('provider_code', '=', code).execute()
  const present = saved.filter(model => seen.has(model.upstream_model)).map(model => model.code)
  const gone = saved.filter(model => !seen.has(model.upstream_model) && !model.missing_since).map(model => model.code)
  if (present.length) await db.updateTable('ai_models').set({ last_seen_at: now, missing_since: null }).where('code', 'in', present).execute()
  if (gone.length) await db.updateTable('ai_models').set({ missing_since: now }).where('code', 'in', gone).execute()
}

/** "Kiểm tra kết nối" và "Chọn model" lấy lại /models, trả về danh sách kèm model đã chọn. */
export async function refreshModels(ctx: AiContext, code: string): Promise<ListedModel[]> {
  const row = await providerRow(ctx.db, code)
  const listed = await recordCheck(ctx, code, () => listModels(connectionOf(row, ctx.encryptionKey), ctx))
  await markSeen(ctx.db, code, listed)
  const saved = await ctx.db.selectFrom('ai_models').select(['code', 'purpose', 'upstream_model']).where('provider_code', '=', code).execute()
  return listed.map(id => ({
    id, saved: Object.fromEntries(saved.filter(model => model.upstream_model === id).map(model => [model.purpose, model.code])),
  }))
}

/** Mã model dùng trong CRM, widget và API: dễ đọc, không trùng giữa các nhà cung cấp. */
function slug(upstream: string): string {
  return upstream.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 120) || 'model'
}

/** Model mặc định mới cho một nhóm, khi model mặc định cũ bị tắt hoặc xóa. */
async function promoteDefault(tx: Tx, purpose: Purpose) {
  if (await tx.selectFrom('ai_models').select('code').where('purpose', '=', purpose).where('is_default', '=', 1).executeTakeFirst()) return
  const next = await tx.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
    .select('m.code').where('m.purpose', '=', purpose).where('m.enabled', '=', 1).where('p.enabled', '=', 1)
    .orderBy('m.created_at').orderBy('m.code').limit(1).executeTakeFirst()
  if (next) await tx.updateTable('ai_models').set({ is_default: 1 }).where('code', '=', next.code).execute()
}

export interface AddModelsOptions {
  /** Kích thước yêu cầu từ API. Bỏ trống để dùng khung ảnh mặc định của CRM. */
  imageSize?: string | null
}

/**
 * Lưu các model người dùng tích chọn. Chỉ nhận mã có trong /models lúc lưu:
 * người dùng không gõ tay mã model.
 */
export async function addModels(ctx: AiContext, providerCode: string, purpose: Purpose, upstreamIds: string[], options: AddModelsOptions = {}): Promise<string[]> {
  const wanted = [...new Set(upstreamIds.map(id => id.trim()).filter(Boolean))]
  if (!wanted.length) throw new UserError('invalid_input', 'Chọn ít nhất một model.')
  if (wanted.length > 200) throw new UserError('invalid_input', 'Mỗi lần chọn tối đa 200 model.')
  const imageSize = purpose === 'image' ? checkImageSize(options.imageSize) : null

  const row = await providerRow(ctx.db, providerCode)
  if (row.purpose !== purpose) throw new UserError('invalid_input', 'Loại model không khớp với loại API đã kết nối.')
  const listed = new Set(await recordCheck(ctx, providerCode, () => listModels(connectionOf(row, ctx.encryptionKey), ctx)))
  const unknown = wanted.filter(id => !listed.has(id))
  if (unknown.length) throw new UserError('invalid_input', `Nhà cung cấp không còn liệt kê ${unknown.slice(0, 5).join(', ')}. Bấm "Chọn model" để tải lại danh sách.`)

  return withTransaction(ctx.db, async tx => {
    // Khóa dòng nhà cung cấp để hai lần lưu cùng lúc không sinh trùng mã.
    await tx.selectFrom('ai_providers').select('code').where('code', '=', providerCode).forUpdate().executeTakeFirstOrThrow()
    const existing = new Set((await tx.selectFrom('ai_models').select('upstream_model')
      .where('provider_code', '=', providerCode).where('purpose', '=', purpose).execute()).map(model => model.upstream_model))
    const fresh = wanted.filter(id => !existing.has(id))
    if (!fresh.length) return []

    const bases = fresh.map(slug)
    const patterns = bases.map(base => `${base.replace(/[\\%_]/g, '\\$&')}%`)
    const taken = new Set((await tx.selectFrom('ai_models').select('code')
      .where(eb => eb.or(patterns.map(pattern => eb('code', 'like', pattern))))
      .union(tx.selectFrom('model_prices').select('model_code as code')
        .where(eb => eb.or(patterns.map(pattern => eb('model_code', 'like', pattern)))))
      .execute()).map(model => model.code))
    const now = new Date()
    const created: string[] = []
    for (const [index, upstream] of fresh.entries()) {
      const base = bases[index]!
      let code = base
      for (let n = 2; taken.has(code); n++) code = `${base}-${n}`
      taken.add(code)
      created.push(code)
      await tx.insertInto('ai_models').values({
        code, provider_code: providerCode, purpose, upstream_model: upstream, display_name: upstream,
        enabled: 1, image_size: imageSize, is_default: 0, last_seen_at: now, missing_since: null,
      }).execute()
    }
    await promoteDefault(tx, purpose)
    return created
  })
}

function checkImageSize(value: string | null | undefined): string | null {
  const size = value?.trim().toLowerCase() || null
  if (size && !imageSizePattern.test(size)) throw new UserError('invalid_input', `Kích thước ảnh có dạng rộng x cao, ví dụ ${defaultImageSize}.`)
  return size
}

export interface ModelUpdate {
  name?: string
  enabled?: boolean
  imageSize?: string | null
  /** null hoặc bằng mặc định: bỏ giá trị riêng, dùng mặc định của hệ thống. */
  outlineTokens?: number | null
}

export async function updateModel(db: Database, code: string, update: ModelUpdate): Promise<void> {
  await withTransaction(db, async tx => {
    const model = await tx.selectFrom('ai_models').select(['purpose', 'is_default']).where('code', '=', code).forUpdate().executeTakeFirst()
    if (!model) throw notFound('model')
    const values: Record<string, unknown> = {}
    if (update.name !== undefined) {
      const name = update.name.trim().replace(/\s+/g, ' ')
      if (!name || name.length > 160) throw new UserError('invalid_input', 'Tên model dài 1–160 ký tự.')
      values.display_name = name
    }
    if (update.imageSize !== undefined) {
      if (model.purpose !== 'image') throw new UserError('invalid_input', 'Chỉ model tạo ảnh mới có kích thước ảnh.')
      values.image_size = checkImageSize(update.imageSize)
    }
    if (update.outlineTokens !== undefined) {
      if (model.purpose !== 'text') throw new UserError('invalid_input', 'Chỉ model viết bài mới có giới hạn token dàn ý.')
      const tokens = update.outlineTokens
      const { min, max } = outlineTokenRange
      if (tokens !== null && !(Number.isInteger(tokens) && tokens >= min && tokens <= max)) {
        throw new UserError('invalid_input', `Giới hạn token dàn ý là số nguyên từ ${min} đến ${max}. Để trống để dùng mặc định ${outlineTokenLimit}.`)
      }
      values.outline_tokens = tokens === outlineTokenLimit ? null : tokens
    }
    if (update.enabled !== undefined) {
      values.enabled = update.enabled ? 1 : 0
      if (!update.enabled) values.is_default = 0
    }
    if (Object.keys(values).length) await tx.updateTable('ai_models').set(values).where('code', '=', code).execute()
    if (update.enabled === false && model.is_default) await promoteDefault(tx, model.purpose)
    if (update.enabled === true) await promoteDefault(tx, model.purpose)
  })
}

/** Mỗi nhóm (viết bài, tạo ảnh) có một model mặc định cho toàn hệ thống. */
export async function setDefaultModel(db: Database, code: string): Promise<void> {
  await withTransaction(db, async tx => {
    const model = await tx.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
      .select(['m.purpose', 'm.enabled', 'p.enabled as provider_enabled']).where('m.code', '=', code).forUpdate().executeTakeFirst()
    if (!model) throw notFound('model')
    if (!model.enabled || !model.provider_enabled) throw new UserError('not_available', 'Bật model và nhà cung cấp trước khi đặt làm mặc định.')
    await tx.updateTable('ai_models').set({ is_default: 0 }).where('purpose', '=', model.purpose).where('is_default', '=', 1).execute()
    await tx.updateTable('ai_models').set({ is_default: 1 }).where('code', '=', code).execute()
  })
}

async function assertNotInUse(tx: Tx, column: 'model' | 'provider', code: string) {
  const job = await tx.selectFrom('jobs').select('id').where('status', 'in', activeJobStatuses)
    .where(eb => column === 'model'
      ? eb.or([eb('model_code', '=', code), eb('image_model_code', '=', code)])
      : eb.or([eb('provider_code', '=', code), eb('image_provider_code', '=', code)]))
    .limit(1).executeTakeFirst()
  if (job) {
    throw new UserError('in_use', column === 'model'
      ? 'Model đang được dùng cho bài đang chờ hoặc đang viết. Tắt model để không nhận bài mới, rồi xóa khi các bài đó xong.'
      : 'Nhà cung cấp đang được dùng cho bài đang chờ hoặc đang viết. Tắt nhà cung cấp để không nhận bài mới, rồi xóa khi các bài đó xong.')
  }
}

/** Xóa model. Giá đã nhập vẫn giữ làm lịch sử. Gói dịch vụ đã chọn model này không dùng được model đó nữa. */
export async function deleteModel(db: Database, code: string): Promise<void> {
  await withTransaction(db, async tx => {
    const model = await tx.selectFrom('ai_models').select(['purpose', 'is_default']).where('code', '=', code).forUpdate().executeTakeFirst()
    if (!model) throw notFound('model')
    await assertNotInUse(tx, 'model', code)
    // Bảng của bản trước khi có gói dịch vụ, còn khóa ngoại tới model.
    await tx.deleteFrom('customer_models').where('model_code', '=', code).execute()
    await tx.deleteFrom('ai_models').where('code', '=', code).execute()
    if (model.is_default) await promoteDefault(tx, model.purpose)
  })
}

export async function deleteProvider(db: Database, code: string): Promise<void> {
  await withTransaction(db, async tx => {
    await tx.selectFrom('ai_providers').select('code').where('code', '=', code).forUpdate().executeTakeFirst()
      .then(row => { if (!row) throw notFound('nhà cung cấp') })
    await assertNotInUse(tx, 'provider', code)
    const models = await tx.selectFrom('ai_models').select(['code', 'purpose', 'is_default']).where('provider_code', '=', code).execute()
    if (models.length) {
      await tx.deleteFrom('customer_models').where('model_code', 'in', models.map(model => model.code)).execute()
      await tx.deleteFrom('ai_models').where('provider_code', '=', code).execute()
    }
    await tx.deleteFrom('ai_providers').where('code', '=', code).execute()
    for (const purpose of new Set(models.filter(model => model.is_default).map(model => model.purpose))) await promoteDefault(tx, purpose)
  })
}

export interface ModelTestResult {
  latencyMs: number
  /** Text: câu trả lời thử. Image: ảnh base64 hoặc URL. */
  reply?: string
  image?: { kind: 'base64', data: string } | { kind: 'url', url: string }
  /** Nhà cung cấp có trả số token không; không trả thì chưa tính được chi phí (chế độ company). */
  usageReported: boolean
}

/** "Kiểm tra model". Model ảnh tạo một ảnh thật, có tính phí, nên cần confirmCharge. */
export async function testModel(ctx: AiContext, code: string, options: { confirmCharge?: boolean } = {}): Promise<ModelTestResult> {
  const model = await ctx.db.selectFrom('ai_models').select(['provider_code', 'purpose', 'upstream_model', 'image_size']).where('code', '=', code).executeTakeFirst()
  if (!model) throw notFound('model')
  const row = await providerRow(ctx.db, model.provider_code)
  const connection = connectionOf(row, ctx.encryptionKey)
  if (model.purpose === 'text') {
    const result = await recordCheck(ctx, model.provider_code, () => testChatModel(connection, model.upstream_model, ctx))
    return { latencyMs: result.latencyMs, reply: result.reply, usageReported: result.usage !== null }
  }
  if (!options.confirmCharge) throw new UserError('confirm_required', 'Kiểm tra model ảnh sẽ tạo một ảnh thật và nhà cung cấp tính phí. Xác nhận để tiếp tục.')
  const result = await recordCheck(ctx, model.provider_code, () => generateImage(connection, model.upstream_model,
    'A ceramic coffee cup on a wooden table by a window, soft morning light, photorealistic', model.image_size, ctx))
  return { latencyMs: result.latencyMs, image: result.image, usageReported: result.usage !== null }
}

/** Model đang dùng được: model bật, nhà cung cấp bật. */
export async function availableModels(db: Database, purpose: Purpose): Promise<ModelInfo[]> {
  const rows = await db.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
    .select(modelColumns.map(column => `m.${column}` as const))
    .where('m.purpose', '=', purpose).where('m.enabled', '=', 1).where('p.enabled', '=', 1)
    .orderBy('m.is_default', 'desc').orderBy('m.display_name').execute()
  return rows.map(toModel)
}
