'use client'

import { useEffect, useTransition } from 'react'
import { useRouter } from 'next/navigation'

export function LiveStatus() {
  const router = useRouter()
  const [refreshing, start] = useTransition()
  useEffect(() => {
    function refresh() {
      if (!document.hidden && !refreshing) start(() => router.refresh())
    }
    const timer = window.setInterval(refresh, 5000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [router, refreshing])
  return <span className="live-label"><span className="pulse-dot" />Trực tiếp · cập nhật mỗi 5 giây</span>
}
