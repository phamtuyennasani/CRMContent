import 'server-only'
import {
  AuthError, ProviderError, UserError, articleTokenCeiling, availableModels, canUse, creditPriceText, currentPrice, exchangeRate, getProvider, listPrices, listProviders, unseal,
  type ModelInfo,
} from '@crm/core'
import { runtime } from './runtime'
import { requirePage } from './session'

export async function providerData(code?: string) {
  const { env, session } = await requirePage('providers')
  const { db } = await runtime()
  const [providers, text, image, keys] = await Promise.all([
    listProviders(db), availableModels(db, 'text'), availableModels(db, 'image'),
    db.selectFrom('ai_providers').select(['code', 'api_key_encrypted']).execute(),
  ])
  const suffixes = new Map<string, string>()
  for (const row of keys) {
    try {
      const secret = unseal(row.api_key_encrypted, env.encryptionKey)
      if (secret.length > 4) suffixes.set(row.code, secret.slice(-4))
    } catch {
      // Vẫn cho phép thay key khi không đọc được dữ liệu cũ.
    }
  }
  const connections = providers.map(p => ({ ...p, suffix: suffixes.get(p.code) ?? '' }))
  const names = new Map(providers.map(p => [p.code, p.name]))
  const option = (m: ModelInfo) => ({
    code: m.code, label: m.name + ' · ' + names.get(m.providerCode), isDefault: m.isDefault, missing: m.missing,
  })
  const choices = { text: text.map(option), image: image.map(option) }
  const selected = providers.find(item => item.code === code)
    ?? providers.find(item => item.code === (text[0] ?? image[0])?.providerCode) ?? providers[0]
  const company = canUse(env.mode, session.role, 'pricing')
  if (!selected) return { connections, provider: null, company, choices }
  const detail = await getProvider(db, selected.code)
  const now = new Date()
  const prices = company ? await listPrices(db, env.mode, { providerCode: selected.code }, now) : []
  const current = new Map(prices.filter(item => item.state === 'current').map(item => [item.modelCode, item]))
  const models = await Promise.all(detail.models.map(async model => ({
    ...model,
    price: current.get(model.code) ?? (prices.length === 2000 ? await currentPrice(db, model.code, now) : null),
  })))
  return { connections, company, choices, provider: { ...detail, models } }
}

export type ProviderConnection = Awaited<ReturnType<typeof providerData>>['connections'][number]
export type ModelChoice = Awaited<ReturnType<typeof providerData>>['choices']['text'][number]
export type Provider = NonNullable<Awaited<ReturnType<typeof providerData>>['provider']>
export type Model = Provider['models'][number]

export async function pricingData() {
  const { env } = await requirePage('pricing')
  const { db } = await runtime()
  const [prices, rate, providers, models] = await Promise.all([
    listPrices(db, env.mode), exchangeRate(db),
    db.selectFrom('ai_providers').select(['code', 'display_name as name', 'purpose']).orderBy('display_name').execute(),
    db.selectFrom('ai_models').select(['code', 'provider_code as providerCode', 'purpose', 'upstream_model as upstreamModel'])
      .orderBy('upstream_model').execute(),
  ])
  return { prices, rate, providers: providers.map(p => ({
    code: p.code, name: p.name + (p.purpose === 'image' ? ' · Tạo ảnh' : ' · Viết bài'),
  })), models }
}

export type PricingData = Awaited<ReturnType<typeof pricingData>>

/** Mọi model đã chọn và giá Credit hiện tại, model viết bài trước. */
export async function creditPricingData() {
  await requirePage('pricing')
  const { db } = await runtime()
  const models = await db.selectFrom('ai_models as m').innerJoin('ai_providers as p', 'p.code', 'm.provider_code')
    .select(['m.code', 'm.purpose', 'm.display_name', 'm.upstream_model', 'm.credit_price', 'm.enabled', 'p.enabled as provider_enabled', 'p.display_name as provider'])
    .orderBy('m.purpose').orderBy('m.display_name').orderBy('m.code').execute()
  return {
    models: models.map(m => ({
      code: m.code, purpose: m.purpose, name: m.display_name, upstreamModel: m.upstream_model, provider: m.provider,
      creditPrice: creditPriceText(m.credit_price), active: m.enabled === 1 && m.provider_enabled === 1,
    })),
    holdTokens: articleTokenCeiling(1200),
  }
}

export type CreditPricingData = Awaited<ReturnType<typeof creditPricingData>>

export function actionError(error: unknown) {
  if (error instanceof UserError || error instanceof AuthError || error instanceof ProviderError) return error.message
  return 'Không thể hoàn tất thao tác. Vui lòng thử lại.'
}
