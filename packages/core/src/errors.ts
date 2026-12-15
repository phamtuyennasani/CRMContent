/** Lỗi do dữ liệu người dùng nhập hoặc trạng thái hiện tại; message hiển thị thẳng lên giao diện. */
export class UserError extends Error {
  override name = 'UserError'
  readonly code: 'invalid_input' | 'not_found' | 'conflict' | 'in_use' | 'confirm_required' | 'not_available' | 'too_many_attempts'
    | 'quota_exhausted' | 'not_allowed'
  constructor(code: UserError['code'], message: string) {
    super(message)
    this.code = code
  }
}

export const notFound = (what: string) => new UserError('not_found', `Không tìm thấy ${what}. Có thể đã bị xóa; hãy tải lại trang.`)

/** Chức năng chỉ có ở chế độ company: chặn ở máy chủ, không chỉ ẩn menu. */
export function requireCompany(mode: 'single' | 'company', feature: string) {
  if (mode !== 'company') throw new UserError('not_available', `${feature} chỉ có ở chế độ công ty.`)
}
