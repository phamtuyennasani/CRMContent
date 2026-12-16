import styles from '@/styles/login-backdrop.module.css'

function WindLines() {
  return (
    <svg className={styles.wind} viewBox="0 0 640 280" fill="none" stroke="currentColor">
      {Array.from({ length: 14 }, (_, i) => (
        <path key={i} d={`M${50 + i * 22} -48 C${216 + i * 17} ${204 - i * 6} ${462 - i * 9} ${-94 + i * 15} 700 ${152 + i * 12}`} />
      ))}
    </svg>
  )
}

function Swallows() {
  return (
    <svg className={styles.birds} viewBox="0 0 220 90" fill="currentColor">
      <path d="M12 52q18-6 31 5 5-16 24-21-19 10-22 29-13-13-33-13Z" />
      <path d="M94 21q14-2 22 5 5-12 20-14-14 7-18 20-9-9-24-11Z" />
      <path d="M149 67q16-5 27 4 6-14 22-17-17 9-20 24-13-10-29-11Z" />
    </svg>
  )
}

function PaperPlane() {
  return (
    <svg className={styles.flight} viewBox="0 0 640 160" fill="none" stroke="currentColor" strokeLinecap="round">
      <path className={styles.trail} strokeDasharray="4 8" strokeWidth="1.5"
        d="M12 92C140 6 294 192 378 119C434 70 346 32 338 78C329 131 446 152 537 75" />
      <g className={styles.plane} strokeLinejoin="round" strokeWidth="1.5">
        <path fill="currentColor" fillOpacity=".32" d="m536 54 78-36-28 74-23-21-13 10 2-20Z" />
        <path fill="currentColor" fillOpacity=".65" d="m552 61 62-43-53 51-11 12Z" />
        <path d="m561 69 2 2" />
      </g>
    </svg>
  )
}

export function LoginBackdrop({ scene }: { scene: 'sky' | 'paper' }) {
  return (
    <span className={`${styles.backdrop} ${styles[scene]}`} aria-hidden="true">
      <WindLines />
      {scene === 'sky' ? <Swallows /> : <PaperPlane />}
    </span>
  )
}
