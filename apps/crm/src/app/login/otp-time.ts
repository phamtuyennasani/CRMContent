import { useEffect, useState } from 'react'

export function useElapsed(limit = Infinity) {
  const [seconds, setSeconds] = useState(0)
  useEffect(() => {
    const start = Date.now()
    const timer = window.setInterval(() => {
      const elapsed = Math.floor((Date.now() - start) / 1000)
      setSeconds(elapsed)
      if (elapsed >= limit) window.clearInterval(timer)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [limit])
  return seconds
}

const twoDigits = (n: number) => String(n).padStart(2, '0')
export const clock = (seconds: number) => `${twoDigits(Math.floor(seconds / 60))}:${twoDigits(seconds % 60)}`
