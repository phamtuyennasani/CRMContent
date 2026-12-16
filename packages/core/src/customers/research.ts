import { withTransaction, type Database, type Tx } from '@crm/db'
import { seal } from '../crypto.ts'
import { notFound, requireCompany, UserError } from '../errors.ts'
import type { CrmMode } from '../mode.ts'
import { apiProviders, openKeys, researchKeys, researchOrder, runtimeSettings, type ApiProvider, type StoredKeys } from '../settings/runtime.ts'
import type { ResearchChoice } from '../writing/research.ts'

/**
 * "Dùng dữ liệu tìm kiếm web" của từng khách:
 * - Chế độ single: dùng API tìm kiếm cấu hình trong Cài đặt → Vận hành.
 * - Chế độ company: API key Tavily/Brave riêng của khách, hoặc API tìm kiếm của công ty khi công ty cho phép.
 * Cả hai đều cần bật nghiên cứu trong Cài đặt → Vận hành.
 */

export interface ResearchAccess {
  /** Có thể tìm kiếm web khi viết bài. */
  available: boolean
  /** Nguồn key sẽ dùng. */
  source: 'customer' | 'company' | null
}

/** Công ty đã cấu hình công cụ tìm kiếm: có key Tavily/Brave, hoặc chọn hẳn DuckDuckGo. */
function companyConfigured(settings: Awaited<ReturnType<typeof runtimeSettings>>) {
  return settings.researchProvider === 'duckduckgo' || settings.researchKeyNames.length > 0
}

async function customerRow(db: Database | Tx, customerId: string) {
  const row = await db.selectFrom('customers').select(['allow_research', 'research_keys_encrypted']).where('id', '=', customerId).executeTakeFirst()
  if (!row) throw notFound('khách hàng')
  return row
}

export async function researchAccess(db: Database | Tx, mode: CrmMode, customerId: string): Promise<ResearchAccess> {
  const settings = await runtimeSettings(db)
  if (!settings.researchEnabled) return { available: false, source: null }
  if (mode === 'single') return companyConfigured(settings) ? { available: true, source: 'company' } : { available: false, source: null }
  const row = await customerRow(db, customerId)
  if (row.research_keys_encrypted) return { available: true, source: 'customer' }
  if (row.allow_research && companyConfigured(settings)) return { available: true, source: 'company' }
  return { available: false, source: null }
}

/** Thứ tự công cụ tìm kiếm cho bài của khách. Rỗng: không tìm kiếm. Chỉ worker đọc khóa rõ. */
export async function researchChoices(db: Database, encryptionKey: Buffer, mode: CrmMode, customerId: string): Promise<ResearchChoice[]> {
  const settings = await runtimeSettings(db)
  if (!settings.researchEnabled) return []
  if (mode === 'company') {
    const row = await customerRow(db, customerId)
    const own = openKeys(row.research_keys_encrypted, encryptionKey) ?? {}
    if (apiProviders.some(name => own[name])) {
      const preferred: ApiProvider = settings.researchProvider !== 'duckduckgo' && own[settings.researchProvider] ? settings.researchProvider : own.tavily ? 'tavily' : 'brave'
      return researchOrder(preferred, own)
    }
    if (!row.allow_research) return []
  }
  if (!companyConfigured(settings)) return []
  return researchOrder(settings.researchProvider, await researchKeys(db, encryptionKey))
}

export interface CustomerResearchKeys {
  /** Đã lưu key nào. Không bao giờ trả khóa về giao diện. */
  keys: Record<ApiProvider, boolean>
  /** Công ty cho dùng API tìm kiếm của công ty. */
  companyAllowed: boolean
}

export async function customerResearchKeys(db: Database, mode: CrmMode, encryptionKey: Buffer, customerId: string): Promise<CustomerResearchKeys> {
  requireCompany(mode, 'API tìm kiếm riêng')
  const row = await customerRow(db, customerId)
  const keys: StoredKeys = openKeys(row.research_keys_encrypted, encryptionKey) ?? {}
  return { keys: { tavily: Boolean(keys.tavily), brave: Boolean(keys.brave) }, companyAllowed: row.allow_research === 1 }
}

/** Lưu hoặc xóa API key Tavily/Brave riêng của khách. Ô bỏ trống giữ key cũ. */
export async function saveCustomerResearchKeys(db: Database, mode: CrmMode, encryptionKey: Buffer, customerId: string,
  input: Partial<Record<ApiProvider, string>> & { clear?: ApiProvider[] }): Promise<void> {
  requireCompany(mode, 'API tìm kiếm riêng')
  const incoming = Object.fromEntries(apiProviders.map(name => [name, typeof input[name] === 'string' ? input[name]!.trim() : ''])) as Record<ApiProvider, string>
  for (const name of apiProviders) {
    if (incoming[name] && !/^[!-~]{8,500}$/.test(incoming[name])) {
      throw new UserError('invalid_input', `API key ${name === 'tavily' ? 'Tavily' : 'Brave Search'} không hợp lệ. Dán lại đúng khóa, không có khoảng trắng.`)
    }
  }
  const clear = (input.clear ?? []).filter(name => apiProviders.includes(name))
  await withTransaction(db, async tx => {
    const row = await tx.selectFrom('customers').select('research_keys_encrypted').where('id', '=', customerId).forUpdate().executeTakeFirst()
    if (!row) throw notFound('khách hàng')
    const keys: StoredKeys = openKeys(row.research_keys_encrypted, encryptionKey) ?? {}
    for (const name of clear) delete keys[name]
    for (const name of apiProviders) if (incoming[name]) keys[name] = incoming[name]
    const names = apiProviders.filter(name => keys[name])
    await tx.updateTable('customers').set({ research_keys_encrypted: names.length ? seal(JSON.stringify(keys), encryptionKey) : null })
      .where('id', '=', customerId).execute()
  })
}
