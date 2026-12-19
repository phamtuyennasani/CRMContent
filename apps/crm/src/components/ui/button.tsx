import Link from 'next/link'
import type { ComponentProps, ReactNode } from 'react'
import { ArrowRight, Spinner } from '@/components/icons'

type Appearance = {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'disabled' | undefined
  size?: 32 | 40 | 48 | undefined
  icon?: ReactNode
  children?: ReactNode
  className?: string | undefined
}

const variants = { primary: 'btn-p', secondary: 'btn-s', ghost: 'btn-g', danger: 'btn-d', disabled: 'btn-off' }

function buttonClass({ variant = 'primary', size = 40, className = '', children }: Appearance) {
  return `btn ${variants[variant]} btn-${size} ${children == null ? 'btn-icon' : ''} ${className}`
}

export type ButtonProps = ComponentProps<'button'> & Appearance & { loading?: boolean }

export function Button({ variant, size, className, icon, children, loading, disabled, type = 'button', ...props }: ButtonProps) {
  return (
    <button {...props} type={type} className={buttonClass({ variant, size, className, children })}
      disabled={disabled || loading || variant === 'disabled'} aria-busy={loading}>
      {loading && (icon || children == null) ? <Spinner className="btn-spinner" /> : icon}
      {children}
      {loading && !icon && children != null && <span aria-hidden="true" className="btn-progress" />}
    </button>
  )
}

type ButtonLinkProps = ComponentProps<typeof Link> & Omit<Appearance, 'variant'> & {
  variant?: Exclude<Appearance['variant'], 'disabled'>
}

export function ButtonLink({ variant = 'primary', size, className, icon, children, ...props }: ButtonLinkProps) {
  return (
    <Link {...props} className={buttonClass({ variant, size, className, children })}>
      {icon}
      {children}
      {variant === 'primary' && icon == null && children != null && <ArrowRight />}
    </Link>
  )
}

export function Chip({ selected, className = '', type = 'button', ...props }: ComponentProps<'button'> & { selected?: boolean }) {
  return <button {...props} type={type} aria-pressed={selected} className={`chip ${className}`} />
}
