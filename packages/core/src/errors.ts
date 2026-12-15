/** Lỗi do dữ liệu người dùng nhập hoặc trạng thái hiện tại; message hiển thị thẳng lên giao diện. */
export class UserError extends Error {
  override name = 'UserError'
  readonly code: 'invalid_input' | 'not_found' | 'conflict' | 'in_use' | 'confirm_required' | 'not_available' | 'too_many_attempts'
    | 'quota_exhausted' | 'not_allowed'
  /** Mã lỗi giữ nguyên của API /v1 cũ (ví dụ model_not_allowed), để website đang dùng vẫn nhận đúng. */
  readonly apiCode: string | undefined
  readonly details: unknown
  constructor(code: UserError['code'], message: string, apiCode?: string, details?: unknown) {
    super(message)
    this.code = code
    this.apiCode = apiCode
    this.details = details
  }
}

export const notFound = (what: string) => new UserError('not_found', `Không tìm thấy ${what}. Có thể đã bị xóa; hãy tải lại trang.`)

/** Chức năng chỉ có ở chế độ company: chặn ở máy chủ, không chỉ ẩn menu. */
export function requireCompany(mode: 'single' | 'company', feature: string) {
  if (mode !== 'company') throw new UserError('not_available', `${feature} chỉ có ở chế độ công ty.`)
}
