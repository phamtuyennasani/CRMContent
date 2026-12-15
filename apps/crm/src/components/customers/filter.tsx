'use client'

import Form from 'next/form'
import { useEffect, useRef } from 'react'
import { Search17 } from '@/components/icons'
import { Select, TextInput } from '@/components/ui'
import styles from './records.module.css'

type FilterProps = {
  placeholder: string
  search: string
  name: string
  value: string
  label: string
  options: { id: string, name: string }[]
}

export function Filter({ placeholder, search, name, value, label, options }: FilterProps) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const ref = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const form = ref.current
    if (form && !form.contains(document.activeElement)) form.reset()
    return () => clearTimeout(timer.current)
  }, [search, value])
  return (
    <Form action="" ref={ref} replace scroll={false} className={styles.filter} role="search" onSubmit={() => clearTimeout(timer.current)}>
      <TextInput name="q" icon={<Search17 />} type="search" aria-label={placeholder} placeholder={placeholder}
        maxLength={160} defaultValue={search} onChange={event => {
          const form = event.target.form
          clearTimeout(timer.current)
          timer.current = setTimeout(() => form?.requestSubmit(), 550)
        }} />
      {!!options.length && <Select key={value} aria-label={label} name={name} defaultValue={value} onChange={e => e.target.form?.requestSubmit()}>
        <option value="">{label}</option>
        {options.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </Select>}
    </Form>
  )
}
