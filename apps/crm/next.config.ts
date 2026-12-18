import { resolve } from 'node:path'
import type { NextConfig } from 'next'

// Biến môi trường được đọc từ .env ở thư mục gốc khi CRM khởi động (src/server/runtime.ts).
const root = resolve(process.cwd(), '..', '..')

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'" },
]

const config: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ['@crm/core', '@crm/db'],
  serverExternalPackages: ['mysql2', 'sharp', 'nodemailer'],
  // /v1 và /widget không được chuyển hướng (kể cả thêm hoặc bớt dấu / cuối): widget và gói PHP từ chối mọi 3xx.
  skipTrailingSlashRedirect: true,
  turbopack: { root },
  // Tải logo và khung ảnh của website qua Server Action: mỗi tệp tối đa 2 MB, mặc định của Next chỉ nhận 1 MB.
  experimental: { serverActions: { bodySizeLimit: '5mb' } },
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }]
  },
}

export default config
