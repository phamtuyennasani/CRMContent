/** Widget gọi CRM từ trang quản trị website: chỉ nhận đúng origin của website. */

/** Origin phải khớp đúng host[:port] của website; production bắt buộc https. */
export function widgetOrigin(value: string, domain: string, development = false): string | null {
  try {
    const origin = new URL(value)
    const site = new URL(domain.includes('://') ? domain : `https://${domain}`)
    if (origin.origin !== value || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) return null
    if (origin.host !== site.host) return null
    const local = origin.hostname === 'localhost' || origin.hostname === '127.0.0.1' || origin.hostname === '[::1]'
      || origin.hostname.endsWith('.test') || origin.hostname.endsWith('.localhost')
    if (origin.protocol !== 'https:' && !(development && local && origin.protocol === 'http:')) return null
    return origin.origin
  } catch { return null }
}
