import { randomUUID } from 'node:crypto'
import { withTransaction, type Database, type Tx } from '@crm/db'
import { seal, unseal } from '../crypto.ts'
import { notFound, UserError } from '../errors.ts'
import { defaultImageSize } from '../media/image-size.ts'
import type { CrmMode } from '../mode.ts'
import { consume } from '../rate-limit.ts'
import { checkApiKey, generateImage, imageSizePattern, listModels, normalizeBaseUrl, testChatModel, type Connection } from './openai.ts'
import type { AiContext, ModelTestResult, Purpose } from './providers.ts'
import type { FetchPolicy } from './public-fetch.ts'

/**
 * API key riêng của khách hàng (chế độ company). Bài viết bằng key riêng không trừ hạn mức và không tính giá.
 * Mọi hàm đều lọc theo customerId: khách chỉ thấy và sửa key của mình.
 */

export interface CustomerConnection {
  id: string
  name: string
  baseUrl: string
  purpose: Purpose
  model: string
  imageSize: string | null
  isDefault: boolean
  createdAt: Date
}

/** Toàn bộ thông tin để gọi AI, đã giải mã. Chỉ dùng khi tạo bài. */
export interface OpenedConnection extends Connection {
  model: string
  imageSize: string | null
}

const maxConnectionsPerCustomer = 20
const strictPolicy: FetchPolicy = { allowPrivate: false }
const policyOf = (ctx: AiContext) => ({ ...ctx, policy: ctx.customerPolicy ?? strictPolicy })

function assertCompanyMode(mode: CrmMode) {
  if (mode !== 'company') throw new UserError('not_available', 'API key riêng của khách hàng chỉ có ở chế độ công ty.')
}

/** Mỗi người chỉ được thử kết nối 20 lần mỗi 15 phút: mỗi lần là một yêu cầu ra ngoài theo địa chỉ họ nhập. */
async function throttle(db: Database, subject: string) {
  const wait = await consume(db, { action: 'ai-connect', subject, max: 20, windowSeconds: 15 * 60 })
  if (wait) throw new UserError('too_many_attempts', `Bạn đã thử kết nối quá nhiều lần. Thử lại sau ${Math.ceil(wait / 60)} phút.`)
}

/** Bước 1 của form: kiểm tra Base URL và key, trả danh sách model để chọn. Chưa lưu gì. */
export async function previewConnection(ctx: AiContext, mode: CrmMode, actorId: string, input: { baseUrl: string, apiKey: string }): Promise<string[]> {
  assertCompanyMode(mode)
  const options = policyOf(ctx)
  const connection = { baseUrl: normalizeBaseUrl(input.baseUrl, options.policy), apiKey: checkApiKey(input.apiKey) }
  await throttle(ctx.db, actorId)
  return listModels(connection, options)
}

export interface ConnectionInput {
  name: string
  baseUrl: string
  apiKey: string
  purpose: Purpose
  /** Mã model chọn từ danh sách /models. */
  model: string
  imageSize?: string | null
}

async function verified(ctx: AiContext, actorId: string, input: ConnectionInput) {
  const options = policyOf(ctx)
  const name = input.name.trim().replace(/\s+/g, ' ')
  if (!name || name.length > 160) throw new UserError('invalid_input', 'Tên nhà cung cấp dài 1–160 ký tự.')
  if (input.purpose !== 'text' && input.purpose !== 'image') throw new UserError('invalid_input', 'Chọn loại model: viết bài hoặc tạo ảnh.')
  const imageSize = input.purpose === 'image' ? input.imageSize?.trim().toLowerCase() || null : null
  if (imageSize && !imageSizePattern.test(imageSize)) throw new UserError('invalid_input', `Kích thước ảnh có dạng rộng x cao, ví dụ ${defaultImageSize}.`)
  const connection = { baseUrl: normalizeBaseUrl(input.baseUrl, options.policy), apiKey: checkApiKey(input.apiKey) }
  const model = input.model.trim()
  if (!model) throw new UserError('invalid_input', 'Chọn một model.')
  await throttle(ctx.db, actorId)
  const listed = await listModels(connection, options)
  if (!listed.includes(model)) throw new UserError('invalid_input', `Nhà cung cấp không liệt kê model "${model}". Kết nối lại rồi chọn trong danh sách.`)
  return { name, imageSize, model, connection }
}

