import 'server-only'
import {
  AuthError, ProviderError, UserError, canUse, currentPrice, exchangeRate, getProvider, listPrices, listProviders, unseal,
} from '@crm/core'
import { runtime } from './runtime'
import { requirePage } from './session'

export async function providerData(code?: string) {
  const { env, session } = await requirePage('providers')
  const { db } = await runtime()
  const providers = await listProviders(db)
  const selected = providers.find(item => item.code === code) ?? providers[0]
  const company = canUse(env.mode, session.role, 'pricing')
  if (!selected) return { providers, provider: null, company }
  const [detail, key] = await Promise.all([
    getProvider(db, selected.code),
    db.selectFrom('ai_providers').select('api_key_encrypted').where('code', '=', selected.code).executeTakeFirstOrThrow(),
  ])
  let suffix = ''
  try {
    const secret = unseal(key.api_key_encrypted, env.encryptionKey)
    if (secret.length > 4) suffix = secret.slice(-4)
  } catch {
    // Vẫn cho phép thay key khi không đọc được dữ liệu cũ.
  }
  const now = new Date()
  const prices = company ? await listPrices(db, env.mode, { providerCode: selected.code }, now) : []
  const current = new Map(prices.filter(item => item.state === 'current').map(item => [item.modelCode, item]))
  const models = await Promise.all(detail.models.map(async model => ({
    ...model,
    price: current.get(model.code) ?? (prices.length === 2000 ? await currentPrice(db, model.code, now) : null),
  })))
  return { providers, company, provider: { ...detail, models, suffix } }
}

export type Provider = NonNullable<Awaited<ReturnType<typeof providerData>>['provider']>
export type Model = Provider['models'][number]

export async function pricingData() {
  const { env } = await requirePage('pricing')
  const { db } = await runtime()
  const [prices, rate, providers, models] = await Promise.all([
    listPrices(db, env.mode), exchangeRate(db),
    db.selectFrom('ai_providers').select(['code', 'display_name as name']).orderBy('display_name').execute(),
    db.selectFrom('ai_models').select(['code', 'provider_code as providerCode', 'purpose', 'upstream_model as upstreamModel'])
      .orderBy('upstream_model').execute(),
  ])
  return { prices, rate, providers, models }
}

export type PricingData = Awaited<ReturnType<typeof pricingData>>

export function actionError(error: unknown) {
  if (error instanceof UserError || error instanceof AuthError || error instanceof ProviderError) return error.message
  return 'Không thể hoàn tất thao tác. Vui lòng thử lại.'
}
