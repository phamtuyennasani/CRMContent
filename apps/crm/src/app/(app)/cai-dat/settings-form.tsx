'use client'

import { useEffect, useState, type ReactNode } from 'react'
import { Save } from '@/components/icons'
import { Button, Notice } from '@/components/ui'
import { SecurityDialog } from '@/components/settings/security-dialog'
import { number } from '@/components/settings/format'
import { saveSettings } from './actions'
import styles from './settings.module.css'

export function countChanges<T extends object>(saved: T, draft: T) {
  return (Object.keys(draft) as (keyof T)[]).filter(key => draft[key] !== saved[key]).length
}

function useLeaveWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return
    const message = 'Bạn có thay đổi chưa lưu. Rời trang và bỏ các thay đổi này?'
    function unload(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    function traverse(event: NavigateEvent) {
      if (event.navigationType === 'traverse' && event.cancelable && event.destination.sameDocument
        && !event.hashChange && !window.confirm(message)) event.preventDefault()
    }
    function click(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return
      const link = event.target instanceof Element && event.target.closest('a')
      if (!link || link.target === '_blank' || link.pathname === location.pathname || link.origin !== location.origin) return
      if (!window.confirm(message)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    function submit(event: SubmitEvent) {
      if (event.target instanceof HTMLFormElement && event.target.closest('aside') && !window.confirm(message)) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', unload)
    window.navigation?.addEventListener('navigate', traverse)
    document.addEventListener('click', click, true)
    document.addEventListener('submit', submit, true)
    return () => {
      window.removeEventListener('beforeunload', unload)
      window.navigation?.removeEventListener('navigate', traverse)
      document.removeEventListener('click', click, true)
      document.removeEventListener('submit', submit, true)
    }
  }, [dirty])
}

type Props = {
  children: ReactNode
  count: number
  change: Parameters<typeof saveSettings>[0]
  onUndo: () => void
  onDefaults?: () => void
  summary?: string | undefined
}

export function SettingsForm({ children, count, change, onDefaults, onUndo, summary }: Props) {
  const [confirming, setConfirming] = useState(false)
  const [error, setError] = useState('')
  useLeaveWarning(count > 0)

  return (
    <>
      <form method="post" className={styles.form} id={onDefaults ? 'runtime' : undefined}
        onChange={() => setError('')}
        onReset={event => {
          event.preventDefault()
          setError('')
          onDefaults?.()
        }}
        onSubmit={event => {
          event.preventDefault()
          if (count) setConfirming(true)
        }}>
        {children}
        {count > 0 && (
          <div className={styles.sticky}>
            {error && <Notice tone="error">{error}</Notice>}
            <div className={styles.bar}>
              <span role="status">{summary ?? `Có ${number(count)} thay đổi chưa lưu: rời trang sẽ hỏi lại trước.`}</span>
              <div className="ui-actions">
                <Button size={32} variant="ghost" onClick={() => {
                  setError('')
                  onUndo()
                }}>Hoàn tác</Button>
                <Button icon={<Save />} size={32} type="submit">Lưu thay đổi</Button>
              </div>
            </div>
          </div>
        )}
      </form>
      {confirming && (
        <SecurityDialog onClose={() => setConfirming(false)} onConfirm={async (password, confirmDeletion) => {
          const result = await saveSettings(change, password, confirmDeletion)
          if ('code' in result) setError(result.code === 'conflict' || result.code === 'invalid_input' ? result.error : '')
          return result
        }} />
      )}
    </>
  )
}
