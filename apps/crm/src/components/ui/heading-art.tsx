import styles from './heading-art.module.css'

function Lake() {
  return <>
    <circle cx="409" cy="33" r="22" fill="#edba69" opacity=".22" />
    <circle cx="409" cy="33" r="15" fill="#edae52" />
    <path className={styles.clouds} fill="#dae5df" d="M201 25q9-6 18-4 10-15 25-5 9-3 14 4 9 0 13 5Zm229-8q7-5 12-4 10-12 21-2 11-1 15 6Z" />
    <path fill="#c5dcd0" d="M0 49Q44 25 84 32T162 29L212 42L282 19Q294 15 310 22L375 43L431 27L462 36L540 11V55H0Z" />
    <path fill="#a0c6b7" d="M0 36L78 42L155 24Q167 21 179 26L243 48Q314 28 330 34L389 46L442 36L540 45V56H0Z" />
    <path fill="#76ad99" d="M62 55Q128 27 196 39T281 53Q348 31 405 51L464 42L540 24V57H62Z" />
    <path fill="#c5e1d7" d="M118 55H540V79Q393 70 279 76Z" />
    <path fill="#609682" d="M0 45Q97 34 192 48L312 59L230 62L340 73Q119 61 0 70ZM540 40L439 58L484 60L430 67L540 72Z" />
    <g fill="#427d6b">
      {[181, 196, 221, 468, 480, 506, 520].map((x, i) =>
        <path key={x} transform={`translate(${x} ${i < 3 ? 53 : 55}) scale(${[1.4, 1, .7, .6, 1, 1.4, 1.9][i]})`}
          d="M0-20L-3-10L-1.5-11L-5-5L-3-6L-6 0H6L3-6L5-5L1.5-11L3-10Z" />)}
    </g>
    <path className={styles.ripples} d="M296 57h38m7 4h31m36-3h19m-88 9h22m30 3h49m-67-5h12" fill="none" stroke="white" strokeWidth="1.6" />
    <g className={styles.boat}>
      <path fill="#296c59" d="M371 60q14 2 29 0l-6 5h-18Z" />
      <path fill="#cf8d35" d="M381 61v-4h6v4Zm-3-4 6-5 6 5Z" />
      <path stroke="#296c59" strokeWidth="1.5" d="m390 57-7 9" />
    </g>
    <path className={styles.gulls} stroke="#397866" strokeWidth="2" fill="none"
      d="M315 19q6-1 9 4 2-6 8-7m13-6q4-1 7 3 1-5 6-6m-5 18q4-1 7 3 2-5 6-6" />
  </>
}

const stroke = 'M-102 0q25-23 38-12c10 10-26 20-13 11 15-11 22-14 18-7s-7 13 8 6c10-6 19-9 19-3q-2 10 32 5'

function Writing() {
  return <>
    <g className={styles.paper}>
      <path fill="white" stroke="#7ab19d" d="m281 19 59-6 5 49-59 6Z" />
      <path stroke="#8fbba9" strokeWidth="3" d="m294 29 26-3m-25 12 36-4m-35 11 36-4m-35 11 17-2" />
    </g>
    <path fill="none" stroke="#4c907c" strokeWidth="2.3"
      d="M184 62q35-4 53-15c25-16 20-29 8-18-15 14-24 44 9 28 24-12 18-7 11-1s-5 9 19-2" />
    <g transform="translate(464 57)">
      <path className={styles.ink} fill="none" stroke="#40826d" strokeWidth="2.4" pathLength="1" d={stroke} />
      <g className={styles.pen} style={{ offsetPath: `path('${stroke}')` }}>
        <g transform="rotate(-35)">
          <path d="M0 0 15-8H23V8H15Z" fill="#eab45e" />
          <path stroke="#99672d" d="M0 0h11" />
          <circle fill="#99672d" cx="11" r="1.8" />
          <rect x="19" y="-8" width="52" height="16" rx="5" fill="#43806e" />
          <path d="M30-8V8M65-8V8" stroke="#f6d691" strokeWidth="3" />
          <path d="M36-4h23" stroke="#a5d2bc" strokeWidth="2" />
        </g>
      </g>
    </g>
    <path d="M352 66q49-6 94 0" stroke="#dfae59" strokeWidth="2" fill="none" />
  </>
}

function Flight() {
  return <>
    <path stroke="#569480" strokeDasharray="4 7" strokeWidth="1.8" fill="none"
      d="M114 60C195-25 286 116 350 56C386 21 320 7 325 41C330 75 409 67 456 40" />
    <g className={styles.plane}>
      <path fill="#87bca9" d="M440 29 515 7 486 66 467 45 452 53 455 36Z" />
      <path fill="#346f5d" d="M455 36 515 7 465 42 452 53Z" />
      <path fill="#dfeee7" d="M440 29 515 7 455 36Z" />
      <path fill="#edb35c" d="M452 53 465 42 469 46Z" />
      <path stroke="#508a77" strokeWidth="1.4" fill="none" d="M440 29 515 7 486 66 465 42 515 7 455 36Z" />
    </g>
  </>
}

function Network() {
  return <>
    <g fill="none" stroke="#75ad9a" strokeWidth="1.3">
      <path d="M98 57Q238 74 302 33T445 41M172 10C300-5 297 110 446 40M445 41Q480 47 523 28" />
      <circle cx="445" cy="40" r="27" fill="#dfede6" />
      <ellipse cx="445" cy="40" rx="13" ry="27" />
      <path d="M418 40h54m-49-15q22 11 44 0m0 30q-22-11-44 0M445 13v54" />
    </g>
    <g fill="#548d7c" stroke="var(--bg-panel)" strokeWidth="2">
      <circle cx="226" cy="19" r="5" /><circle cx="254" cy="53" r="6" />
      <circle cx="380" cy="61" r="4" /><circle cx="491" cy="39" r="5" />
      <circle cx="334" cy="19" r="6" fill="#e3a953" />
    </g>
    <g className={styles.orbit}>
      <ellipse cx="445" cy="40" rx="52" ry="13" transform="rotate(-22 445 40)" stroke="#568f7c" strokeWidth="1.5" fill="none" />
      <circle cx="490" cy="16" r="4" fill="#e5a042" />
    </g>
  </>
}

const scenes = { lake: Lake, writing: Writing, flight: Flight, network: Network }
export type HeadingScene = keyof typeof scenes

export function HeadingArt({ scene }: { scene: HeadingScene }) {
  const Scene = scenes[scene]
  return <span className={styles.art} aria-hidden="true">
    <svg viewBox="0 0 540 80" strokeLinecap="round" strokeLinejoin="round">
      {scene !== 'lake' && <g className={styles.wind} fill="none" stroke="currentColor">
        {Array.from({ length: 7 }, (_, i) => <path key={i} d={`M0 ${17 + i * 7}C180 ${100 - i * 6} 246 ${-62 + i * 9} 540 ${42 + i * 6}`} />)}
      </g>}
      <Scene />
    </svg>
  </span>
}
