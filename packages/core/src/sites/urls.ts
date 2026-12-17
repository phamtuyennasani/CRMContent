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

/**
 * Hư từ, so khi còn dấu: bỏ dấu trước thì "thi" (kỳ thi) trùng "thì", "lái" trùng "lại", "bằng" (bằng lái)
 * trùng giới từ, làm mất từ chính của trang.
 */
const stopwords = new Set(('a an and are as at be by for from how in is it of on or that the this to was what when where which who why with ' +
  'bài bạn bị bởi các cái cần cho có của cũng cùng đã đang đây để đến đi đó do được gì hay hơn khi không là lại làm lên mà mới mỗi một ' +
  'này nên như nhưng những nơi ở phải qua ra rất sẽ sự tại theo thì thôi trên trong từ và vẫn về với').split(' '))

const words = (value: string) => value.normalize('NFC').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** Từ khóa tìm kiếm của một đoạn văn. Mỗi từ tối đa 64 ký tự (giới hạn chỉ mục MySQL). */
export function searchTerms(value: string): string[] {
  return [...new Set(words(value).filter(word => !stopwords.has(word)).map(foldSearchText)
    .filter(term => term.length >= 2).map(term => term.slice(0, 64)))].slice(0, 160)
}

/**
 * Từ khóa để lưu chỉ mục một trang: thêm cách viết liền của hai tiếng ngắn đứng cạnh nhau
 * ("ô tô" → "oto", "xe máy" → "xemay") để khớp từ khóa người dùng gõ liền.
 */
export function indexTerms(value: string): string[] {
  const folded = words(value).map(foldSearchText)
  const joined = folded.slice(1).flatMap((word, index) => {
    const previous = folded[index]!
    return previous.length <= 3 && word.length <= 3 && previous.length + word.length >= 3 ? [previous + word] : []
  })
  return [...new Set([...searchTerms(value), ...joined])].slice(0, 160)
}
