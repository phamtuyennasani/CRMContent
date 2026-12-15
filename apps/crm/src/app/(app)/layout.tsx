import Link from 'next/link'
import { redirect } from 'next/navigation'
import { canUse, navigation, roleLabel, routes } from '@crm/core/mode'
import { runtime } from '@/server/runtime'
import { getSession } from '@/server/session'
import { logoutAction } from '../login/actions'
import { Nav } from './nav'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { env } = await runtime()
  const session = await getSession()
  if (!session) redirect('/login')
  const initial = (session.displayName.trim()[0] ?? '?').toUpperCase()
  return (
    <div className="shell">
      <input type="checkbox" id="nav-toggle" className="nav-toggle visually-hidden" aria-hidden="true" tabIndex={-1} />
      <aside className="sidebar">
        <div className="brand">Bàn biên tập</div>
        <Nav groups={navigation(env.mode, session.role)} />
      </aside>
      <div className="main">
        <header className="topbar">
          <label htmlFor="nav-toggle" className="button button-quiet nav-toggle-button">☰<span className="visually-hidden">Mở menu</span></label>
          <span />
          <div className="topbar-actions">
            {canUse(env.mode, session.role, 'articles') && <Link className="button button-primary" href={`${routes.articles}?tao=1`}>Viết bài</Link>}
            <details className="user-menu">
              <summary>
                <span className="avatar" aria-hidden="true">{initial}</span>
                <span>{session.displayName}<span className="visually-hidden">, mở menu tài khoản</span></span>
              </summary>
              <div className="user-menu-panel">
                <div className="muted" style={{ padding: '0.25rem 0.6rem', fontSize: '0.87rem' }}>{roleLabel(env.mode, session.role)} · {session.username}</div>
                <Link href={routes.account}>Tài khoản</Link>
                <Link href={`${routes.account}#mat-khau`}>Đổi mật khẩu</Link>
                <form action={logoutAction}><button type="submit">Đăng xuất</button></form>
              </div>
            </details>
          </div>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  )
}
