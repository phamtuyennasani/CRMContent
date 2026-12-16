'use client'

import { useState } from 'react'
import { Eye } from '@/components/icons'
import { TextInput, type TextInputProps } from './fields'

export function PasswordInput(props: Omit<TextInputProps, 'type' | 'suffix'>) {
  const [visible, setVisible] = useState(false)
  const label = visible ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'
  return (
    <TextInput {...props} type={visible ? 'text' : 'password'} suffix={
      <button type="button" className="reveal" aria-pressed={visible} disabled={props.disabled}
        aria-label={label} title={label} onMouseDown={event => {
          if (event.currentTarget.previousElementSibling === document.activeElement) event.preventDefault()
        }} onClick={() => setVisible(!visible)}>
        <Eye />
      </button>
    } />
  )
}
