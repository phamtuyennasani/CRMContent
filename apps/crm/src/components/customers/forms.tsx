'use client'

import {
  createContext, useContext, useEffect, useId, useRef, useState, useTransition, type ComponentProps, type ReactNode, type SubmitEvent,
} from 'react'
import { Button, Dialog, Drawer, Notice, TextInput, type ButtonProps } from '@/components/ui'
import { date, day, number, parseDay } from './format'
import styles from './forms.module.css'

export type Result = { error?: string, message?: string, secret?: string, models?: string[] }
export type Mutation = (data: FormData) => Promise<Result>
// Lỗi theo tên ô nhập (thuộc tính name), hiện ngay dưới ô.
export type FieldErrors = Record<string, string>
export type MutationOptions = {
  // Kiểm tra ở trình duyệt trước khi gửi. Được phép chuẩn hóa dữ liệu trong FormData. Trả về lỗi theo tên ô, rỗng là hợp lệ.
  prepare?: (data: FormData) => FieldErrors
  // Lỗi máy chủ thuộc ô nào (nếu có), để hiện dưới đúng ô thay vì ở đầu form.
  fieldOf?: (message: string) => string | undefined
}

// Giữ nguyên nội dung ô nhập khi máy chủ báo lỗi. Không trả mật khẩu hay API key về HTML.
export function useMutation(action: Mutation, onSuccess?: (result: Result) => void, options: MutationOptions = {}) {
  const [pending, start] = useTransition()
  const [result, setResult] = useState<Result>({})
  const [errors, setErrors] = useState<FieldErrors>({})
  // Tăng mỗi lần gửi không thành công để form đưa con trỏ về ô lỗi đầu tiên.
  const [attempt, setAttempt] = useState(0)
  const { prepare, fieldOf } = options
  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = event.currentTarget
    const data = new FormData(form)
    const invalid = prepare?.(data) ?? {}
    setResult({})
    setErrors(invalid)
    if (Object.keys(invalid).length) {
      setAttempt(count => count + 1)
      return
    }
    start(async () => {
      const next = await action(data)
      const field = next.error ? fieldOf?.(next.error) : undefined
      if (next.error && field && form.querySelector(`[name="${field}"]`)) {
        setResult({})
        setErrors({ [field]: next.error })
      } else {
        setResult(next)
      }
      if (next.error) setAttempt(count => count + 1)
      else onSuccess?.(next)
    })
  }
  function clear(name: string) {
    setErrors(current => {
      if (!(name in current)) return current
      const rest = { ...current }
      delete rest[name]
      return rest
    })
  }
  return { pending, result, errors, attempt, submit, clear }
}

export function Feedback({ result }: { result: Result }) {
  const error = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (result.error) error.current?.focus()
  }, [result])
  if (result.error) return <div tabIndex={-1} ref={error}><Notice tone="error">{result.error}</Notice></div>
  return result.message ? <Notice>{result.message}</Notice> : null
}

// Lỗi theo ô của form đang mở, để Field ở bất kỳ tầng nào đọc được mà không phải truyền qua props.
const Errors = createContext<FieldErrors>({})
export const useFieldErrors = () => useContext(Errors)

type OverlayFormProps = MutationOptions & {
  title: string
  save: string
  action: Mutation
  onClose: () => void
  children: ReactNode
  drawer?: boolean
  danger?: boolean
  extra?: ReactNode
}

// Có `prepare` thì form tắt kiểm tra có sẵn của trình duyệt (noValidate) và tự hiện lỗi tiếng Việt dưới từng ô.
export function OverlayForm({ title, save, action, onClose, children, drawer, danger, extra, prepare, fieldOf }: OverlayFormProps) {
  const id = useId()
  const form = useRef<HTMLFormElement>(null)
  const { pending, result, errors, attempt, submit, clear } = useMutation(action, () => onClose(), { prepare, fieldOf })
  const Overlay = drawer ? Drawer : Dialog
  useEffect(() => {
    if (attempt) form.current?.querySelector<HTMLElement>('[aria-invalid=true]')?.focus()
  }, [attempt])
  return (
    <Overlay open title={title} width={drawer ? 540 : 460} onClose={onClose} dismissible={!pending} actions={<>
      {extra && <div className={styles.extra}>{extra}</div>}
      <Button variant="secondary" disabled={pending} onClick={onClose}>Hủy</Button>
      <Button type="submit" form={id} variant={danger ? 'danger' : 'primary'} loading={pending}>{save}</Button>
    </>}>
      <Errors value={errors}>
        <form className={styles.form} id={id} ref={form} noValidate={!!prepare} onSubmit={submit}
          onInput={event => {
            const name = (event.target as HTMLInputElement).name
            if (name) clear(name)
          }}>
          {children}
          <Feedback result={result} />
        </form>
      </Errors>
    </Overlay>
  )
}

export function Confirm({ title, action, children, label, danger = true, ...button }: {
  title: string, action: Mutation, children: ReactNode, label: string, danger?: boolean
} & Omit<ButtonProps, 'children'>) {
  const [open, setOpen] = useState(false)
  return <>
    <Button size={32} variant={danger ? 'danger' : 'secondary'} {...button} onClick={() => setOpen(true)}>{label}</Button>
    {open && <OverlayForm title={title} action={action} save={label} danger={danger} onClose={() => setOpen(false)}>
      {children}
    </OverlayForm>}
  </>
}

// Props mà Field gắn thêm cho ô nhập: id, required, aria-invalid, aria-describedby.
type FieldInput = Pick<ComponentProps<'input'>, 'id' | 'required' | 'aria-invalid' | 'aria-describedby'> & { name: string }

export function IntegerInput({ value, suffix, ...props }: FieldInput & { value?: number | null, suffix?: string }) {
  return <TextInput {...props} defaultValue={value == null ? '' : number(value)} inputMode="numeric"
    pattern="[0-9]+|[0-9]{1,3}([.][0-9]{3})+" title="Nhập số nguyên, có thể dùng dấu chấm để tách hàng nghìn."
    onBlur={event => {
      const input = event.currentTarget
      if (input.value && input.validity.valid) input.value = number(input.value.replaceAll('.', ''))
    }} suffix={suffix && <span className="muted">{suffix}</span>} />
}

// Ngày nhập tay dạng dd/mm/yyyy. Form đổi sang yyyy-mm-dd trước khi gửi (xem validation.ts).
export function DateInput({ value, ...props }: FieldInput & { value?: Date | null }) {
  return <TextInput {...props} defaultValue={value ? date(value) : ''} inputMode="numeric" autoComplete="off" maxLength={10}
    placeholder="dd/mm/yyyy" onBlur={event => {
      const input = event.currentTarget
      const iso = parseDay(input.value)
      if (iso) input.value = day(iso)
    }} />
}
