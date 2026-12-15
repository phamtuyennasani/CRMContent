'use client'

import { useEffect, useTransition } from 'react'
import { useRouter } from 'next/navigation'

export function LiveUpdates({ active }: { active: boolean }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  useEffect(() => {
    if (!active || pending) return
    const timer = window.setInterval(() => {
      if (!document.hidden && !document.querySelector('dialog[open]')) start(() => router.refresh())
    }, 6000)
    return () => clearInterval(timer)
  }, [active, pending, router])
  return null
}
