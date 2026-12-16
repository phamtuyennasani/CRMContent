import { setTimeout as sleep } from 'node:timers/promises'
import { sql, type DB, type Insertable, type Tx } from '@crm/db'
import { UserError } from '../errors.ts'

/** Cận trên theo byte UTF-8, phần khung tin nhắn và trần đầu ra. Khi có usage thì dùng giá trị thật. */
export function tokenBudget(prompt: string, output = 0) {
  return Buffer.byteLength(prompt) + 64 + output
}

export class ProviderLimitError extends UserError {}

/** Khóa nhà cung cấp đến khi ghi ai_calls để nhiều worker không cùng lấy lượt cuối cùng.
 * Cửa sổ trượt 60 giây tính cả lần gửi lại do model không nhận response_format hoặc size.
 * Lần gửi lại dùng chính dòng đang chạy nên không chiếm thêm một luồng. */
export async function hasCapacity(tx: Tx, code: string, tokens?: number, retry = false) {
  const provider = await tx.selectFrom('ai_providers').select(['max_concurrency', 'requests_per_minute', 'tokens_per_minute', 'enabled'])
    .where('code', '=', code).forUpdate().executeTakeFirst()
  // Khi nhận việc chưa biết prompt. Cho phép nhận cả model bị tắt để worker báo lỗi rõ ràng.
  if (!provider?.enabled) {
    if (tokens === undefined) return true
    throw new ProviderLimitError('not_available', 'Nhà cung cấp AI đã bị tắt hoặc xóa.')
  }
  if (tokens !== undefined && tokens > provider.tokens_per_minute) {
    throw new ProviderLimitError('not_available', 'Yêu cầu vượt giới hạn token mỗi phút của nhà cung cấp. Rút ngắn nội dung hoặc tăng giới hạn.')
  }
  const calls = tx.selectFrom('ai_calls').where('provider_code', '=', code).where('key_mode', '=', 'service')
  const active = await calls.where('status', '=', 'running').select(eb => eb.fn.countAll().as('n')).executeTakeFirstOrThrow()
  if (Number(active.n) - Number(retry) >= provider.max_concurrency) return false

  const since = new Date(Date.now() - 60_000)
  const window = await calls.where(eb => eb.or([eb('requested_at', '>', since), eb('compatibility_retry_at', '>', since)]))
    .select([
      sql<string>`SUM((requested_at > ${since}) + IF(compatibility_retry_at > ${since}, 1, 0))`.as('requests'),
      // Lần đầu bị từ chối không có usage. Tính theo dự trù cho đến khi lần đó ra khỏi cửa sổ.
      sql<string>`SUM(COALESCE(input_tokens + output_tokens, budget_tokens)
        + IF(compatibility_retry_at IS NOT NULL AND requested_at > ${since}, budget_tokens, 0))`.as('tokens'),
    ]).executeTakeFirstOrThrow()
  return Number(window.requests) < provider.requests_per_minute && Number(window.tokens) + (tokens ?? 1) <= provider.tokens_per_minute
}

type NewCall = Omit<Insertable<DB['ai_calls']>, 'requested_at'> & { budget_tokens: number }

/** Gọi sau khi khóa và kiểm tra lease. null là bận tạm thời, không ghi yêu cầu giả, không tính lần thử. */
export async function registerCall(tx: Tx, call: NewCall, retry = false): Promise<Date | null> {
  if (call.key_mode === 'service' && !await hasCapacity(tx, call.provider_code, call.budget_tokens, retry)) return null
  const now = new Date()
  if (retry) {
    const updated = await tx.updateTable('ai_calls').set({ compatibility_retry_at: now })
      .where('id', '=', call.id).where('status', '=', 'running').where('compatibility_retry_at', 'is', null).executeTakeFirst()
    if (!updated.numUpdatedRows) throw new Error('Lần gọi AI đã kết thúc.')
  } else {
    await tx.insertInto('ai_calls').values({ ...call, requested_at: now }).execute()
  }
  return now
}

/** Chờ ngoài transaction, vẫn cho phép hủy và gia hạn lease trong khi chờ. */
export async function waitForCall(reserve: () => Promise<Date | null>, signal: AbortSignal) {
  for (;;) {
    signal.throwIfAborted()
    const at = await reserve()
    if (at) return at
    await sleep(1000, undefined, { signal })
  }
}
