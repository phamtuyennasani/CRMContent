'use client'

import { Fragment, useRef } from 'react'
import styles from '@/styles/login.module.css'

export const emptyDigits = (): string[] => Array(8).fill('')

export function OtpDigits({ digits, onChange, readOnly }: {
  digits: string[]
  onChange: (next: string[]) => void
  readOnly: boolean
}) {
  const inputs = useRef<Array<HTMLInputElement | null>>([])
  function focus(index: number) {
    inputs.current[index]?.focus()
    inputs.current[index]?.select()
  }

  function insert(index: number, text: string) {
    if (readOnly) return
    const incoming = text.replace(/\D/g, '').slice(0, 8)
    if (text && !incoming) return
    const start = incoming.length === 8 ? 0 : index
    const next = [...digits]
    if (!incoming) next[start] = ''
    else next.splice(start, incoming.length, ...incoming)
    onChange(next.slice(0, 8))
    if (incoming) focus(Math.min(start + incoming.length, 7))
  }

  return (
    <div className={styles.digits} role="group" aria-label="Mã OTP 8 chữ số">
      <input type="hidden" name="code" value={digits.join('')} />
      {digits.map((value, index) => (
        <Fragment key={index}>
          {index === 4 && <span aria-hidden="true" />}
          <input ref={input => { inputs.current[index] = input }} aria-label={`Chữ số ${index + 1}`}
            type="text" inputMode="numeric" autoComplete={index === 0 ? 'one-time-code' : 'off'}
            autoFocus={index === 0} readOnly={readOnly} value={value} data-filled={!!value}
            onFocus={event => event.currentTarget.select()}
            onClick={event => event.currentTarget.select()}
            onPaste={event => {
              event.preventDefault()
              insert(index, event.clipboardData.getData('text'))
            }}
            onChange={event => insert(index, event.currentTarget.value)}
            onKeyDown={event => {
              if (readOnly) return
              if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                event.preventDefault()
                focus(index + (event.key === 'ArrowLeft' ? -1 : 1))
              }
              if (event.key === 'Backspace') {
                event.preventDefault()
                const previous = Math.max(0, index - 1)
                insert(value ? index : previous, '')
                focus(previous)
              }
            }} />
        </Fragment>
      ))}
    </div>
  )
}
