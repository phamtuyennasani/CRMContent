'use client'

import type { ComponentProps } from 'react'

export function MixedCheckbox(props: ComponentProps<'input'>) {
  return <input {...props} type="checkbox" ref={input => { if (input) input.indeterminate = true }} />
}
