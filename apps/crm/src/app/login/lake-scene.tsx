import styles from '@/styles/article-preview.module.css'

// Tọa độ chân cây và chiều cao trên bờ hồ, theo hệ tọa độ của tranh.
function Pines({ trees, color }: { trees: [number, number, number][], color: string }) {
  return (
    <g fill={color}>
      {trees.map(([x, y, height]) => (
        <path key={x} transform={`translate(${x} ${y}) scale(${height / 100})`}
          d="M-2 0v-14l-19 3 8-9-5 1 9-14-7 3 8-16-4 2 7-15-4 1 6-16-3 2 6-28 6 28-3-2 7 18-5-2 8 16-5-2 9 16-7-3 10 16-5-2 5 7-18-4V0Z" />
      ))}
    </g>
  )
}

export function LakeScene({ still = false }: { still?: boolean }) {
  return (
    <svg className={still ? undefined : styles.scene} viewBox={still ? '88 -56 384 216' : '0 0 560 160'}
      preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <path fill="#f7e6c6" d="M0 -56h560v216H0z" />
      <circle className={styles.sun} cx="335" cy="54" r="34" fill="#f6ad50" />
      <g className={styles.clouds} fill="#fff6df">
        <path d="M61 33h113c-4-4-10-6-19-6-3-6-11-8-18-6-13-19-38-12-43 2-14-2-17 5-21 6-5 0-9 1-12 4Z" />
        <path d="M346 44h99c-6-4-13-5-23-5-4-6-10-7-15-5-9-16-27-14-32 1-12-2-12 5-20 5-4 0-7 1-9 4Z" />
      </g>
      <path fill="#c5d3b6" d="M0 45q38-23 67 0l22 13 38-10 25 4 38-16q16-8 31 1l54 27 19-5 34 10 44-11 17 3 61-24q23-9 45 2l65 32v34H0Z" />
      <path fill="#91b8a3" d="M0 29q50 3 100 31l52 14q46-25 74-17l63 20 21-3 27 4 69-15q48-15 74-5l80-32v78H0Z" />
      <path fill="#619888" d="M0 40q42 1 84 17l98 24q23-14 55-8l69 17 66-11q53-12 88-10l100-29v68H0Z" />
      <path fill="#367769" d="M0 42q41-11 92 12l47 23 59 9 48 14h101q13-8 39-11l64-14 110-48v77H0Z" />
      <path fill="#a0c9b6" d="M0 101h560v59H0z" />
      <path fill="#dae0bd" d="M135 101h290l-90 4 40 2-83 3 94 2-54 5-51-1-48 2 41-5-112-3 129-4Z" />
      <path className={styles.reflection} fill="none" stroke="#fff0c4" strokeLinecap="round" strokeWidth="2"
        d="M301 104h50m-28 4h42m-59 5h37m-55 5h20m10 1h12m-32 6h50m-26 7h14m-40-1h11m-58 12h52" />
      <path fill="#6ba293" d="m113 105 140 7-82 3 31 4-66 3Zm319 4-66 7 28 2-14 4 112 7Z" />
      <Pines color="#276553" trees={[[128, 93, 36], [143, 95, 25], [151, 98, 37], [159, 97, 26], [167, 99, 19], [175, 98, 29], [186, 100, 22], [198, 101, 17], [204, 102, 20], [212, 103, 15]]} />
      <path fill="#276553" d="M0 54q68-10 118 23t138 31H0Z" />
      <Pines color="#205948" trees={[[401, 104, 24], [413, 105, 30], [430, 103, 41], [444, 103, 32], [453, 108, 23], [467, 101, 45], [482, 99, 74], [498, 97, 50], [517, 95, 58]]} />
      <path fill="#205948" d="M365 111q55-12 95-15t100-44v61Z" />
      <path fill="#f5d491" d="m383 95 10-10 10 10v10h-20Z" />
      <path fill="#c98046" d="M403 95h22v10h-22z" />
      <path fill="#af5137" d="m379 96 14-14h22l14 14h-26l-10-10-10 10Z" />
      <path fill="#174938" d="M390 97h5v8h-5zm17 0h4v4h-4zm9 0h4v4h-4z" />
      <path fill="#92b26d" d="M353 112q33-12 76-8l90-5v19Z" />
      <path fill="#4b8770" d="M560 89q-50 7-104 19l-89 4 43 3-26 2 176 14Z" />
      <path stroke="#e8eac9" strokeWidth="1.5" strokeLinecap="round" d="M200 124h55m-5 6h24m-58 6h17m108 1h56m-40 7h24m-21-21h55" />
      <g className={styles.boat}>
        <path stroke="#e8eac9" strokeLinecap="round" d="M-40 131h28m-18 3h26m11-2h15" />
        <path fill="#174438" opacity=".42" d="M-14 132h24l-5 2H-9Z" />
        <path fill="#174438" d="M-17 125q16 3 35-1l-7 6h-23Zm12-6h4v5h-4Z" />
        <path fill="#c06531" d="M-7 126q0-6 4-5 3 0 5 5Z" />
        <path fill="#fbe3a8" d="m-9 120 6-5 6 5Z" />
        <path className={styles.oar} stroke="#174438" strokeLinecap="round" strokeWidth="1.4" d="m3 122-11 10" />
      </g>
      <path fill="#184e42" d="M0 67q35-11 79 14l34 21 72 16-38 3 69 11-216 4Zm560-19-80 54-64 18 50 3-37 4 131 10Z" />
      <Pines color="#184e42" trees={[[17, 101, 105], [41, 97, 72], [57, 104, 96], [71, 104, 60], [90, 114, 71], [108, 111, 42], [119, 115, 55], [128, 113, 35], [141, 114, 31]]} />
      <Pines color="#103c34" trees={[[488, 142, 81], [505, 137, 54], [521, 125, 90], [548, 125, 133], [560, 122, 72]]} />
      <path fill="#103c34" d="M560 95q-44 31-94 40l-76 10 32 2-95 13h233Z" />
      <path fill="#12352f" d="M0 102q52 8 95 28l55 9q51 5 96 21H0Z" />
      <Pines color="#12352f" trees={[[5, 155, 105], [32, 155, 134], [67, 154, 88], [82, 157, 61], [106, 154, 39], [144, 155, 28], [448, 170, 51], [475, 176, 64], [524, 172, 76], [556, 172, 89]]} />
      <g className={styles.birds} fill="none" stroke="#234b3c" strokeWidth="1.7" strokeLinecap="round">
        <path d="M226 28q6-1 9 4 2-6 8-7m5-8q4 0 6 3 1-4 6-5m0 17q4-1 6 3 2-4 6-5" />
      </g>
    </svg>
  )
}
