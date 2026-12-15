import type { Metadata } from 'next'
import { Be_Vietnam_Pro, DM_Mono, Inter, Source_Serif_4 } from 'next/font/google'
import './globals.css'

const title = Be_Vietnam_Pro({
  subsets: ['latin', 'vietnamese'],
  weight: ['600', '700'],
  variable: '--font-be-vietnam-pro',
})

const ui = Inter({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '500', '600'],
  variable: '--font-inter',
})

// Nội dung bài viết đọc bằng chữ có chân, như bản xem trước trong thiết kế.
const serif = Source_Serif_4({
  subsets: ['latin', 'vietnamese'],
  weight: ['400', '600'],
  style: ['normal', 'italic'],
  variable: '--font-source-serif',
})

// Đường dẫn bài (slug) và mã kỹ thuật. DM Mono không có bộ chữ tiếng Việt; chỉ dùng cho chuỗi ASCII.
const mono = DM_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-dm-mono',
})

export const metadata: Metadata = {
  title: { default: 'Bàn biên tập', template: '%s · Bàn biên tập' },
  icons: { apple: { url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' } },
  robots: { index: false, follow: false },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi" className={`${title.variable} ${ui.variable} ${serif.variable} ${mono.variable}`}>
      <body>{children}</body>
    </html>
  )
}
