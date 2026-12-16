'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

/*
 * CRM chạy như một trang SPA: chuyển trang không tải lại toàn bộ, có thanh tiến trình
 * trên đầu khi đang chờ máy chủ và nội dung mới hiện ra mượt.
 */

const startEvent = 'crm:navigation-start'

function sameLocation(href: string) {
  const target = new URL(href, location.href)
  return target.origin === location.origin && target.pathname === location.pathname && target.search === location.search
}

/** Báo bắt đầu chuyển trang (dùng cho router.push/replace trong code). */
export function startNavigation(href: string) {
  if (!sameLocation(href)) window.dispatchEvent(new Event(startEvent))
}

/** useRouter có báo thanh tiến trình. Dùng thay cho useRouter của next/navigation. */
export function useAppRouter() {
  const router = useRouter()
  return useMemo(() => ({
    ...router,
    push: (href: string, options?: Parameters<typeof router.push>[1]) => { startNavigation(href); router.push(href, options) },
    replace: (href: string, options?: Parameters<typeof router.replace>[1]) => { startNavigation(href); router.replace(href, options) },
  }), [router])
}

function internalLink(event: MouseEvent) {
  // Không xét defaultPrevented: Link của Next luôn chặn mặc định để tự chuyển trang phía client.
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null
  const link = (event.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
  if (!link || link.target && link.target !== '_self' || link.hasAttribute('download')) return null
  const url = new URL(link.href, location.href)
  if (url.origin !== location.origin || url.pathname.startsWith('/v1') || url.pathname.startsWith('/api')) return null
  return url.href
}

type Phase = 'idle' | 'running' | 'done'

/** Thanh tiến trình mảnh trên đầu trang. Chỉ hiện nếu chờ quá 120 ms để chuyển trang nhanh không bị nháy. */
export function NavigationProgress() {
  const pathname = usePathname()
  const search = useSearchParams().toString()
  const [phase, setPhase] = useState<Phase>('idle')
  const timers = useRef<number[]>([])
  const pending = useRef(false)

  useEffect(() => {
    const clear = () => { timers.current.forEach(clearTimeout); timers.current = [] }
    function start() {
      clear()
      pending.current = true
      timers.current.push(window.setTimeout(() => { if (pending.current) setPhase('running') }, 120))
      // Máy chủ không trả lời: không để thanh chạy mãi.
      timers.current.push(window.setTimeout(() => { pending.current = false; setPhase('idle') }, 15_000))
    }
    function click(event: MouseEvent) {
      const href = internalLink(event)
      if (href && !sameLocation(href)) start()
    }
    function submit(event: SubmitEvent) {
      const form = event.target as HTMLFormElement
      // Chỉ form tìm kiếm/lọc (GET) mới chuyển trang. Form lưu dữ liệu tự hiện trạng thái trên nút.
      if ((form.getAttribute('method') ?? 'get').toLowerCase() !== 'get' || form.getAttribute('action') === null) return
      const url = new URL(form.action, location.href)
      const data = new FormData(form, event.submitter)
      url.search = new URLSearchParams([...data].filter((entry): entry is [string, string] => typeof entry[1] === 'string')).toString()
      if (!sameLocation(url.href)) start()
    }
    window.addEventListener(startEvent, start)
    document.addEventListener('click', click)
    document.addEventListener('submit', submit)
    return () => {
      clear()
      window.removeEventListener(startEvent, start)
      document.removeEventListener('click', click)
      document.removeEventListener('submit', submit)
    }
  }, [])

  useEffect(() => {
    if (!pending.current) return
    pending.current = false
    timers.current.forEach(clearTimeout)
    timers.current = []
    setPhase(current => current === 'running' ? 'done' : 'idle')
    const timer = window.setTimeout(() => setPhase('idle'), 400)
    return () => clearTimeout(timer)
  }, [pathname, search])

  return <div className="nav-progress" data-phase={phase} aria-hidden="true" />
}

/** Nội dung trang mới trượt nhẹ lên khi đổi trang (không chạy khi chỉ đổi bộ lọc). */
export function PageTransition({ children, className }: { children: ReactNode, className?: string }) {
  const pathname = usePathname()
  const ref = useRef<HTMLDivElement>(null)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; return }
    const element = ref.current
    if (!element || !element.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    element.animate([{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none' }],
      { duration: 240, easing: 'cubic-bezier(.2, .7, .2, 1)' })
  }, [pathname])
  return <div ref={ref} className={className}>{children}</div>
}
