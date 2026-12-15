'use client'

import { useState, type ReactNode } from 'react'
import type { RuntimeView } from '@crm/core'
import { Field, TextInput } from '@/components/ui'
import { number } from '@/components/settings/format'
import styles from './settings.module.css'

export function editable<T extends object>(values: T) {
  return Object.fromEntries(Object.entries(values).map(([key, value]) =>
    [key, typeof value === 'boolean' ? value : String(value ?? '')]
  )) as { [K in keyof T]: T[K] extends boolean ? boolean : string }
}

type Props = {
  name: keyof RuntimeView['limits']
  label: string
  unit: string
  view: RuntimeView
  value: string
  onChange: (value: string) => void
  hint?: ReactNode
  action?: ReactNode
  disabled?: boolean | undefined
}

export function IntegerField({ name, label, unit, view, value, onChange, hint, action, disabled }: Props) {
  const [focused, setFocused] = useState(false)
  const { min, max } = view.limits[name]
  const saved = { ...view.operations, ...view.retention }[name]
  const fallback = { ...view.defaults.operations, ...view.defaults.retention }[name]
  const limits = `Từ ${number(min)} đến ${number(max)} · Mặc định ${number(fallback)}`
  const valid = /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
  return (
    <Field label={label} action={action} className={value === String(saved) ? '' : styles.changed}
      hint={focused ? limits : hint} error={!valid && `Nhập số nguyên từ ${number(min)} đến ${number(max)}.`}>
      <TextInput name={name} inputMode="numeric" required disabled={disabled && valid} title={limits}
        value={focused || !valid ? value : number(Number(value))} suffix={unit}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onChange={event => {
          const raw = event.target.value.trim()
          const text = /^\d{1,3}(?:\.\d{3})+$/.test(raw) ? raw.replaceAll('.', '') : raw
          onChange(/^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text)
        }}
        ref={input => { input?.setCustomValidity(valid ? '' : `Nhập số nguyên từ ${number(min)} đến ${number(max)}.`) }} />
    </Field>
  )
}
