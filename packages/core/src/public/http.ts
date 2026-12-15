import { ZodError } from 'zod'
import { UserError } from '../errors.ts'

/**
 * Yêu cầu và phản hồi của API công khai (/v1), không phụ thuộc Next.js.
 * Chữ ký được kiểm trên nội dung thô và đường dẫn kèm query gốc, nên giữ nguyên byte.
 */
export interface PublicRequest {
  method: string
  /** Đường dẫn kèm query đúng như trình duyệt hoặc PHP đã gửi, ví dụ /v1/articles?limit=10. */
  target: string
  headers: Headers
  body: Buffer
  /** IP người gửi, dùng để giới hạn tần suất widget. */
  ip: string
}

export interface PublicResponse {
  status: number
  headers: Record<string, string>
  /** undefined: không có nội dung (204). */
  body?: unknown
}

/** Lỗi đúng định dạng bản cũ: {"error": {"code", "message", "details?"}}. Giữ nguyên code. */
export class ApiError extends Error {
  override name = 'ApiError'
  readonly status: number
  readonly code: string
  readonly details: unknown
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.status = status
    this.code = code
    this.details = details
  }
}

export const apiNotFound = () => new ApiError(404, 'not_found', 'Không tìm thấy dữ liệu.')

const statusOf: Record<UserError['code'], number> = {
  invalid_input: 400, not_found: 404, conflict: 409, in_use: 409, confirm_required: 409, not_available: 422,
  too_many_attempts: 429, quota_exhausted: 429, not_allowed: 403,
}
/** Mã lỗi cũ có mã HTTP khác với nhóm lỗi chung. */
const statusOfApiCode: Record<string, number> = {
  model_unavailable: 400, length_limit: 400, invalid_schedule_time: 400, key_required: 400, invalid_request: 400,
  invalid_language_config: 400, credit_price_unavailable: 422,
}

export function json(status: number, body: unknown, headers: Record<string, string> = {}): PublicResponse {
  return { status, headers, body }
}

export function errorResponse(error: unknown): PublicResponse {
  if (error instanceof ApiError) {
    return json(error.status, { error: { code: error.code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) } },
      error.status === 429 ? { 'Retry-After': '60' } : {})
  }
  if (error instanceof UserError) {
    const code = error.apiCode ?? (error.code === 'invalid_input' ? 'invalid_request' : error.code)
    const status = statusOfApiCode[code] ?? statusOf[error.code]
    return json(status, { error: { code, message: error.message, ...(error.details !== undefined ? { details: error.details } : {}) } },
      status === 429 ? { 'Retry-After': '60' } : {})
  }
  if (error instanceof ZodError) {
    return json(400, { error: { code: 'invalid_request', message: 'Vui lòng kiểm tra dữ liệu đã nhập.',
      details: error.issues.map(({ path, message }) => ({ path, message })) } })
  }
  console.error('API /v1 lỗi', error)
  return json(500, { error: { code: 'internal_error', message: 'Dịch vụ đang gặp lỗi. Vui lòng thử lại.' } })
}

/** JSON UTF-8 hợp lệ. Nội dung rỗng (kể cả DELETE có Content-Type JSON) trả undefined. */
export function readBody(request: PublicRequest, limit: number): unknown {
  if (request.body.length > limit) throw new ApiError(413, 'payload_too_large', 'Nội dung yêu cầu quá lớn.')
  if (!request.body.length) return undefined
  const type = request.headers.get('content-type') ?? ''
  if (!/^application\/json\s*(;|$)/i.test(type)) throw new ApiError(415, 'unsupported_media_type', 'Nội dung phải là JSON (Content-Type: application/json).')
  const text = request.body.toString('utf8')
  if (!Buffer.from(text).equals(request.body)) throw new ApiError(400, 'invalid_json', 'JSON cần dùng UTF-8 hợp lệ.')
  try { return JSON.parse(text) } catch { throw new ApiError(400, 'invalid_json', 'Nội dung không phải JSON hợp lệ.') }
}

export const iso = (value: Date | null | undefined) => value?.toISOString() ?? null
