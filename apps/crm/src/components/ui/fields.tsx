import { cloneElement, useId, type ComponentProps, type ReactElement, type ReactNode } from 'react'
import { Alert16, CheckBold, ChevronDown, MinusLong } from '@/components/icons'
import { MixedCheckbox } from './mixed-checkbox'

type FieldProps = {
  label: ReactNode
  children: ReactElement<Pick<ComponentProps<'input'>, 'id' | 'required' | 'aria-invalid' | 'aria-describedby'>>
  hint?: ReactNode
  error?: ReactNode
  action?: ReactNode
  counter?: ReactNode
  required?: boolean
  className?: string
}

export function Field({ label, children, hint, error, action, counter, required, className = '' }: FieldProps) {
  const generated = useId()
  const id = children.props.id ?? generated
  const help = error || hint
  const description = [children.props['aria-describedby'], help && `${id}-hint`].filter(Boolean).join(' ')
  return (
    <div className={`field ${className}`}>
      <div className="field-label">
        <label htmlFor={id}>{label}{required && <span className="field-error"> *</span>}</label>
        {action}
      </div>
      {cloneElement(children, {
        id,
        required: required ?? children.props.required,
        'aria-invalid': error ? true : children.props['aria-invalid'],
        'aria-describedby': description || undefined,
      })}
      {(help || counter != null) && (
        <div className="hint">
          {error ? <span id={`${id}-hint`} role="alert" className="field-error"><Alert16 />{error}</span>
            : <span id={`${id}-hint`}>{hint}</span>}
          {counter != null && <span className="field-counter">{counter}</span>}
        </div>
      )}
    </div>
  )
}

export type TextInputProps = ComponentProps<'input'> & { icon?: ReactNode, suffix?: ReactNode }

export function TextInput({ icon, suffix, className = '', type = 'text', ...props }: TextInputProps) {
  return (
    <span className="control">
      {icon}
      <input {...props} type={type} className={className} />
      {suffix}
    </span>
  )
}

export function Select({ className = '', ...props }: ComponentProps<'select'>) {
  return (
    <span className="control select-control">
      <select {...props} className={className} />
      <ChevronDown />
    </span>
  )
}

export function Textarea({ className = '', ...props }: ComponentProps<'textarea'>) {
  return <textarea {...props} className={`control ${className}`} />
}

type ChoiceProps = Omit<ComponentProps<'input'>, 'type' | 'children'> & {
  children?: ReactNode
  description?: ReactNode
}

function Choice({ children, description, className = '', indeterminate, role, ...props }: ChoiceProps & { indeterminate?: boolean }) {
  const toggle = role === 'switch'
  return (
    <label className={`ck ${className}`}>
      {indeterminate ? <MixedCheckbox {...props} /> : <input {...props} type="checkbox" role={role} />}
      <span className={toggle ? 'switch-track' : 'bx'} aria-hidden="true">
        {!toggle && (indeterminate ? <MinusLong /> : <CheckBold />)}
      </span>
      {children && <span>{children}{description && <small>{description}</small>}</span>}
    </label>
  )
}

export function Checkbox(props: ChoiceProps & { indeterminate?: boolean }) {
  return <Choice {...props} />
}

export function Switch(props: ChoiceProps) {
  return <Choice {...props} role="switch" />
}
