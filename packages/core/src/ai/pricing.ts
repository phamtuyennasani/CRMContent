import { randomUUID } from 'node:crypto'
import { withTransaction, type Database } from '@crm/db'
import { notFound, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { divRound, formatDecimal, parseDecimal } from './decimal.ts'

/**
 * Bảng giá model, chỉ có ở chế độ company (dùng để tính Credit và chi phí AI).
 * Giá theo phiên bản: không sửa, chỉ thêm phiên bản mới có ngày hiệu lực.
 */

export type PricingMode = 'split' | 'total' | 'image'
export type Currency = 'VND' | 'USD'

export interface PriceVersion {
  id: string
  providerCode: string
  modelCode: string
  effectiveAt: Date
  mode: PricingMode
  currency: Currency
  /** Trên 1 triệu token, theo currency. */
  inputPrice: string | null
  outputPrice: string | null
  totalPrice: string | null
  /** Mỗi ảnh, theo currency. */
  imagePrice: string | null
  usdToVnd: string
  sourceUrl: string | null
}

export interface PriceInput {
  modelCode: string
  effectiveAt: Date
  mode: PricingMode
  currency: Currency
  inputPrice?: string | number
  outputPrice?: string | number
  totalPrice?: string | number
  imagePrice?: string | number
  /** Bỏ trống để lấy tỷ giá trong Cài đặt → Vận hành. */
  usdToVnd?: string | number
  sourceUrl?: string
}

const priceScale = 8
const rateScale = 6
const costScale = 12

export function assertCompany(mode: CrmMode) {
  if (mode !== 'company') throw new UserError('not_available', 'Bảng giá chỉ có ở chế độ công ty.')
}

function price(value: string | number | undefined, label: string): string {
  if (value === undefined || String(value).trim() === '') throw new UserError('invalid_input', `Nhập ${label}.`)
  const parsed = parseDecimal(value, priceScale)
  if (parsed === null) throw new UserError('invalid_input', `${label} phải là số không âm, tối đa 8 chữ số sau dấu phẩy.`)
  return formatDecimal(parsed, priceScale)
}

/** Tỷ giá USD → VND trong Cài đặt → Vận hành. */
export async function exchangeRate(db: Database): Promise<string | null> {
  const row = await db.selectFrom('settings').select('settings').where('section', '=', 'runtime').executeTakeFirst()
  const value = (row?.settings as Record<string, unknown> | undefined)?.usdToVnd
  const parsed = typeof value === 'string' || typeof value === 'number' ? parseDecimal(value, rateScale) : null
  return parsed && parsed > 0n ? formatDecimal(parsed, rateScale) : null
}

export async function addPrice(db: Database, mode: CrmMode, input: PriceInput): Promise<string> {
  assertCompany(mode)
  if (input.currency !== 'VND' && input.currency !== 'USD') throw new UserError('invalid_input', 'Đơn vị tiền là VND hoặc USD.')
  if (!(input.effectiveAt instanceof Date) || Number.isNaN(input.effectiveAt.getTime())) throw new UserError('invalid_input', 'Chọn ngày hiệu lực.')

  let sourceUrl: string | null = null
  if (input.sourceUrl?.trim()) {
    try {
      const url = new URL(input.sourceUrl.trim())
      if (!['http:', 'https:'].includes(url.protocol) || url.href.length > 2048) throw new Error()
      sourceUrl = url.href
    } catch { throw new UserError('invalid_input', 'URL nguồn công bố không hợp lệ.') }
  }

  let rate: string | null
  if (input.usdToVnd !== undefined && String(input.usdToVnd).trim() !== '') {
    const parsed = parseDecimal(input.usdToVnd, rateScale)
    if (!parsed) throw new UserError('invalid_input', 'Tỷ giá USD sang VND phải là số lớn hơn 0.')
    rate = formatDecimal(parsed, rateScale)
  } else {
    rate = await exchangeRate(db)
    if (!rate) throw new UserError('invalid_input', 'Chưa có tỷ giá USD sang VND. Nhập tỷ giá trong Cài đặt → Vận hành hoặc ngay trong form này.')
  }

  return withTransaction(db, async tx => {
    const model = await tx.selectFrom('ai_models').select(['provider_code', 'purpose']).where('code', '=', input.modelCode).forUpdate().executeTakeFirst()
    if (!model) throw notFound('model')
    if (model.purpose === 'image' && input.mode !== 'image') throw new UserError('invalid_input', 'Model tạo ảnh chỉ nhập giá mỗi ảnh.')
    if (model.purpose === 'text' && input.mode === 'image') throw new UserError('invalid_input', 'Model viết bài nhập giá theo token: In/Out riêng hoặc một giá chung.')

    const values = {
      input_price: input.mode === 'split' ? price(input.inputPrice, 'giá In') : null,
      output_price: input.mode === 'split' ? price(input.outputPrice, 'giá Out') : null,
      total_price: input.mode === 'total' ? price(input.totalPrice, 'giá chung') : null,
      image_price: input.mode === 'image' ? price(input.imagePrice, 'giá mỗi ảnh') : null,
    }
    if (input.mode !== 'split' && input.mode !== 'total' && input.mode !== 'image') throw new UserError('invalid_input', 'Chọn cách tính giá.')

    const duplicate = await tx.selectFrom('model_prices').select('id')
      .where('provider_code', '=', model.provider_code)
      .where('model_code', '=', input.modelCode).where('effective_at', '=', input.effectiveAt).executeTakeFirst()
    if (duplicate) throw new UserError('conflict', 'Model này đã có phiên bản giá cùng thời điểm hiệu lực. Chọn thời điểm khác.')

    const id = randomUUID()
    await tx.insertInto('model_prices').values({
      id, provider_code: model.provider_code, model_code: input.modelCode, effective_at: input.effectiveAt,
      pricing_mode: input.mode, currency: input.currency, ...values, usd_to_vnd: rate, source_url: sourceUrl,
    }).execute()
    return id
  })
}

type PriceRow = {
  id: string, provider_code: string, model_code: string, effective_at: Date, pricing_mode: PricingMode, currency: Currency,
  input_price: string | null, output_price: string | null, total_price: string | null, image_price: string | null,
  usd_to_vnd: string, source_url: string | null,
}

/** MySQL trả DECIMAL kèm số 0 thừa ("12000.00000000"); bỏ đi để hiển thị và so sánh. */
const trim = (value: string | null, scale = priceScale) => value === null ? null : formatDecimal(parseDecimal(value, scale) ?? 0n, scale)

const toVersion = (row: PriceRow): PriceVersion => ({
  id: row.id, providerCode: row.provider_code, modelCode: row.model_code, effectiveAt: row.effective_at, mode: row.pricing_mode,
  currency: row.currency, inputPrice: trim(row.input_price), outputPrice: trim(row.output_price), totalPrice: trim(row.total_price),
  imagePrice: trim(row.image_price), usdToVnd: trim(row.usd_to_vnd, rateScale)!, sourceUrl: row.source_url,
})

const priceColumns = ['id', 'provider_code', 'model_code', 'effective_at', 'pricing_mode', 'currency', 'input_price', 'output_price',
  'total_price', 'image_price', 'usd_to_vnd', 'source_url'] as const

/** Giá đang áp dụng cho model tại thời điểm at, hoặc null ("Chưa có giá"). */
export async function currentPrice(db: Database, modelCode: string, at = new Date()): Promise<PriceVersion | null> {
  const row = await db.selectFrom('model_prices').select(priceColumns)
    .where('provider_code', '=', db.selectFrom('ai_models').select('provider_code').where('code', '=', modelCode))
    .where('model_code', '=', modelCode).where('effective_at', '<=', at)
    .orderBy('effective_at', 'desc').orderBy('created_at', 'desc').limit(1).executeTakeFirst()
  return row ? toVersion(row) : null
}

export type PriceState = 'current' | 'upcoming' | 'old'

export interface PriceListItem extends PriceVersion {
  state: PriceState
  modelName: string | null
  providerName: string | null
}

export async function listPrices(db: Database, mode: CrmMode, filter: { modelCode?: string, providerCode?: string } = {}, now = new Date()): Promise<PriceListItem[]> {
  assertCompany(mode)
  let query = db.selectFrom('model_prices as mp')
    .leftJoin('ai_models as m', join => join.onRef('m.code', '=', 'mp.model_code').onRef('m.provider_code', '=', 'mp.provider_code'))
    .leftJoin('ai_providers as p', 'p.code', 'mp.provider_code')
    .select(priceColumns.map(column => `mp.${column}` as const))
    .select(['m.display_name as model_name', 'p.display_name as provider_name'])
  if (filter.modelCode) query = query.where('mp.model_code', '=', filter.modelCode)
  if (filter.providerCode) query = query.where('mp.provider_code', '=', filter.providerCode)
  const rows = await query.orderBy('mp.model_code').orderBy('mp.effective_at', 'desc').orderBy('mp.created_at', 'desc').limit(2000).execute()

  const currentSeen = new Set<string>()
  return rows.map(row => {
    let state: PriceState = 'old'
    if (!row.model_name) state = 'old'
    else if (row.effective_at > now) state = 'upcoming'
    else if (!currentSeen.has(row.model_code)) { state = 'current'; currentSeen.add(row.model_code) }
    return { ...toVersion(row), state, modelName: row.model_name, providerName: row.provider_name }
  })
}

export async function deletePrices(db: Database, mode: CrmMode, ids: string[]): Promise<number> {
  assertCompany(mode)
  const list = [...new Set(ids)].slice(0, 500)
  if (!list.length) return 0
  const result = await db.deleteFrom('model_prices').where('id', 'in', list).executeTakeFirst()
  return Number(result.numDeletedRows)
}

export interface Cost {
  /** Theo đơn vị tiền của bảng giá. */
  amount: string
  currency: Currency
  usd: string
  /** Làm tròn tới đồng, để hiển thị. */
  vnd: string
  /** Chưa làm tròn (12 chữ số lẻ), để cộng dồn và quy đổi Credit. */
  vndExact: string
}

export type Usage = { input: number, output: number } | { images: number }

/** Ghi cùng một định dạng giá cho lượt viết bài và phân tích từ khóa. */
export function costColumns(price: PriceVersion | null, usage: Usage | null) {
  if (!price || !usage || (price.mode === 'image') !== ('images' in usage)) return { cost_source: 'pending' as const }
  const cost = priceCost(price, usage)
  return {
    price_id: price.id, cost_usd: cost.usd, cost_source: 'provider' as const,
    pricing_snapshot: JSON.stringify({
      mode: price.mode, currency: price.currency, inputPrice: price.inputPrice, outputPrice: price.outputPrice,
      totalPrice: price.totalPrice, imagePrice: price.imagePrice, usdToVnd: price.usdToVnd, amount: cost.amount, vndExact: cost.vndExact,
    }),
  }
}

/**
 * Chi phí theo một phiên bản giá.
 * In/Out riêng: (In × giá In + Out × giá Out) ÷ 1.000.000. Giá chung: (In + Out) × giá ÷ 1.000.000. Ảnh: số ảnh × giá.
 */
export function priceCost(version: Pick<PriceVersion, 'mode' | 'currency' | 'inputPrice' | 'outputPrice' | 'totalPrice' | 'imagePrice' | 'usdToVnd'>, usage: Usage): Cost {
  const scaled = (value: string | null) => parseDecimal(value ?? '0', priceScale) ?? 0n
  const count = (value: number) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Usage must be a non-negative integer')
    return BigInt(value)
  }
  // Giá đang ở thang 10^8; chi phí tính ở thang 10^12.
  let amount: bigint
  if (version.mode === 'image') {
    if (!('images' in usage)) throw new RangeError('Image price needs an image count')
    amount = count(usage.images) * scaled(version.imagePrice) * 10_000n
  } else {
    if (!('input' in usage)) throw new RangeError('Token price needs token usage')
    const raw = version.mode === 'split'
      ? count(usage.input) * scaled(version.inputPrice) + count(usage.output) * scaled(version.outputPrice)
      : (count(usage.input) + count(usage.output)) * scaled(version.totalPrice)
    amount = divRound(raw * 10_000n, 1_000_000n)
  }
  const rate = parseDecimal(version.usdToVnd, rateScale) ?? 0n
  if (rate <= 0n) throw new RangeError('Exchange rate must be positive')
  const usd = version.currency === 'USD' ? amount : divRound(amount * 1_000_000n, rate)
  const vnd = version.currency === 'VND' ? amount : divRound(amount * rate, 1_000_000n)
  return {
    amount: formatDecimal(amount, costScale), currency: version.currency,
    usd: formatDecimal(usd, costScale), vnd: formatDecimal(divRound(vnd, 10n ** BigInt(costScale)), 0), vndExact: formatDecimal(vnd, costScale),
  }
}
