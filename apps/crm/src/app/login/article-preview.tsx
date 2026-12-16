import { Check16, Pen14, Send } from '@/components/icons'
import styles from '@/styles/article-preview.module.css'
import { ArticleExcerpt } from './article-excerpt'
import { LakeScene } from './lake-scene'

export function ArticlePreview() {
  return (
    <div className={styles.preview} aria-hidden="true">
      <LakeScene />
      <div className={styles.paper}>
        <p className={styles.title}>Bình minh trên hồ Tuyền Lâm</p>
        <ArticleExcerpt />
        <div className={styles.timeline}>
          <span className={styles.step}><Pen14 />Viết bài</span>
          <span className={styles.track} />
          <span className={styles.step}>
            <svg width="18" height="18" viewBox="0 0 20 20" fill="none" strokeWidth="2">
              <circle cx="10" cy="10" r="8" stroke="var(--line)" />
              <circle className={styles.meter} cx="10" cy="10" r="8" pathLength="100"
                stroke="currentColor" strokeLinecap="round" transform="rotate(-90 10 10)" />
            </svg>
            <span className={styles.swap}><span>Chấm SEO</span><span>SEO 92/100</span></span>
          </span>
          <span className={styles.track} />
          <span className={`${styles.step} ${styles.delivery} ${styles.swap}`}>
            <span><Send />Giao bài</span>
            <span><Check16 />Đã giao</span>
          </span>
        </div>
      </div>
    </div>
  )
}
