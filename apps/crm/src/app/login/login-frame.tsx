import type { ReactNode } from 'react'
import { Logo22 } from '@/components/icons'
import styles from '@/styles/login.module.css'
import { ArticlePreview } from './article-preview'
import { EditorialPitch } from './editorial-pitch'
import { LoginBackdrop } from './login-backdrop'

export function LoginFrame({ children, device }: { children: ReactNode, device?: ReactNode }) {
  return (
    <main className={styles.login}>
      <section className={styles.marketing}>
        <LoginBackdrop scene="sky" />
        <div className={styles.brand}><span className={styles.tile}><Logo22 /></span>Bàn biên tập</div>
        <div className={styles.pitch}>
          {device ? (
            <>
              <p>Xác nhận lần đăng nhập này</p>
              <p>Đây là lần đầu bạn đăng nhập trên thiết bị này. Mã OTP giúp chắc chắn đúng là bạn.</p>
            </>
          ) : <EditorialPitch />}
        </div>
        {device}
      </section>
      <section className={styles.formPanel}>
        <LoginBackdrop scene="paper" />
        {children}
      </section>
      {!device && <ArticlePreview />}
    </main>
  )
}
