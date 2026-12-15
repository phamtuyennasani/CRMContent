import { redirect } from 'next/navigation'
import { canUse, featureLabel, homePath, navigation, roleLabel } from '@crm/core/mode'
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
      <Sidebar initial={await readShell()} name={displayName} role={roleLabel(mode, role)}
        groups={navigation(mode, role)} home={homePath(mode, role)} />
      <main className={styles.panel}>
        <LegacyTopbar overview={featureLabel(mode, 'overview')} canWrite={canUse(mode, role, 'articles')} />
        {children}
      </main>
    </div>
  )
}
