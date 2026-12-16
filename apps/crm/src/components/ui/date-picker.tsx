'use client'

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { DayPicker, type DateRange, type Matcher } from 'react-day-picker'
import { vi } from 'react-day-picker/locale'
import 'react-day-picker/style.css'
import { Calendar, X } from '@/components/icons'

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

/** Nút mở lịch, ô ẩn gửi form và khung lịch đặt cố định theo vị trí nút (không bị cắt trong hộp thoại hay thẻ). */
function Popover({ id, label, empty, disabled, invalid, described, ariaLabel, onClear, children, open, setOpen }: {
  id?: string, label: string, empty: boolean, disabled?: boolean, invalid?: Common['aria-invalid'], described?: string, ariaLabel?: string,
  onClear?: () => void, children: ReactNode, open: boolean, setOpen: (open: boolean) => void,
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<{ top: number, left: number } | null>(null)

  useLayoutEffect(() => {
    if (!open) return
    const update = () => {
      const box = trigger.current!.getBoundingClientRect()
      const width = panel.current?.offsetWidth ?? 320
      const height = panel.current?.offsetHeight ?? 360
      const below = box.bottom + 6 + height <= window.innerHeight || box.top < height + 6
      setPlace({
        top: below ? box.bottom + 6 : box.top - height - 6,
        left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)),
      })
    }
    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => { window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true) }
  }, [open])

  useEffect(() => {
    if (!open) return
    const away = (event: PointerEvent) => {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    return () => document.removeEventListener('pointerdown', away)
  }, [open, setOpen])

  return <>
    <span className={`control date-control ${disabled ? 'is-disabled' : ''}`}>
      <button ref={trigger} type="button" id={id} className={empty ? 'date-trigger is-empty' : 'date-trigger'} disabled={disabled}
        aria-haspopup="dialog" aria-expanded={open} aria-invalid={invalid} aria-describedby={described} aria-label={ariaLabel}
        onClick={() => setOpen(!open)}
        onKeyDown={event => { if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); setOpen(false) } }}>
        <Calendar />
        <span>{label}</span>
      </button>
      {onClear && !empty && !disabled && <button type="button" className="date-clear" aria-label="Xóa ngày" onClick={onClear}><X /></button>}
    </span>
    {open && <div ref={panel} className="date-panel" role="dialog" aria-label="Chọn ngày"
      style={place ? { top: place.top, left: place.left } : { visibility: 'hidden' }}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        // Không để Esc đóng luôn hộp thoại chứa ô ngày.
        event.preventDefault(); event.stopPropagation(); setOpen(false); trigger.current?.focus()
      }}>
      {children}
    </div>}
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
  const [open, setOpen] = useState(false)
  const current = value ?? internal
  const date = parse(current)
  const clock = timeOf(current) || '09:00'
  const set = (next: string) => { if (value === undefined) setInternal(next); onChange?.(next) }
  const compose = (day: Date | undefined, at = clock) => !day ? '' : time ? `${iso(day)}T${at}` : format === 'vn' ? vn(day) : iso(day)

  return <span className="date-field">
    <Popover id={id} open={open} setOpen={setOpen} disabled={disabled} empty={!date} invalid={aria['aria-invalid']}
      described={aria['aria-describedby']} ariaLabel={aria['aria-label']}
      label={date ? vn(date) + (time ? ' · ' + clock : '') : placeholder ?? (time ? 'Chọn ngày giờ' : 'Chọn ngày')}
      onClear={required ? undefined : () => set('')}>
      <DayPicker mode="single" locale={vi} selected={date} defaultMonth={date ?? min} disabled={limits(min, max)}
        captionLayout="dropdown" startMonth={new Date(2020, 0)} endMonth={new Date(new Date().getFullYear() + 2, 11)}
        onSelect={day => { set(compose(day)); if (!time && day) setOpen(false) }} />
      {time && <div className="date-time">
        <label>Giờ <input type="time" value={clock} step={300} onChange={event => set(compose(date ?? new Date(), event.target.value || clock))} /></label>
        <button type="button" className="btn btn-p btn-32" onClick={() => setOpen(false)}>Xong</button>
      </div>}
    </Popover>
    {required
      ? <input className="select-required" tabIndex={-1} aria-hidden="true" name={name} required value={current} disabled={disabled} onChange={() => undefined} />
      : <input type="hidden" name={name} value={current} disabled={disabled} />}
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
  const [open, setOpen] = useState(false)
  const [clicks, setClicks] = useState(0)
  const current = value ?? internal
  const range: DateRange | undefined = parse(current.from) ? { from: parse(current.from), to: parse(current.to) } : undefined
  const write = (date?: Date) => !date ? '' : format === 'vn' ? vn(date) : iso(date)
  const set = (next: { from: string, to: string }) => { if (value === undefined) setInternal(next); onChange?.(next) }
  const label = range?.from ? `${vn(range.from)} – ${range.to ? vn(range.to) : '…'}` : placeholder ?? 'Chọn khoảng ngày'

  return <span className="date-field">
    <Popover id={id} open={open} setOpen={next => { setOpen(next); setClicks(0) }} disabled={disabled} empty={!range?.from}
      invalid={aria['aria-invalid']} described={aria['aria-describedby']} ariaLabel={aria['aria-label']} label={label}
      onClear={required ? undefined : () => set({ from: '', to: '' })}>
      <DayPicker mode="range" locale={vi} selected={range} numberOfMonths={2} defaultMonth={range?.from ?? min}
        disabled={limits(min, max)} resetOnSelect
        onSelect={(next, day) => {
          // Lần bấm đầu chọn ngày bắt đầu, lần thứ hai chọn ngày kết thúc rồi đóng.
          const count = clicks + 1
          const from = count === 1 ? day : next?.from ?? day
          const to = count === 1 ? undefined : next?.to ?? next?.from ?? day
          set({ from: write(from), to: write(to) })
          setClicks(count === 1 ? 1 : 0)
          if (count > 1) setOpen(false)
        }} />
      <div className="date-time">
        <span>{range?.from && !range.to ? 'Chọn ngày kết thúc' : 'Chọn ngày bắt đầu và ngày kết thúc'}</span>
        <button type="button" className="btn btn-s btn-32" onClick={() => setOpen(false)}>Xong</button>
      </div>
    </Popover>
    {names.map((name, index) => {
      const field = index === 0 ? current.from : current.to
      return required
        ? <input key={name} className="select-required" tabIndex={-1} aria-hidden="true" name={name} required value={field} disabled={disabled} onChange={() => undefined} />
        : <input key={name} type="hidden" name={name} value={field} disabled={disabled} />
    })}
  </span>
}
