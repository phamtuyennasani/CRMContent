'use client'

import Form from 'next/form'
import { useEffect, useRef, useState } from 'react'
import { Search } from '@/components/icons'
import { TextInput } from '@/components/ui'

export function DashboardSearch({ company }: { company: boolean }) {
  const form = useRef<HTMLFormElement>(null)
  const [modifier, setModifier] = useState('Ctrl')
  useEffect(() => {
    if (/Mac|iPhone|iPad/.test(navigator.platform)) setModifier('⌘')
    function focus(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        form.current?.querySelector('input')?.focus()
      }
    }
    window.addEventListener('keydown', focus)
    return () => window.removeEventListener('keydown', focus)
  }, [])
  const label = company ? 'Tìm bài, website, khách hàng' : 'Tìm bài, website'
  return <Form ref={form} action="/bai-viet" role="search">
    <TextInput type="search" name="q" icon={<Search />} placeholder="Tìm bài viết…" aria-label={label} suffix={<kbd>{modifier} K</kbd>} />
  </Form>
}