function sealConnection(ctx: AiContext, value: OpenedConnection) {
  return seal(JSON.stringify({ v: 1, baseUrl: value.baseUrl, apiKey: value.apiKey, model: value.model, imageSize: value.imageSize }), ctx.encryptionKey)
}

async function lockCustomer(tx: Tx, customerId: string) {
  const customer = await tx.selectFrom('customers').select('id').where('id', '=', customerId).forUpdate().executeTakeFirst()
  if (!customer) throw notFound('khách hàng')
}

async function promoteDefault(tx: Tx, customerId: string, purpose: Purpose) {
  if (await tx.selectFrom('customer_ai_connections').select('id').where('customer_id', '=', customerId)
    .where('purpose', '=', purpose).where('is_default', '=', 1).executeTakeFirst()) return
  const next = await tx.selectFrom('customer_ai_connections').select('id').where('customer_id', '=', customerId)
    .where('purpose', '=', purpose).orderBy('created_at').orderBy('id').limit(1).executeTakeFirst()
  if (next) await tx.updateTable('customer_ai_connections').set({ is_default: 1 }).where('id', '=', next.id).execute()
}

/** Bước 2: lưu key và model đã chọn. Key đầu tiên của mỗi loại tự thành mặc định. */
export async function saveConnection(ctx: AiContext, mode: CrmMode, customerId: string, actorId: string, input: ConnectionInput): Promise<string> {
  assertCompanyMode(mode)
  const { name, imageSize, model, connection } = await verified(ctx, actorId, input)
  return withTransaction(ctx.db, async tx => {
    await lockCustomer(tx, customerId)
    const count = await tx.selectFrom('customer_ai_connections').select(eb => eb.fn.countAll<number>().as('n'))
      .where('customer_id', '=', customerId).executeTakeFirstOrThrow()
    if (Number(count.n) >= maxConnectionsPerCustomer) throw new UserError('conflict', `Mỗi khách hàng lưu tối đa ${maxConnectionsPerCustomer} key.`)
    const id = randomUUID()
    await tx.insertInto('customer_ai_connections').values({
      id, customer_id: customerId, purpose: input.purpose, name, base_url: connection.baseUrl, model, image_size: imageSize,
      connection_encrypted: sealConnection(ctx, { ...connection, model, imageSize }), is_default: 0,
    }).execute()
    await promoteDefault(tx, customerId, input.purpose)
    return id
  })
}

/**
 * Thay key: tạo dòng mới với id mới rồi xóa dòng cũ. Quyền của widget gắn với id cũ mất theo,
 * nên khách phải cấp quyền lại cho widget.
 */
export async function replaceConnection(ctx: AiContext, mode: CrmMode, customerId: string, actorId: string, id: string, input: ConnectionInput): Promise<string> {
  assertCompanyMode(mode)
  const current = await ctx.db.selectFrom('customer_ai_connections').select(['purpose']).where('id', '=', id).where('customer_id', '=', customerId).executeTakeFirst()
  if (!current) throw notFound('API key')
  if (input.purpose !== current.purpose) throw new UserError('invalid_input', 'Không đổi được loại model của key đã lưu. Thêm key mới thay vì sửa.')
  const { name, imageSize, model, connection } = await verified(ctx, actorId, input)
  return withTransaction(ctx.db, async tx => {
    await lockCustomer(tx, customerId)
    const old = await tx.selectFrom('customer_ai_connections').select(['is_default', 'created_at'])
      .where('id', '=', id).where('customer_id', '=', customerId).forUpdate().executeTakeFirst()
    if (!old) throw notFound('API key')
    await tx.deleteFrom('customer_ai_connections').where('id', '=', id).execute()
    const next = randomUUID()
    await tx.insertInto('customer_ai_connections').values({
      id: next, customer_id: customerId, purpose: current.purpose, name, base_url: connection.baseUrl, model, image_size: imageSize,
      connection_encrypted: sealConnection(ctx, { ...connection, model, imageSize }), is_default: old.is_default, created_at: old.created_at,
    }).execute()
    return next
  })
}

