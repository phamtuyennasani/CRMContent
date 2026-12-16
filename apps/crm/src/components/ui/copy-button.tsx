'use client'

import { useEffect, useState } from 'react'
import { Check16, Copy } from '@/components/icons'
import { Button } from './button'

export function CopyButton({ value, size = 32 }: { value: string, size?: 32 | 40 }) {
  const [result, setResult] = useState<{ value: string, success: boolean }>()
  const current = result?.value === value ? result : undefined
  useEffect(() => {
    if (!result) return
    const timer = window.setTimeout(() => setResult(undefined), result.success ? 3000 : 6000)
    return () => window.clearTimeout(timer)
  }, [result])

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setResult({ value, success: true })
    } catch {
      setResult({ value, success: false })
    }
  }

  return <>
    <Button variant="secondary" size={size} className="copy-button" icon={current?.success ? <Check16 /> : <Copy />} onClick={copy}>
      <span aria-live="polite">{current?.success ? 'Đã sao chép' : 'Sao chép'}</span>
    </Button>
    {current && !current.success && <span className="copy-error" role="alert">Không sao chép được. Hãy chọn nội dung và sao chép thủ công.</span>}
  </>
}
