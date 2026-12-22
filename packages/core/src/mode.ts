// Không phụ thuộc Node: dùng được cả ở giao diện.

export type CrmMode = 'single' | 'company'
export type Role = 'admin' | 'customer'
export type Feature =
  | 'overview' | 'articles' | 'calendar' | 'deliveries' | 'keywords' | 'customers' | 'websites'
  | 'packages' | 'finance' | 'providers' | 'pricing' | 'workers' | 'settings' | 'plan' | 'account'

const access: Record<CrmMode, Partial<Record<Role, readonly Feature[]>>> = {
  single: {
    admin: ['overview', 'articles', 'calendar', 'websites', 'providers', 'settings', 'account'],
  },
  company: {
    admin: ['overview', 'calendar', 'articles', 'deliveries', 'keywords', 'customers', 'packages', 'finance', 'websites', 'providers', 'pricing', 'workers', 'settings', 'account'],
    customer: ['articles', 'calendar', 'websites', 'plan', 'account'],
  },
}

export const routes: Record<Feature, string> = {
  overview: '/',
  articles: '/bai-viet',
  calendar: '/lich',
  deliveries: '/giao-bai',
  keywords: '/tu-khoa',
  customers: '/khach-hang',
  packages: '/goi-dich-vu',
  finance: '/doanh-thu',
  websites: '/website',
  providers: '/nha-cung-cap-api',
  pricing: '/bang-gia',
  workers: '/worker',
  settings: '/cai-dat',
  plan: '/goi-va-api-key',
  account: '/tai-khoan',
}

export function roleAllowed(mode: CrmMode, role: Role): boolean {
  return Boolean(access[mode][role])
}

export function canUse(mode: CrmMode, role: Role, feature: Feature): boolean {
  return access[mode][role]?.includes(feature) ?? false
}

export function featureLabel(mode: CrmMode, feature: Feature): string {
  const labels: Record<Feature, string> = {
    overview: mode === 'single' ? 'Thống kê' : 'Tổng quan',
    articles: 'Bài viết',
    calendar: 'Lịch',
    deliveries: 'Giao bài',
    keywords: 'Từ khóa',
    customers: 'Khách hàng',
    packages: 'Gói dịch vụ',
    finance: 'Doanh thu',
    websites: 'Website',
    providers: 'Nhà cung cấp API',
    pricing: 'Bảng giá',
    workers: 'Worker',
    settings: 'Cài đặt',
    plan: 'Gói & API key',
    account: 'Tài khoản',
  }
  return labels[feature]
}

export interface NavGroup {
  label: string | null
  items: { feature: Feature, label: string, href: string }[]
}

/** Menu theo mục 3 của brief thiết kế. Tài khoản nằm ở menu ảnh đại diện, không ở đây. */
export function navigation(mode: CrmMode, role: Role): NavGroup[] {
  const groups: [string | null, Feature[]][] = mode === 'company' && role === 'admin'
    ? [
        [null, ['overview', 'calendar']],
        ['Nội dung', ['articles', 'deliveries', 'keywords']],
        ['Khách hàng', ['customers', 'packages', 'finance', 'websites']],
        ['AI', ['providers', 'pricing']],
        ['Hệ thống', ['workers', 'settings']],
      ]
    : [[null, ['overview', 'articles', 'calendar', 'websites', 'providers', 'plan', 'settings']]]
  return groups
    .map(([label, features]) => ({
      label,
      items: features.filter(feature => canUse(mode, role, feature))
        .map(feature => ({ feature, label: featureLabel(mode, feature), href: routes[feature] })),
    }))
    .filter(group => group.items.length > 0)
}

export function homePath(mode: CrmMode, role: Role): string {
  return canUse(mode, role, 'overview') ? routes.overview : routes.articles
}

export const roleLabel = (mode: CrmMode, role: Role) =>
  role === 'customer' ? 'Khách hàng' : mode === 'single' ? 'Chủ website' : 'Quản trị'
