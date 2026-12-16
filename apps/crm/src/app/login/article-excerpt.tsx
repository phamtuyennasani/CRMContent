'use client'

import { useState, type CSSProperties } from 'react'
import styles from '@/styles/article-preview.module.css'

const excerpts = [
  'Nắng đầu ngày len qua rừng thông Đà Lạt.',
  'Sương tan, hai ngọn đồi tìm thấy nhau.',
  'Một tiếng chim làm sáng cả khu rừng.',
  'Mũi thuyền rẽ đôi một đám mây.',
  'Gió đi qua, hương thông ở lại.',
  'Tách cà phê ủ ấm hai bàn tay.',
  'Lâu rồi mới nghe rõ tiếng mình thở.',
  'Hồ lặng rồi, lòng mình cũng thế.',
  'Nắng ghé ngồi bên trang giấy trắng.',
  'Viết một dòng, giữ lại cả ban mai.',
]

export function ArticleExcerpt() {
  const [index, setIndex] = useState(0)
  const text = excerpts[index]!

  // Đổi câu khi con trỏ đã về đầu dòng, cùng nhịp với cảnh hồ và thanh tiến trình.
  return (
    <p className={styles.excerpt} style={{ '--letters': text.length } as CSSProperties}
      onAnimationIteration={() => setIndex(current => (current + 1) % excerpts.length)}>
      {text}
    </p>
  )
}
