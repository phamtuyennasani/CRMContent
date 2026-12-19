'use client'

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { DayPicker, type Matcher } from 'react-day-picker'
import { vi } from 'react-day-picker/locale'
import 'react-day-picker/style.css'
import { Calendar, Check16, X } from '@/components/icons'
import { focusInvalidControl } from './validation'

/**
 * Chọn ngày (react-day-picker) thay cho <input type="date">. Giá trị gửi kèm form qua ô ẩn:
 * ngày dạng yyyy-mm-dd (hoặc dd/mm/yyyy với format="vn"), ngày giờ dạng yyyy-mm-ddTHH:mm.
 */

const pad = (n: number) => String(n).padStart(2, '0')
const iso = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
const vn = (date: Date) => `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`

function parse(value: string | null | undefined): Date | undefined {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? '') ?? null
  const swapped = match ? null : /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(value ?? '')
  const [y, m, d] = match ? [match[1], match[2], match[3]] : swapped ? [swapped[3], swapped[2], swapped[1]] : []
  if (!y) return undefined
  const date = new Date(Number(y), Number(m) - 1, Number(d))
  return Number.isNaN(date.getTime()) ? undefined : date
}
const timeOf = (value: string | null | undefined) => /T(\d{2}:\d{2})/.exec(value ?? '')?.[1] ?? ''

type Common = {
  id?: string
  required?: boolean
  disabled?: boolean
  placeholder?: string
  /** Không cho chọn trước ngày này. */
  min?: Date
  max?: Date
  'aria-invalid'?: boolean | 'true' | 'false'
  'aria-describedby'?: string
  'aria-label'?: string
}

/** Lịch luôn nằm trong khung nhìn, kể cả khi được mở từ drawer hoặc trang đã cuộn. */
function Popover({ id, label, empty, disabled, required, values, invalid, described, ariaLabel, onClear, children }: {
  id?: string, label: string, empty: boolean, disabled?: boolean, required?: boolean, values: [string | undefined, string][],
  invalid?: Common['aria-invalid'], described?: string, ariaLabel?: string, onClear: () => void,
  children: (close: () => void, compact: boolean) => ReactNode,
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [compact, setCompact] = useState(false)
  const [missing, setMissing] = useState(false)
  const errorId = useId()
  const error = !disabled && required && missing && values.some(([, value]) => !value)
  const close = () => {
    setOpen(false)
    trigger.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    if (!open) return
    const button = trigger.current!
    const calendar = panel.current!
    const update = () => {
      const box = button.getBoundingClientRect()
      const viewport = window.visualViewport
      const width = viewport?.width ?? window.innerWidth
      const height = viewport?.height ?? window.innerHeight
      const left = viewport?.offsetLeft ?? 0
      const top = viewport?.offsetTop ?? 0
      setCompact(width < 700)
      calendar.style.maxHeight = Math.max(0, height - 16) + 'px'
      const above = box.top - calendar.offsetHeight - 6
      const below = box.bottom + 6
      const y = below + calendar.offsetHeight > top + height - 8 && above >= top + 8 ? above : below
      calendar.style.top = Math.max(top + 8, Math.min(y, top + height - calendar.offsetHeight - 8)) + 'px'
      const x = width < 480 ? left + (width - calendar.offsetWidth) / 2 : box.left
      calendar.style.left = Math.max(left + 8, Math.min(x, left + width - calendar.offsetWidth - 8)) + 'px'
    }
    update()
    const resize = new ResizeObserver(update)
    resize.observe(calendar)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    window.visualViewport?.addEventListener('resize', update)
    window.visualViewport?.addEventListener('scroll', update)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      window.visualViewport?.removeEventListener('resize', update)
      window.visualViewport?.removeEventListener('scroll', update)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const away = (event: Event) => {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('focusin', away)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('focusin', away)
    }
  }, [open])

  return <>
    <span className={`control date-control ${disabled ? 'is-disabled' : ''}`}>
      <button ref={trigger} type="button" id={id} className={empty ? 'date-trigger is-empty' : 'date-trigger'} disabled={disabled}
        aria-haspopup="dialog" aria-expanded={open} aria-invalid={error || invalid} aria-describedby={error ? errorId : described} aria-label={ariaLabel}
        onClick={() => setOpen(!open)}
        onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close() } }}>
        <Calendar />
        <span>{label}</span>
      </button>
      {!required && !empty && !disabled && <button type="button" className="date-clear" aria-label="Xóa ngày" onClick={() => { onClear(); close() }}><X /></button>}
    </span>
    {open && <div ref={panel} className="date-panel" role="dialog" aria-label="Chọn ngày"
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        close()
      }}>
      {children(close, compact)}
    </div>}
    {values.map(([name, value], index) => required
      ? <input key={index} className="select-required" tabIndex={-1} aria-hidden="true" name={name} required value={value} disabled={disabled}
        onChange={() => undefined} onFocus={() => trigger.current?.focus()} onInvalid={event => {
          setMissing(true)
          focusInvalidControl(event, () => trigger.current?.focus())
        }} />
      : <input key={index} type="hidden" name={name} value={value} disabled={disabled} />)}
    {error && <span id={errorId} role="alert" className="field-error">{values.length > 1 ? 'Chọn ngày bắt đầu và ngày kết thúc.' : 'Vui lòng chọn ngày.'}</span>}
  </>
}

