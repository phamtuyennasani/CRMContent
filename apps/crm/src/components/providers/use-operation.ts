'use client'

import { useState, useTransition } from 'react'

export type Result<T> = { value: T } | { error: string }

export function useOperation() {
  const [pending, start] = useTransition()
  const [error, setError] = useState('')
  function run<T>(action: () => Promise<Result<T>>, success: (value: T) => void) {
    setError('')
    start(async () => {
      try {
        const result = await action()
        if ('error' in result) setError(result.error)
        else success(result.value)
      } catch {
        setError('Không thể kết nối đến máy chủ. Vui lòng thử lại.')
      }
    })
  }
  return { pending, error, run, clear: () => setError('') }
}
