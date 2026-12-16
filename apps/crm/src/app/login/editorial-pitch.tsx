'use client'

import { useState } from 'react'
import styles from '@/styles/login.module.css'

const pairs = [
  { from: 'bản thảo', to: 'xuất bản', thought: 'Nơi người viết đặt dấu chấm là nơi người đọc bắt đầu.' },
  { from: 'ý tưởng', to: 'đặt bút', thought: 'Đôi khi phải viết ra, ta mới hiểu mình đang nghĩ gì.' },
  { from: 'lời kể', to: 'lên sóng', thought: 'Ta nghe rõ hơn khi thôi chờ đến lượt mình nói.' },
  { from: 'kịch bản', to: 'bấm máy', thought: 'Chọn một góc nhìn cũng là chọn điều mình để ngoài khung hình.' },
  { from: 'nét mực', to: 'gửi thư', thought: 'Có những lá thư mất cả năm để viết hai chữ “xin lỗi”.' },
  { from: 'bản nhạc', to: 'hòa tấu', thought: 'Muốn hòa đàn, mỗi người phải nghe cả những nốt mình không chơi.' },
  { from: 'giáo án', to: 'lên lớp', thought: 'Một bài học hay còn tiếp diễn trong những câu hỏi ta mang về.' },
  { from: 'buổi tập', to: 'mở màn', thought: 'Phần dài nhất của một vở diễn là những ngày chưa có khán giả.' },
  { from: 'ghi chép', to: 'chốt bài', thought: 'Đôi khi, cả câu chuyện nằm trong chi tiết ta suýt bỏ qua.' },
  { from: 'trang sách', to: 'đi ngủ', thought: 'Đứa trẻ có thể quên câu chuyện, nhưng vẫn nhớ giọng người kể.' },
]

export function EditorialPitch() {
  const [index, setIndex] = useState(0)
  const { from, to, thought } = pairs[index]!

  return (
    <>
      <p className={styles.headline}>
        Từ <span className={styles.draft}>{from}
          <svg viewBox="0 0 240 20" preserveAspectRatio="none" aria-hidden="true">
            <path pathLength="100" d="M3 15C64 4 173 1 236 8C220 7 188 10 156 16" />
          </svg>
        </span>{' '}<br />
        đến giờ <span className={styles.publish}>{to}
          <svg viewBox="0 0 280 60" preserveAspectRatio="none" aria-hidden="true">
            <path pathLength="100" d="M3 52C59 43 162 40 234 46C192 46 146 51 122 56" />
            <path className={styles.proof} pathLength="100" d="M246 26Q253 29 257 37Q264 19 277 7" />
          </svg>
        </span>
      </p>
      <p className={styles.thought} onAnimationIteration={() => setIndex(current => (current + 1) % pairs.length)}>
        {thought}
      </p>
    </>
  )
}
