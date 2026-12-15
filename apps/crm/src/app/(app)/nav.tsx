'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { NavGroup } from '@crm/core/mode'

export function Nav({ groups }: { groups: NavGroup[] }) {
  const pathname = usePathname()
  const active = (href: string) => href === '/' ? pathname === '/' : pathname === href || pathname.startsWith(`${href}/`)
  return (
    <nav aria-label="Menu chính" className="stack">
      {groups.map((group, index) => (
        <div className="nav-group" key={group.label ?? index}>
          {group.label && <div className="nav-group-label">{group.label}</div>}
          {group.items.map(item => (
            <Link key={item.href} href={item.href} className="nav-link" aria-current={active(item.href) ? 'page' : undefined}>
              {item.label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  )
}
