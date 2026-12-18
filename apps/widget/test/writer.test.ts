import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { expect, it } from 'vitest'
import {
  addModels, applyMode, claimDelivery, claimJob, connectProvider, createCustomer, createSite, handlePublic,
  issueSiteToken, issueWebhookSecret, runDelivery, runJob, sendArticle,
} from '../../../packages/core/src/index.ts'
import { startFakeOpenAi } from '../../../packages/core/test/fake-openai.ts'
import { describeDb, freshDatabase } from '../../../packages/db/test/helpers.ts'

describeDb('Widget nhúng vào trang quản trị website', () => {
  it.skipIf(process.env.CRM_BROWSER_TESTS !== '1')('viết bài, chốt lượt, áp dụng bản nháp và giao đúng một lần khi CRM gửi', async () => {
    const { db } = await freshDatabase()
    const mediaDir = await mkdtemp(join(tmpdir(), 'crm-widget-'))
    const fake = await startFakeOpenAi()
    const posts: string[] = []
    const website = createServer((request, response) => {
      let body = ''
      request.setEncoding('utf8').on('data', chunk => { body += chunk }).on('end', () => {
        posts.push(body)
        response.writeHead(200, { 'content-type': 'application/json' })
        response.end('{"success":true,"id_post":101}')
      })
    })
    let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined
    try {
      await new Promise<void>(resolve => website.listen(0, '127.0.0.1', resolve))
      const webhookUrl = 'http://127.0.0.1:' + (website.address() as AddressInfo).port + '/hook'
      const ctx = {
        db, encryptionKey: Buffer.alloc(32, 3), publicUrl: 'https://crm.test', mode: 'company' as const, production: true,
        mediaDir, sitePolicy: { allowPrivate: true }, policy: { allowPrivate: true },
      }
      const admin = { mode: ctx.mode, role: 'admin' as const, customerId: null }
      await applyMode(db, ctx.mode)
      fake.chat = body => {
        const system = body.messages[0]?.content ?? ''
        if (system.startsWith('Bạn là biên tập viên lập dàn ý')) {
          return { content: JSON.stringify({ title: 'Chọn đàn guitar', sections: ['Một', 'Hai', 'Ba'].map(heading => ({ heading })) }) }
        }
        if (system.startsWith('Bạn là biên tập viên SEO')) return { content: '{}' }
        return { content: JSON.stringify({
          Title: 'Chọn đàn guitar', SeoTitle: 'Chọn đàn guitar', Slug: 'chon-dan', Desc: 'D', Description: 'M',
          Keywords: ['đàn guitar'], Content: '<h2>Một</h2><p>A</p><h2>Hai</h2><p style="color:#b00000">B</p><h2>Ba</h2><p>C</p>',
        }) }
      }
      const config = { name: 'Fake', baseUrl: fake.baseUrl, apiKey: fake.apiKey }
      const provider = await connectProvider(ctx, config)
      const [model] = await addModels(ctx, provider.code, 'text', ['gpt-4o-mini'])
      const studio = await connectProvider(ctx, { ...config, purpose: 'image' })
      await addModels(ctx, studio.code, 'image', ['gpt-image-1'])
      const customerId = await createCustomer(db, ctx.mode, {
        name: 'Khách', imageMonthlyLimit: 2, plan: { kind: 'articles', models: [model!],
          dailyLimit: 5, monthlyLimit: 30, maxLength: null, startsAt: null, endsAt: null },
      })
      const siteId = await createSite(ctx, admin, { customerId, name: 'Blog', domain: 'blog.example', webhookUrl })
      const token = await issueSiteToken(db, admin, siteId)
      await issueWebhookSecret(ctx, admin, siteId)
      const bundle = await build({
        entryPoints: [join(import.meta.dirname, '../src/ai-writer.ts')], bundle: true, format: 'iife', minify: true,
        target: 'es2022', platform: 'browser', loader: { '.css': 'text' }, write: false,
      })
      browser = await chromium.launch({ channel: 'chrome', headless: true })
      const page = await browser.newPage()
      page.setDefaultTimeout(12_000)
      const errors: string[] = []
      page.on('pageerror', e => errors.push(e.message))
      const embed = {
        token, mount: '#widget', form: '#post', fields: { Title: '#title', Content: '#content' },
        defaults: { generate_images: true, use_research: false },
      }
      // Giữ Origin và dữ liệu do trình duyệt gửi, chuyển API tới đúng bộ xử lý của CRM.
      await page.route('**/*', async route => {
        const request = route.request()
        const url = new URL(request.url())
        if (url.href === 'https://blog.example/') return route.fulfill({
          contentType: 'text/html', body: `<!doctype html><meta charset="utf-8"><div id="widget"></div>
            <form id="post"><input id="title"><textarea id="content"></textarea></form>
            <script>const AIConfig = ${JSON.stringify(embed)}</script>
            <script src="https://crm.test/widget/v1/ai-writer.js"></script>`,
        })
        if (url.origin !== ctx.publicUrl) return route.abort()
        if (url.pathname === '/widget/v1/ai-writer.js') {
          return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0]!.text })
        }
        if (!url.pathname.startsWith('/v1/')) return route.abort()
        const response = await handlePublic(ctx, {
          method: request.method(), target: url.pathname + url.search, headers: new Headers(await request.allHeaders()),
          body: request.postDataBuffer() ?? Buffer.alloc(0), ip: '127.0.0.1',
        })
        return route.fulfill({ status: response.status, headers: response.headers, body: JSON.stringify(response.body) })
      })
      await page.goto('https://blog.example/')
      await page.locator('.launch').click()
      await page.locator('input[name=keyword]').fill('đàn guitar')
      // Trước khi xác nhận, mức giữ bài và ảnh phải đọc được cả khi xoay ngang điện thoại.
      const quote = page.locator('.quote')
      await quote.getByText(/2 lượt ảnh/).waitFor()
      for (const viewport of [{ width: 375, height: 844 }, { width: 760, height: 412 }]) {
        await page.setViewportSize(viewport)
        expect(await quote.innerText()).toContain('1 bài')
        for (const control of [quote, page.locator('.submit')]) {
          const box = await control.boundingBox()
          expect(box).not.toBeNull()
          expect(box!.y).toBeGreaterThanOrEqual(0)
          expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height)
          expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width)
        }
      }
      await page.setViewportSize({ width: 1280, height: 720 })
      const [posted] = await Promise.all([
        page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/previews')),
        page.locator('.submit').click(),
      ])
      expect(posted.status(), await posted.text()).toBe(202)
      const claim = await claimJob(ctx)
      expect(claim?.jobId).toBe((await posted.json()).job_id)
      expect(await runJob(ctx, claim!)).toMatchObject({ outcome: 'ready' })
      // Bản xem trước không lấy CSS của widget: tiêu đề theo mặc định trình duyệt, style inline của bài giữ nguyên.
      const heading = page.locator('.body h2').first()
      await heading.waitFor()
      expect(await heading.evaluate(el => { const style = el.ownerDocument.defaultView!.getComputedStyle(el); return [style.fontSize, style.fontWeight, style.fontFamily.split(',')[0]] }))
        .toEqual(['24px', '700', '"CRM Content Inter"'])
      expect(await heading.evaluate(el => {
        let added = false
        el.ownerDocument.fonts.forEach((face: { family: string, weight: string }) => { added ||= face.family.replace(/"/g, '') === 'CRM Content Inter' && face.weight === '100 900' })
        return added
      })).toBe(true)
      expect(await page.locator('.body p[style]').evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).color)).toBe('rgb(176, 0, 0)')
      await page.locator('.accept').click()
      expect(await page.locator('#title').inputValue()).toBe('Chọn đàn guitar')
      const content = await page.locator('#content').inputValue()
      expect(content).toContain('[Chèn ảnh')
      expect(content).not.toContain('<img')
      expect(errors).toEqual([])
      const ledger = await db.selectFrom('quota_reservations').select(['quota_mode', 'amount', 'status'])
        .where('job_id', '=', claim!.jobId).orderBy('quota_mode').execute()
      expect(ledger.map(r => [r.quota_mode, Number(r.amount), r.status]).sort()).toEqual([
        ['articles', 1, 'used'], ['images', 2, 'used'],
      ])
      expect(await claimDelivery(ctx)).toBeNull()
      const sent = await sendArticle(db, admin, claim!.jobId)
      expect(await sendArticle(db, admin, claim!.jobId)).toMatchObject({ deliveryId: sent.deliveryId, changed: false })
      expect(await runDelivery(ctx, (await claimDelivery(ctx))!)).toBe('delivered')
      expect(await claimDelivery(ctx)).toBeNull()
      expect(posts).toHaveLength(1)
      expect(JSON.parse(posts[0]!)[0].Title).toBe('Chọn đàn guitar')
    } finally {
      await browser?.close()
      website.closeAllConnections()
      website.close()
      await fake.close()
      await db.destroy()
      await rm(mediaDir, { recursive: true, force: true })
    }
  }, 90_000)
})
