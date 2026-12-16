import styles from './form.module.css'

export function WebSearchArt() {
  return (
    <svg className={styles.searchArt} viewBox="0 0 300 80" preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true" fill="none" strokeLinecap="round" strokeLinejoin="round">
      <g className={styles.sourcesArt}>
        <path className={styles.trails} stroke="#73b09b" strokeDasharray="2 5" strokeWidth="1.5"
          d="M14 42C86 42 90 2 146 19S188 47 224 39M66 51C134 38 147 83 223 44" />
        <circle cx="39" cy="40" r="3.5" fill="#f6b34f" stroke="white" />
        <circle cx="182" cy="29" r="3" fill="#39977a" stroke="white" />
        <g transform="translate(82 15) rotate(-6 31 13)">
          <rect width="62" height="26" rx="6" fill="white" stroke="#b6d7c9" />
          <circle cx="13" cy="13" r="7" fill="#d6efe4" />
          <path d="M10 10h6m-6 3h6m-6 3h3" stroke="#318466" strokeWidth="1.5" />
          <path d="M26 10h25" stroke="#5e9281" strokeWidth="3" />
          <path d="M26 16h17" stroke="#c2d9d0" strokeWidth="3" />
        </g>
        <g transform="translate(129 42) rotate(5 29 12)">
          <rect width="58" height="24" rx="6" fill="white" stroke="#b6d7c9" />
          <rect x="6" y="6" width="14" height="12" rx="3" fill="#ffebce" />
          <path d="M6 15l5-5 4 4 2-2 3 3q0 3-3 3H9q-3 0-3-3" fill="#eea849" />
          <path d="M26 9h21" stroke="#5e9281" strokeWidth="3" />
          <path d="M26 15h14" stroke="#c2d9d0" strokeWidth="3" />
        </g>
      </g>
      <g transform="rotate(-14 239 39)">
        <circle cx="239" cy="39" r="29" fill="#c2e9df" stroke="#fff" strokeWidth="4" />
        <path fill="#489b81" d="M219 18q10-9 23-8l-2 6-7 3-4 6 2 4-5 3-3 6 3 4-1 3-8-6-2-7-4-1q2-8 8-13Zm9 24 8 1 6 6-5 5-1 5-5 5-1-10-5-6Zm19-31a29 29 0 0 1 21 28l-5-4-7 1-4-7-8-1-3-5 4-3Zm-1 20 8 1 4 7 6 3-6 7-3 7-5-3-2-9-7-2-1-6Z" />
        <g stroke="white" opacity=".58">
          <ellipse cx="239" cy="39" rx="14" ry="29" />
          <path d="M210 39h58M214 24q25 7 50 0m-50 30q25-7 50 0" />
        </g>
        <circle cx="239" cy="39" r="29" stroke="#46957c" />
      </g>
      <path d="M278 10q0 7-7 7 7 0 7 7 0-7 7-7-7 0-7-7" fill="#eca83e" />
      <path d="M207 54q0 5-5 5 5 0 5 5 0-5 5-5-5 0-5-5" fill="#43997f" />
      <g className={styles.lens}>
        <path d="m265 54 15 15" stroke="#123e36" strokeWidth="5" />
        <path d="m271 60 9 9" stroke="#efaa45" strokeWidth="8" />
        <path d="m272 59 8 8" stroke="#ffda95" strokeWidth="2" />
        <circle cx="255" cy="44" r="15" fill="#fff" fillOpacity=".44" stroke="#123e36" strokeWidth="4" />
        <circle cx="255" cy="44" r="12.5" stroke="white" />
        <path d="M247 42a9 9 0 0 1 7-7" stroke="white" strokeWidth="2.5" />
      </g>
    </svg>
  )
}
