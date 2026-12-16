import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { expect, it } from 'vitest'

// Mô phỏng website và CRM trong trình duyệt, không cần cơ sở dữ liệu hay API.
it.skipIf(process.env.CRM_BROWSER_TESTS !== '1')('tải lại model, chọn bằng bàn phím và xác nhận trước khi ghi đè bài một ngôn ngữ', async () => {
  const bundle = await build({
    entryPoints: [join(import.meta.dirname, '../src/ai-writer.ts')], bundle: true, format: 'iife',
    target: 'es2022', platform: 'browser', loader: { '.css': 'text' }, write: false,
  })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ offline: true, viewport: { width: 568, height: 320 } })
    page.setDefaultTimeout(5_000)
    const models = Array.from({ length: 20 }, (_, index) => ({ model: String(index), display_name: `Model ${index}` }))
    let loads = 0
    let writes = 0
    await page.route('**/*', route => {
      const path = new URL(route.request().url()).pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: `<!doctype html><meta charset="utf-8">
        <div id="widget"></div><form id="post"><input id="title" value="Bài cũ"><textarea id="content"></textarea></form>
        <script>
          const content = document.querySelector('#content')
          window.tinymce = { editors: [{ getElement: () => content, getContent: () => content.value,
            setContent: value => { content.value = value }, save() {} }] }
          const AIConfig = { token: 'widget_test_token', mount: '#widget', form: '#post',
            fields: { Title: '#title', Content: '#content' }, defaults: { model: '19' } }
        </script>
        <script src="/ai-writer.js"></script>` })
      if (path === '/ai-writer.js') return route.fulfill({ contentType: 'text/javascript', body: bundle.outputFiles[0]!.text })
      if (path === '/v1/widget/models') return ++loads === 1 ? route.abort()
        : route.fulfill({ json: { crm_mode: 'single', service: { data: models } } })
      if (path === '/v1/widget/previews') {
        writes++
        return route.fulfill({ json: { job_id: 'demo', status: 'ready' } })
      }
      if (path === '/v1/widget/previews/demo/result') return route.fulfill({ json: [{
        Title: 'Bài mới', Content: '<p>Bài viết</p>'.repeat(10), Keywords: ['Nội dung'], Desc: 'Mô tả', Description: 'SEO', Slug: 'bai-moi',
      }] })
      return route.abort()
    })
    await page.goto('https://widget.test/')
    await page.locator('.launch').click()
    await page.getByRole('button', { name: 'Tải lại' }).click()
    await page.locator('input[name=keyword]').fill('Nội dung')
    const model = page.getByRole('combobox', { name: 'Model AI' })
    await model.press('Enter')
    expect(await model.getAttribute('aria-expanded')).toBe('true')
    expect(await page.locator('.select-option.is-active').evaluate(item => {
      const bounds = item.getBoundingClientRect()
      const list = item.parentElement!.getBoundingClientRect()
      return bounds.top >= list.top && bounds.bottom <= list.bottom
    })).toBe(true)
    await model.press('Escape')
    expect(writes).toBe(0)
    await page.locator('.submit').click()
    await page.locator('.preview-language [role=tab]:focus').waitFor()
    const accept = page.locator('.accept')
    await accept.click()
    await page.locator('.keep:focus').press('Escape')
    await page.locator('.accept:focus').waitFor()
    expect(await page.locator('#title').inputValue()).toBe('Bài cũ')
    // Nếu chỉ còn ảnh trong trình soạn thảo, vẫn phải hỏi trước khi điền.
    await page.locator('#title').evaluate(input => { input.value = '' })
    await page.locator('#content').evaluate(input => { input.value = '<p><img alt="Ảnh cũ"></p>' })
    await accept.click()
    await page.locator('.keep').click()
    await page.locator('.accept:focus').waitFor()
    expect(await page.locator('#content').inputValue()).toContain('Ảnh cũ')
    await accept.click()
    await page.locator('.overwrite').click()
    await page.locator('.toast').waitFor()
    expect(await page.locator('#title').inputValue()).toBe('Bài mới')
    expect(loads).toBe(2)
    expect(writes).toBe(1)

    // Không hỏi lại khi chỉ có đoạn trống do trình soạn thảo tạo sẵn.
    await page.locator('#title').fill('')
    await page.locator('#content').fill('<p><br></p>')
    await page.locator('.launch').click()
    await page.locator('input[name=keyword]').fill('Nội dung')
    await page.locator('.submit').click()
    await accept.click()
    await page.locator('.toast').waitFor()
    expect(await page.locator('#title').inputValue()).toBe('Bài mới')
  } finally {
    await browser.close()
  }
})
