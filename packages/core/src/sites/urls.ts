import { UserError } from '../errors.ts'

/** Tên miền website lưu dạng host[:port], không có giao thức hay đường dẫn. */
export function normalizeDomain(input: string): string {
  const value = input.trim()
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !url.hostname) throw new Error()
    if (url.host.length > 253) throw new Error()
    return url.host.toLowerCase()
  } catch {
    throw new UserError('invalid_input', 'Nhập tên miền hoặc địa chỉ gốc của website, ví dụ example.com.')
  }
}

const bareHost = (url: URL) => url.hostname.toLowerCase().replace(/^www\./, '').replace(/\.$/, '')

/** URL trang thuộc đúng website (cho phép có hoặc không có www). Không tự dựng URL từ slug. */
export function normalizeInternalUrl(value: string, domain: string): string | null {
  if (typeof value !== 'string' || value.length > 2048 || /[\u0000- \u007f\\#]/.test(value) || !/^https?:\/\//i.test(value)) return null
  try {
    const site = new URL(`https://${domain}`)
    const url = new URL(value)
    if (url.username || url.password || url.hash) return null
    if (bareHost(url) !== bareHost(site) || url.port !== site.port) return null
    return url.toString()
  } catch { return null }
}

/** Bỏ dấu, chữ thường, chỉ giữ chữ và số. */
export function foldSearchText(value: string): string {
  return value.normalize('NFD').toLowerCase().replace(/\p{Mark}/gu, '').replace(/đ/g, 'd')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ')
}

const stopwords = new Set(('a an and are as at be by for from how in is it of on or that the this to was what when where which who why with ' +
  'ai bai ban bang bao bi bo cac cai can cho co cua cung da dang day de den di do du duoc gi hay hon khi khong la lai lam len ma moi mot nay nen nhu nhung noi o phai qua ra rat se su tai theo thi thoi tren trong tu va van ve voi').split(' '))

/** Từ khóa tìm kiếm của một trang. Mỗi từ tối đa 64 ký tự (giới hạn chỉ mục MySQL). */
export function searchTerms(value: string): string[] {
  return [...new Set(foldSearchText(value).split(' ').filter(term => term.length >= 2 && !stopwords.has(term)).map(term => term.slice(0, 64)))].slice(0, 160)
}
