import styles from './shell.module.css'

function Pines({ trees }: { trees: [number, number, number][] }) {
  return trees.map(([x, y, height]) => (
    <path key={x} transform={`translate(${x} ${y}) scale(${height / 100})`}
      d="M0-100 7-68 4-70 12-49 7-52 16-30 10-33 21-10 2-14V0h-4v-14l-19 4 11-23-6 3 9-22-5 3 8-21-3 2Z" />
  ))
}

export function SidebarArt() {
  return (
    <svg className={styles.landscape} viewBox="0 0 248 166" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <circle cx="150" cy="79" r="23" fill="#f2c980" opacity=".45" />
      <path fill="#497e69" d="M0 69q18-9 32-2l15 6 24-11q11-5 25 2l37 20 16-6 25 3 31-16q18-10 43-4v105H0Z" />
      <path fill="#316959" d="M0 60q20 2 38 12l32 11 15-3q9-2 19 2l37 12 46-11 18 1 43-23v105H0Z" />
      <path className={styles.mist} fill="#acd1bc" opacity=".26" d="M-32 79Q6 73 46 82T163 92q-49 9-113-2T-32 79Zm146 17q28-5 68-6t105-21q-21 19-77 23t-96 4Z" />
      <path fill="#194e43" d="M0 68q30 3 61 20l51 13h42l33-10q25-1 61-23v98H0Z" />
      <path fill="#4e8476" d="M46 101h156l46 65H0Z" />
      <path fill="#225c4f" d="M0 75q42 9 68 23l53 7-26 3 15 4L0 124Zm248-6-26 14-39 20-20 5 28 2-22 4 79 14Z" />
      <g fill="#225c4f">
        <Pines trees={[[45, 102, 35], [55, 105, 25], [64, 105, 30], [71, 105, 15], [78, 106, 19], [84, 107, 15], [190, 108, 21], [196, 104, 25], [205, 108, 38], [215, 106, 31]]} />
      </g>
      <path className={styles.ripples} stroke="#dacb93" opacity=".64" strokeLinecap="round" strokeWidth="1.4"
        d="M131 104h36m-49 4h34m2 4h11m-36 2h17m-32 5h24m9 2h6m-30 4h15m-41-12h10" />
      <g fill="#0b2b27">
        <Pines trees={[[3, 125, 86], [18, 124, 54], [28, 128, 74], [42, 124, 49], [54, 130, 35], [65, 127, 22], [181, 128, 19], [196, 124, 25], [209, 126, 54], [224, 126, 73], [235, 127, 50], [246, 121, 96]]} />
        <path d="M0 97q37 19 94 22l-16 2 45 8 71-12 54-19v68H0Z" />
      </g>
      <path className={styles.flock} fill="none" stroke="#c3e4c6" strokeWidth="1.35" strokeLinecap="round"
        d="M82 46q4 0 6 3 1-4 6-5m3-9q3 0 4 2 1-3 4-3m0 14q3-1 4 2 1-3 4-4" />
    </svg>
  )
}