function limits(min?: Date, max?: Date): Matcher[] {
  return [...(min ? [{ before: min }] : []), ...(max ? [{ after: max }] : [])]
}

export type DatePickerProps = Common & {
  name?: string
  value?: string
  defaultValue?: string | null
  onChange?: (value: string) => void
  /** Chọn cả giờ: giá trị yyyy-mm-ddTHH:mm. */
  time?: boolean
  format?: 'iso' | 'vn'
}

export function DatePicker({
  id, name, value, defaultValue, onChange, time = false, format = 'iso', required, disabled, placeholder, min, max, ...aria
}: DatePickerProps) {
  const [internal, setInternal] = useState(defaultValue ?? '')
  const current = value ?? internal
  const date = parse(current)
  const clock = timeOf(current) || '09:00'
  const set = (next: string) => { if (value === undefined) setInternal(next); onChange?.(next) }
  const compose = (day: Date | undefined, at = clock) => !day ? '' : time ? `${iso(day)}T${at}` : format === 'vn' ? vn(day) : iso(day)

  return <span className="date-field">
    <Popover id={id} values={[[name, current]]} required={required} disabled={disabled} empty={!date} invalid={aria['aria-invalid']}
      described={aria['aria-describedby']} ariaLabel={aria['aria-label']}
      label={date ? vn(date) + (time ? ' · ' + clock : '') : placeholder ?? (time ? 'Chọn ngày giờ' : 'Chọn ngày')}
      onClear={() => set('')}>
      {close => <>
        <DayPicker mode="single" locale={vi} selected={date} defaultMonth={date ?? min} disabled={limits(min, max)} autoFocus
          captionLayout="dropdown" startMonth={new Date(2020, 0)} endMonth={new Date(new Date().getFullYear() + 2, 11)}
          onSelect={(_, day) => { set(compose(day)); if (!time) close() }} />
        {time && <div className="date-time">
          <label>Giờ <input type="time" value={clock} step={300} onChange={event => set(compose(date ?? new Date(), event.target.value || clock))} /></label>
          <button type="button" className="btn btn-p btn-32" onClick={close}><Check16 />Xong</button>
        </div>}
      </>}
    </Popover>
  </span>
}

export type DateRangePickerProps = Common & {
  /** Tên hai ô gửi form: từ ngày, đến ngày. */
  names: [string, string]
  defaultValue?: { from?: string | null, to?: string | null }
  value?: { from: string, to: string }
  onChange?: (value: { from: string, to: string }) => void
  format?: 'iso' | 'vn'
}

export function DateRangePicker({
  id, names, defaultValue, value, onChange, format = 'iso', required, disabled, placeholder, min, max, ...aria
}: DateRangePickerProps) {
  const [internal, setInternal] = useState({ from: defaultValue?.from ?? '', to: defaultValue?.to ?? '' })
  const current = value ?? internal
  const from = parse(current.from)
  const to = parse(current.to)
  const write = (day: Date) => format === 'vn' ? vn(day) : iso(day)
  const set = (next: { from: string, to: string }) => { if (value === undefined) setInternal(next); onChange?.(next) }
  const label = from || to ? `${from ? vn(from) : '…'} – ${to ? vn(to) : '…'}` : placeholder ?? 'Chọn khoảng ngày'
  return <span className="date-field">
    <Popover id={id} values={[[names[0], current.from], [names[1], current.to]]} required={required}
      disabled={disabled} empty={!from && !to} invalid={aria['aria-invalid']} described={aria['aria-describedby']}
      ariaLabel={aria['aria-label']} label={label} onClear={() => set({ from: '', to: '' })}>
      {(close, compact) => <>
        <DayPicker mode="range" locale={vi} selected={from ? { from, to } : undefined} autoFocus
          numberOfMonths={compact ? 1 : 2} defaultMonth={from ?? to ?? min} disabled={limits(min, max)} resetOnSelect
          onSelect={(_, day) => {
            if (!from || to) return set({ from: write(day), to: '' })
            const [start, end] = day < from ? [day, from] : [from, day]
            set({ from: write(start), to: write(end) })
            close()
          }} />
        <div className="date-time">
          <span role="status">{from && !to ? 'Chọn ngày kết thúc' : 'Chọn ngày bắt đầu và ngày kết thúc'}</span>
          <button type="button" className="btn btn-s btn-32" onClick={close}><Check16 />Xong</button>
        </div>
      </>}
    </Popover>
  </span>
}