export async function listConnections(db: Database, customerId: string): Promise<CustomerConnection[]> {
  const rows = await db.selectFrom('customer_ai_connections')
    .select(['id', 'name', 'base_url', 'purpose', 'model', 'image_size', 'is_default', 'created_at'])
    .where('customer_id', '=', customerId).orderBy('purpose').orderBy('created_at').execute()
  return rows.map(row => ({
    id: row.id, name: row.name, baseUrl: row.base_url, purpose: row.purpose, model: row.model, imageSize: row.image_size,
    isDefault: row.is_default === 1, createdAt: row.created_at,
  }))
}

export async function setDefaultConnection(db: Database, customerId: string, id: string): Promise<void> {
  await withTransaction(db, async tx => {
    await lockCustomer(tx, customerId)
    const row = await tx.selectFrom('customer_ai_connections').select('purpose').where('id', '=', id).where('customer_id', '=', customerId).executeTakeFirst()
    if (!row) throw notFound('API key')
    await tx.updateTable('customer_ai_connections').set({ is_default: 0 })
      .where('customer_id', '=', customerId).where('purpose', '=', row.purpose).where('is_default', '=', 1).execute()
    await tx.updateTable('customer_ai_connections').set({ is_default: 1 }).where('id', '=', id).execute()
  })
}

export async function deleteConnection(db: Database, customerId: string, id: string): Promise<void> {
  await withTransaction(db, async tx => {
    await lockCustomer(tx, customerId)
    const row = await tx.selectFrom('customer_ai_connections').select('purpose').where('id', '=', id).where('customer_id', '=', customerId).executeTakeFirst()
    if (!row) throw notFound('API key')
    await tx.deleteFrom('customer_ai_connections').where('id', '=', id).execute()
    await promoteDefault(tx, customerId, row.purpose)
  })
}

/** Giải mã để tạo bài. id bỏ trống thì lấy key mặc định của loại đó. */
export async function openConnection(db: Database, encryptionKey: Buffer, customerId: string, purpose: Purpose, id?: string): Promise<OpenedConnection & { id: string } | null> {
  let query = db.selectFrom('customer_ai_connections').select(['id', 'connection_encrypted'])
    .where('customer_id', '=', customerId).where('purpose', '=', purpose)
  query = id ? query.where('id', '=', id) : query.where('is_default', '=', 1)
  const row = await query.executeTakeFirst()
  if (!row) return null
  const value = JSON.parse(unseal(row.connection_encrypted, encryptionKey)) as OpenedConnection
  return { id: row.id, baseUrl: value.baseUrl, apiKey: value.apiKey, model: value.model, imageSize: value.imageSize ?? null }
}

/** Khách có key tạo ảnh riêng thì bài viết bằng key riêng mới hiện ô "Tạo ảnh". */
export async function customerHasImageConnection(db: Database, customerId: string): Promise<boolean> {
  return Boolean(await db.selectFrom('customer_ai_connections').select('id')
    .where('customer_id', '=', customerId).where('purpose', '=', 'image').executeTakeFirst())
}

export async function testConnection(ctx: AiContext, mode: CrmMode, customerId: string, actorId: string, id: string,
  options: { confirmCharge?: boolean } = {}): Promise<ModelTestResult> {
  assertCompanyMode(mode)
  const row = await ctx.db.selectFrom('customer_ai_connections').select('purpose').where('id', '=', id).where('customer_id', '=', customerId).executeTakeFirst()
  if (!row) throw notFound('API key')
  if (row.purpose === 'image' && !options.confirmCharge) {
    throw new UserError('confirm_required', 'Kiểm tra model ảnh sẽ tạo một ảnh thật và nhà cung cấp tính phí vào key của bạn. Xác nhận để tiếp tục.')
  }
  const opened = (await openConnection(ctx.db, ctx.encryptionKey, customerId, row.purpose, id))!
  await throttle(ctx.db, actorId)
  const client = policyOf(ctx)
  if (row.purpose === 'text') {
    const result = await testChatModel(opened, opened.model, client)
    return { latencyMs: result.latencyMs, reply: result.reply, usageReported: result.usage !== null }
  }
  const result = await generateImage(opened, opened.model, 'A ceramic coffee cup on a wooden table by a window, soft morning light, photorealistic', opened.imageSize, client)
  return { latencyMs: result.latencyMs, image: result.image, usageReported: result.usage !== null }
}
