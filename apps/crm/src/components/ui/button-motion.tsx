'use client'

import { useEffect } from 'react'
import { installButtonMotion } from '../../../../shared/button-motion'

export function ButtonMotion() {
  useEffect(() => installButtonMotion(document), [])
  return null
}
