import { redirect } from 'next/navigation'
import { Suspense } from 'react'
import { canUse, featureLabel, homePath, navigation, roleLabel } from '@crm/core/mode'
import { NavigationProgress, PageTransition } from '@/components/shell/navigation'
import { Sidebar } from '@/components/shell/sidebar'
import styles from '@/components/shell/shell.module.css'
import { runtime } from '@/server/runtime'
import { getSession } from '@/server/session'
import { readShell } from '@/server/shell'
import { LegacyTopbar } from './nav'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { env } = await runtime()
  const session = await getSession()
  if (!session) redirect('/login')
  const { mode } = env
  const { role, displayName } = session
  return (
    <div className={styles.shell}>
      <svg aria-hidden="true" className={styles.breeze} viewBox="0 0 800 185" fill="none" stroke="currentColor">
        <g>
          {Array.from({ length: 12 }, (_, i) => (
            <path key={i} d={`M-32 ${118 + i * 13}C263 ${54 + i * 5} 481 ${295 - i * 18} 850 ${12 + i * 9}`} />
          ))}
        </g>
      </svg>
      <Suspense><NavigationProgress /></Suspense>
      <a href="#main-content" className={styles.skip}>Đến nội dung chính</a>
      <Sidebar initial={await readShell()} name={displayName} role={roleLabel(mode, role)}
        groups={navigation(mode, role)} home={homePath(mode, role)} />
      <main id="main-content" tabIndex={-1} className={styles.panel}>
        <LegacyTopbar overview={featureLabel(mode, 'overview')} canWrite={canUse(mode, role, 'articles')} />
        <PageTransition className={styles.page}>{children}</PageTransition>
      </main>
    </div>
  )
}
