'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { routes, type Feature, type NavGroup } from '@crm/core/mode'
import { Activity, Article, Calendar, Coin18, Cpu, Globe, Hash, Home, Plan, Send, Settings, Tag, Users } from '@/components/icons'
import { PageTopbar } from '@/components/shell/page-topbar'
import styles from '@/components/shell/shell.module.css'

const icons: Partial<Record<Feature, typeof Home>> = {
  overview: Home,
  calendar: Calendar,
  articles: Article,
  deliveries: Send,
  keywords: Hash,
  customers: Users,
  packages: Plan,
  finance: Coin18,
  websites: Globe,
  providers: Cpu,
  pricing: Tag,
  workers: Activity,
  settings: Settings,
  plan: Plan,
}

export function Nav({ groups, errors, onNavigate }: {
  groups: NavGroup[]
  errors: Partial<Record<Feature, number>>
  onNavigate: () => void
}) {
  const pathname = usePathname()
  return (
    <nav aria-label="Menu chính" className={styles.nav}>
      {groups.map((group, index) => (
        <div className={styles.group} key={group.label ?? index} data-button-group>
          {group.label && <div className={styles.groupLabel}>{group.label}</div>}
          {group.items.map(({ href, feature, label }) => {
            const active = pathname === href || (href !== '/' && pathname.startsWith(`${href}/`))
            const Icon = icons[feature]
            const count = errors[feature] ?? 0
            return (
              <Link key={href} href={href} onNavigate={onNavigate} aria-current={active ? 'page' : undefined}>
                {Icon && <Icon />}
                {label}
                {count > 0 && <span className={styles.errors}>{count.toLocaleString('vi-VN')} lỗi</span>}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

// Hai trang cũ chưa tự dựng thanh điều hướng.
export function LegacyTopbar({ overview, canWrite }: { overview: string, canWrite: boolean }) {
  const path = usePathname()
  if (path !== routes.overview && path !== routes.account) return null
  return <PageTopbar title={path === routes.account ? 'Tài khoản' : overview} canWrite={canWrite} />
}
