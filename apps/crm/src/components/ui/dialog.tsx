'use client'

import { useId, useLayoutEffect, useRef, type ReactNode } from 'react'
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
  const pressedOutside = useRef(false)
  const heading = useId()
  // Đóng trước khi React gỡ dialog để trình duyệt trả focus về nút đã mở nó.
  useLayoutEffect(() => {
    const dialog = ref.current!
    if (open) dialog.showModal()
    return () => dialog.close()
  }, [open])

  return (
    <dialog ref={ref} aria-labelledby={heading} className={drawer ? 'overlay drawer' : 'overlay'}
      style={{ width }} onCancel={event => {
        event.stopPropagation()
        event.preventDefault()
        if (dismissible) onClose()
      }} onPointerDown={event => {
        pressedOutside.current = event.target === event.currentTarget
      }} onClick={event => {
        if (dismissible && pressedOutside.current && event.target === event.currentTarget) onClose()
        pressedOutside.current = false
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

export function ActionDialog({ name, subject, icon, subtitle, children, remove, feedback, onClose, dismissible }: {
  name: string, subject: string, icon: ReactNode, subtitle: ReactNode, children: ReactNode,
  remove: ReactNode, feedback?: ReactNode, onClose: () => void, dismissible?: boolean
}) {
  return <Dialog open width={376} onClose={onClose} dismissible={dismissible} title={
    <span className="action-heading">
      <span className="action-icon">{icon}</span>
      <span><span className="visually-hidden">Thao tác với {subject} </span>
        <span className="action-name" title={name}>{name}</span>
        <small>{subtitle}</small>
      </span>
    </span>
  }>
    <div className="action-list">
      {children}
      <div className="action-delete">{remove}</div>
    </div>
    {feedback}
  </Dialog>
}
