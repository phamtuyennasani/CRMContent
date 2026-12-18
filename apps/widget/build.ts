// Đóng gói widget nhúng vào website khách: /widget/v1/ai-writer.js và /widget/v1/seo-score.js.
// Kết quả đặt vào public của CRM để Next.js phát tĩnh; không cần đưa vào git.
import { copyFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { build, context, type BuildOptions } from 'esbuild'

const out = join(import.meta.dirname, '..', 'crm', 'public', 'widget', 'v1')
mkdirSync(out, { recursive: true })
const common = { bundle: true, format: 'iife', target: 'es2022', minify: true, platform: 'browser', legalComments: 'none' } as const
const watch = process.argv.includes('--watch')
async function bundle(options: BuildOptions) {
  if (!watch) return build(options)
  const ctx = await context({ ...options, logLevel: 'info' })
  await ctx.watch()
}

await bundle({
  ...common, entryPoints: [join(import.meta.dirname, 'src', 'ai-writer.ts')], outfile: join(out, 'ai-writer.js'), loader: { '.css': 'text' },
  banner: { js: '/* CRM Content Widget — INTERNAL / CONFIDENTIAL. For authorized integration and maintenance only. */' },
})
await bundle({ ...common, entryPoints: [join(import.meta.dirname, 'src', 'seo-score.ts')], outfile: join(out, 'seo-score.js') })
// Chữ Inter cho nội dung bài trong bản xem trước, cùng font CRM dùng (kèm giấy phép OFL).
const fonts = join(import.meta.dirname, '..', 'crm', 'src', 'app', 'fonts')
copyFileSync(join(fonts, 'inter.woff2'), join(out, 'inter.woff2'))
copyFileSync(join(fonts, 'inter-OFL.txt'), join(out, 'inter-OFL.txt'))
console.log(watch ? 'Đang theo dõi mã widget và cập nhật' : 'Đã đóng gói widget vào', out)
