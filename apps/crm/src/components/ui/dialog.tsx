'use client'

import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from '@/components/icons'
import { Button } from './button'

export type DialogProps = {
  open: boolean
  onClose: () => void
  title: ReactNode
  children: ReactNode
  actions?: ReactNode
  dismissible?: boolean
  width?: number
}

function Overlay({ open, title, children, onClose, actions, dismissible = true, width, drawer }: DialogProps & { drawer: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const dialog = ref.current!
    if (open) dialog.showModal()
    return () => dialog.close()
  }, [open])

  return (
    <dialog ref={ref} aria-labelledby={heading} className={drawer ? 'overlay drawer' : 'overlay'}
      style={{ width }} onCancel={event => {
        event.preventDefault()
        if (dismissible) onClose()
      }} onClick={event => {
        if (dismissible && event.target === event.currentTarget) onClose()
      }}>
      <div className="overlay-inner">
        <header>
          <h2 id={heading}>{title}</h2>
          {dismissible && <Button variant="ghost" icon={<X />} aria-label="Đóng" onClick={onClose} />}
        </header>
        <div className="overlay-content">{children}</div>
        {actions && <footer className="ui-actions">{actions}</footer>}
      </div>
    </dialog>
  )
}

export function Dialog(props: DialogProps) {
  return <Overlay {...props} drawer={false} />
}

export function Drawer(props: DialogProps) {
  return <Overlay {...props} drawer />
}
