'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { routes, type NavGroup } from '@crm/core/mode'
import { readShell, type ShellData } from '@/server/shell'
import { logoutAction } from '@/app/login/actions'
import { Nav } from '@/app/(app)/nav'
import { ChevronDown16, Lock, LogOut, Logo, User } from '@/components/icons'
import { Avatar } from '@/components/ui'
import { SidebarArt } from './sidebar-art'
import styles from './shell.module.css'

function useSidebarData(initial: ShellData) {
  const [data, setData] = useState(initial)
  const [stale, setStale] = useState(false)
  useEffect(() => {
    setData(initial)
    setStale(false)
    let active = true
    let inFlight = false
    let disposed = false
    const markActive = () => { active = true }
    // Không tự gia hạn phiên của người dùng đã rời máy.
    async function update() {
      if (!active || inFlight || document.hidden) return
      inFlight = true
      active = false
      try {
        const next = await readShell()
        if (!disposed) {
          setData(next)
          setStale(false)
        }
      } catch {
        if (!disposed) setStale(true)
      } finally {
        inFlight = false
      }
    }
    const timer = window.setInterval(update, 30_000)
    window.addEventListener('pointerdown', markActive)
    window.addEventListener('keydown', markActive)
    window.addEventListener('scroll', markActive, { passive: true })
    return () => {
      disposed = true
      window.clearInterval(timer)
      window.removeEventListener('pointerdown', markActive)
      window.removeEventListener('keydown', markActive)
      window.removeEventListener('scroll', markActive)
    }
  }, [initial])
  return { data, stale }
}

function AccountMenu({ name, role, onNavigate }: { name: string, role: string, onNavigate: () => void }) {
  const ref = useRef<HTMLDetailsElement>(null)
  function close() {
    if (!ref.current) return
    ref.current.open = false
    ref.current.querySelector('summary')?.focus({ preventScroll: true })
  }
  function navigate() {
    close()
    onNavigate()
  }
  useEffect(() => {
    function closeOutside(event: Event) {
      const menu = ref.current
      if (menu?.open && !menu.contains(event.target as Node)) menu.open = false
    }
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    return () => {
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
    }
  }, [])

  return (
    <details ref={ref} className={styles.account} onKeyDown={event => {
      if (event.key === 'Escape' && event.currentTarget.open) {
        event.stopPropagation()
        close()
      }
    }}>
      <summary>
        <Avatar name={name} />
        <span className={styles.identity}><strong>{name}</strong><small>{role}</small></span>
        <ChevronDown16 />
      </summary>
      <div className={styles.menu} data-button-group>
        <Link href={routes.account} onNavigate={navigate}><User />Tài khoản</Link>
        <Link href={`${routes.account}#mat-khau`} onNavigate={navigate}><Lock />Đổi mật khẩu</Link>
        <form action={logoutAction} onSubmit={close}><button type="submit"><LogOut />Đăng xuất</button></form>
      </div>
    </details>
  )
}

function Brand({ children }: { children: ReactNode }) {
  return (
    <>
      <span className={styles.mark}><Logo /></span>
      <span className={styles.identity}><strong>Bàn biên tập</strong><small>{children}</small></span>
    </>
  )
}

type SidebarProps = {
  initial: ShellData
  groups: NavGroup[]
  home: string
  name: string
  role: string
}

export function Sidebar({ initial, groups, home, name, role }: SidebarProps) {
  const pathname = usePathname()
  const { data, stale } = useSidebarData(initial)
  const [expanded, setExpanded] = useState(false)
  const sidebar = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const closeMenu = useCallback(() => {
    if (!expanded) return
    setExpanded(false)
    toggle.current?.focus({ preventScroll: true })
  }, [expanded])
  useEffect(() => { setExpanded(false) }, [pathname])
  useEffect(() => {
    if (!expanded) return
    const desktop = window.matchMedia('(width >= 900px)')
    const collapse = () => setExpanded(false)
    function closeOutside(event: Event) {
      if (!sidebar.current?.contains(event.target as Node)) collapse()
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) closeMenu()
    }
    desktop.addEventListener('change', collapse)
    document.addEventListener('pointerdown', closeOutside)
    document.addEventListener('focusin', closeOutside)
    document.addEventListener('keydown', escape)
    return () => {
      desktop.removeEventListener('change', collapse)
      document.removeEventListener('pointerdown', closeOutside)
      document.removeEventListener('focusin', closeOutside)
      document.removeEventListener('keydown', escape)
    }
  }, [expanded, closeMenu])
  const live = data.status?.live && !stale && (pathname === home || pathname === routes.articles)
  return (
    <aside ref={sidebar} className={styles.sidebar} data-live={live}>
      <SidebarArt />
      <Link className={styles.brand} href={home}><Brand>{data.workspace}</Brand></Link>
      <button className={styles.toggle} type="button" ref={toggle} aria-expanded={expanded} aria-controls="sidebar-links"
        aria-label={expanded ? 'Đóng menu chính' : 'Mở menu chính'} onClick={() => setExpanded(!expanded)}>
        <Brand>{data.workspace}</Brand>
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <path d={expanded ? 'M5 5l14 14M5 19L19 5' : 'M3 6h18M3 12h18M3 18h18'} />
        </svg>
      </button>
      <div id="sidebar-links" className={styles.links} data-expanded={expanded}>
        <Nav groups={groups} onNavigate={closeMenu} errors={{ articles: data.articleErrors, deliveries: data.deliveryErrors }} />
        <div className={styles.bottom}>
          {data.status && (
            <div className={styles.status}>
              <strong>
                {!stale && <span className={data.status.live ? 'pulse-dot' : undefined} aria-hidden="true" />}
                {stale ? 'Chưa cập nhật được' : data.status.title}
              </strong>
              {data.status.detail}
            </div>
          )}
          <AccountMenu name={name} role={role} onNavigate={closeMenu} />
        </div>
      </div>
    </aside>
  )
}
