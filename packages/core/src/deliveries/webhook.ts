import { createHmac } from 'node:crypto'
import { NetworkError, publicFetch, type FetchPolicy, type Resolver } from '../ai/public-fetch.ts'

/** Hợp đồng webhook giữ nguyên như hệ thống cũ (docs/02, mục A4 và A6). */

/** article.updated: ghi đè bài đã có trên website (thân yêu cầu có IdPost), không tạo bài mới. */
export type DeliveryEvent = 'article.ready' | 'article.failed' | 'article.updated'

export interface WebhookMessage {
  url: string
  secret: string
  event: DeliveryEvent
  /** X-Event-Id: giữ nguyên qua mọi lần gửi. */
  eventId: string
  jobId: string
  clientRequestId: string
  body: string
  /** Giây Unix, dạng chuỗi. */
  timestamp?: string
}

export interface WebhookAcknowledgement {
  success: true
  id_post: string | number
}

export interface WebhookResult {
  status: number
  /** Giây chờ theo Retry-After, 0 khi không có. */
  retryAfterMs: number
  /** Chỉ có với article.ready và article.updated trả 2xx và JSON hợp lệ. */
  acknowledgement: WebhookAcknowledgement | null
}

export const webhookTimeoutMs = 15_000
/** Chỉ đọc tối đa 64 KB phản hồi, không lưu toàn bộ. */
export const maxAcknowledgementBytes = 64 * 1024

/** Chuỗi ký: timestamp, event, eventId, jobId, clientRequestId, body nối bằng \n; khóa là khóa webhook dạng chuỗi. */
export function webhookSignature(message: Omit<WebhookMessage, 'url'> & { timestamp: string }): string {
  const text = [message.timestamp, message.event, message.eventId, message.jobId, message.clientRequestId, message.body].join('\n')
  return 'sha256=' + createHmac('sha256', message.secret).update(text).digest('hex')
}

export function webhookHeaders(message: WebhookMessage): Record<string, string> {
  const timestamp = message.timestamp ?? Math.floor(Date.now() / 1000).toString()
  return {
    'content-type': 'application/json',
    'x-article-event': message.event,
    'x-event-id': message.eventId,
    'x-job-id': message.jobId,
    'x-client-request-id': message.clientRequestId,
    'x-timestamp': timestamp,
    'x-signature': webhookSignature({ ...message, timestamp }),
  }
}

/** success phải đúng là true; id_post là số nguyên dương an toàn hoặc chuỗi 1–160 ký tự không có ký tự điều khiển. */
export function parseAcknowledgement(value: unknown): WebhookAcknowledgement | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (row.success !== true) return null
  if (typeof row.id_post === 'number') return Number.isSafeInteger(row.id_post) && row.id_post > 0 ? { success: true, id_post: row.id_post } : null
  if (typeof row.id_post !== 'string' || /[\u0000-\u001f\u007f]/.test(row.id_post)) return null
  const id = row.id_post.trim()
  return id && id.length <= 160 ? { success: true, id_post: id } : null
}

function retryAfter(value: string | null): number {
  if (!value) return 0
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 3600) * 1000
  const at = Date.parse(value)
  return Number.isNaN(at) ? 0 : Math.min(Math.max(0, at - Date.now()), 3600_000)
}

export class WebhookError extends Error {
  override name = 'WebhookError'
  readonly code: string
  /** Lỗi cấu hình (URL, địa chỉ mạng) không tự gửi lặp. */
  readonly retryable: boolean
  constructor(code: string, message: string, retryable: boolean) {
    super(message)
    this.code = code
    this.retryable = retryable
  }
}

/** POST tới website. Không theo chuyển hướng, chặn mạng nội bộ trừ khi WEBHOOK_ALLOW_PRIVATE_NETWORK. */
export async function sendWebhook(message: WebhookMessage,
  options: { policy: FetchPolicy, resolve?: Resolver, signal?: AbortSignal, timeoutMs?: number }): Promise<WebhookResult> {
  const timeoutMs = options.timeoutMs ?? webhookTimeoutMs
  const signal = options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
  let response: Response
  try {
    response = await publicFetch(message.url, {
      method: 'POST', headers: webhookHeaders(message), body: message.body, signal, maxBytes: maxAcknowledgementBytes,
    }, options.policy, options.resolve)
  } catch (error) {
    if (error instanceof NetworkError) {
      if (['invalid_url', 'private_address'].includes(error.code)) throw new WebhookError(`webhook_${error.code}`, `URL webhook không được phép: ${error.message}`, false)
      if (error.code === 'redirect') throw new WebhookError('webhook_redirect', 'Webhook chuyển hướng sang địa chỉ khác. Nhập đúng URL cuối cùng.', true)
      if (error.code === 'timeout') throw new WebhookError('webhook_timeout', `Website không phản hồi sau ${Math.round(timeoutMs / 1000)} giây.`, true)
      if (error.code === 'too_large') throw new WebhookError('webhook_too_large', 'Website trả phản hồi quá 64 KB.', true)
      throw new WebhookError(`webhook_${error.code}`, `Không gửi được tới website: ${error.message}`, true)
    }
    throw error
  }
  const result: WebhookResult = { status: response.status, retryAfterMs: retryAfter(response.headers.get('retry-after')), acknowledgement: null }
  if (message.event === 'article.failed' || response.status < 200 || response.status >= 300) {
    await response.body?.cancel().catch(() => undefined)
    return result
  }
  try {
    result.acknowledgement = parseAcknowledgement(JSON.parse(await response.text()))
  } catch { /* Phản hồi không phải JSON hoặc quá 64 KB: chưa xác nhận. */ }
  return result
}
