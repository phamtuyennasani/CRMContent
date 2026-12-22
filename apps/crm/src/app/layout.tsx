import type { Metadata } from 'next'
import localFont from 'next/font/local'
import { ButtonMotion } from '@/components/ui/button-motion'
import './globals.css'

// Font nằm trong mã nguồn để build trên VPS không cần tải từ Google Fonts.
const title = localFont({
  src: [
    { path: './fonts/be-vietnam-pro-semibold.woff2', weight: '600', style: 'normal' },
    { path: './fonts/be-vietnam-pro-bold.woff2', weight: '700', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-be-vietnam-pro',
})

const ui = localFont({
  src: './fonts/inter.woff2',
  weight: '400 600',
  display: 'swap',
  variable: '--font-inter',
})

// Nội dung bài viết đọc bằng chữ có chân, như bản xem trước trong thiết kế.
const serif = localFont({
  src: [
    { path: './fonts/source-serif-4.woff2', weight: '400 600', style: 'normal' },
    { path: './fonts/source-serif-4-italic.woff2', weight: '400 600', style: 'italic' },
  ],
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
  variable: '--font-source-serif',
})

// Đường dẫn bài (slug) và mã kỹ thuật. DM Mono không có bộ chữ tiếng Việt; chỉ dùng cho chuỗi ASCII.
const mono = localFont({
  src: [
    { path: './fonts/dm-mono-regular.woff2', weight: '400', style: 'normal' },
    { path: './fonts/dm-mono-medium.woff2', weight: '500', style: 'normal' },
  ],
  display: 'swap',
  variable: '--font-dm-mono',
})

// Mọi trang đều đọc database hoặc phiên đăng nhập. Không dựng sẵn trang lúc build, để build được
// trước khi chạy migration: build lỗi thì database chưa bị đụng tới.
export const dynamic = 'force-dynamic'

export const metadata: Metadata = {
  title: { default: 'Bàn biên tập', template: '%s · Bàn biên tập' },
  icons: { apple: { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' } },
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={`${title.variable} ${ui.variable} ${serif.variable} ${mono.variable}`}>
      <body>
        <ButtonMotion />
        {children}
      </body>
    </html>
  )
}
