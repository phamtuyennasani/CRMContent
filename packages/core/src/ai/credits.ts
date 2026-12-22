import type { Database, Tx } from '@crm/db'
import { notFound, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { divRound, formatDecimal, parseDecimal } from './decimal.ts'
import { assertCompany } from './pricing.ts'

/**
 * Giá Credit của model, chỉ dùng ở chế độ company: số Credit khách bị trừ cho 1 triệu token (vào + ra) hoặc cho 1 ảnh.
 * Khác với bảng giá model_prices, là tiền công ty trả nhà cung cấp.
 */

const priceScale = 4
const maxPrice = 1_000_000_000n * 10n ** BigInt(priceScale)
/** 1 Credit ở thang tính: giá có 4 chữ số lẻ, chia cho 1 triệu token. */
const oneCredit = 10n ** BigInt(priceScale) * 1_000_000n

/** Giá chốt cho một khoản giữ. null: bài không dùng loại đó bằng API của công ty. */
export interface CreditPrices {
  /** Credit cho 1 triệu token của model viết bài. */
  token: string | null
  /** Credit cho 1 ảnh của model tạo ảnh. */
  image: string | null
}

export interface CreditUsage { tokens: number, images: number }

/** "20.0000" → "20". MySQL trả DECIMAL kèm số 0 thừa. */
export const creditPriceText = (value: string | null) =>
  value === null ? null : formatDecimal(parseDecimal(value, priceScale) ?? 0n, priceScale)

function exactCredits(prices: CreditPrices, usage: CreditUsage): bigint {
  const scaled = (value: string | null) => parseDecimal(value ?? '0', priceScale) ?? 0n
  const count = (value: number) => {
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Usage must be a non-negative integer')
    return BigInt(value)
  }
  return count(usage.tokens) * scaled(prices.token) + count(usage.images) * scaled(prices.image) * 1_000_000n
}

/** Số Credit bị trừ, tính bằng phần trăm Credit. Có dùng thì trừ tối thiểu 0,01 Credit. */
export function creditCents(prices: CreditPrices, usage: CreditUsage): number {
  const exact = exactCredits(prices, usage)
  return exact === 0n ? 0 : Math.max(1, Number(divRound(exact * 100n, oneCredit)))
}

/** Số Credit nguyên giữ trước, làm tròn lên, tối thiểu 1. */
export function creditsToHold(prices: CreditPrices, usage: CreditUsage): number {
  const credits = (exactCredits(prices, usage) + oneCredit - 1n) / oneCredit
  return Number(credits > 0n ? credits : 1n)
}

/** Đặt giá Credit của model. null: bỏ giá, model không còn dùng được với gói Credit. Bài đã nhận giữ giá cũ. */
export async function setCreditPrice(db: Database, mode: CrmMode, modelCode: string, value: string | number | null): Promise<void> {
  assertCompany(mode)
  const parsed = value === null ? null : parseDecimal(value, priceScale)
  if (value !== null && (parsed === null || parsed <= 0n || parsed > maxPrice)) {
    throw new UserError('invalid_input', 'Giá Credit phải là số lớn hơn 0, tối đa 1.000.000.000 và 4 chữ số sau dấu phẩy.')
  }
  const model = await db.selectFrom('ai_models').select('code').where('code', '=', modelCode).executeTakeFirst()
  if (!model) throw notFound('model')
  await db.updateTable('ai_models').set({ credit_price: parsed === null ? null : formatDecimal(parsed, priceScale) })
    .where('code', '=', modelCode).execute()
}

/** Giá Credit đang áp dụng cho model viết bài và model ảnh của một yêu cầu. Model chưa có giá thì báo lỗi. */
export async function creditPrices(db: Database | Tx, models: { text?: string | null, image?: string | null }): Promise<CreditPrices> {
  const wanted = [models.text, models.image].filter(code => code != null)
  const rows = wanted.length ? await db.selectFrom('ai_models').select(['code', 'purpose', 'credit_price']).where('code', 'in', wanted).execute() : []
  const priceOf = (code: string | null | undefined, purpose: 'text' | 'image') => {
    if (code == null) return null
    const price = creditPriceText(rows.find(row => row.code === code && row.purpose === purpose)?.credit_price ?? null)
    if (price === null) {
      throw new UserError('not_allowed', purpose === 'text'
        ? `Model "${code}" chưa có giá Credit nên không dùng được với gói Credit. Chọn model khác hoặc dùng key riêng.`
        : `Model ảnh "${code}" chưa có giá Credit nên không tạo ảnh được với gói Credit.`, 'credit_price_unavailable')
    }
    return price
  }
  return { token: priceOf(models.text, 'text'), image: priceOf(models.image, 'image') }
}
