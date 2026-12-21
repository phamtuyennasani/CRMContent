import { join } from 'node:path'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'
import { expect, it, onTestFinished } from 'vitest'

// Mô phỏng website và CRM trong trình duyệt, không cần cơ sở dữ liệu hay API.
async function widgetPage() {
  const bundle = await build({
    entryPoints: [join(import.meta.dirname, '../src/ai-writer.ts')], bundle: true, format: 'iife',
    target: 'es2022', platform: 'browser', loader: { '.css': 'text' }, write: false,
  })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ offline: true, viewport: { width: 568, height: 320 } })
  page.setDefaultTimeout(5_000)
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
    return route.abort()
  })
  return page
}

it.skipIf(process.env.CRM_BROWSER_TESTS !== '1')('nút phản hồi khi rê và nhấp nhanh, tôn trọng chế độ giảm chuyển động', async () => {
  const page = await widgetPage()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.route('**/v1/widget/models', route => route.fulfill({ json: {
    crm_mode: 'single', service: { data: [{ model: '19', display_name: 'Model 19' }] },
  } }))
  await page.goto('https://widget.test/')
  const launch = page.locator('.launch')
  await launch.hover()
  await expect.poll(() => launch.evaluate(el => Number(el.ownerDocument.defaultView.getComputedStyle(el).scale))).toBeGreaterThan(1)
  const tilt = () => launch.locator('svg').evaluate(icon => {
    const view = icon.ownerDocument.defaultView
    return new view.DOMMatrix(view.getComputedStyle(icon).transform).b
  })
  await expect.poll(tilt).toBeLessThan(-.1)
  await launch.click()
  const plus = page.getByRole('button', { name: 'Tăng độ dài' })
  await plus.waitFor()
  const click = () => plus.evaluate(el => {
    el.click()
    for (const animation of el.getAnimations()) if (animation.transitionProperty === 'scale') return true
    return false
  })
  expect(await click()).toBe(true)
  expect(await page.locator('#ai-length').inputValue()).toBe('900')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await click()).toBe(false)
  expect(await page.locator('#ai-length').inputValue()).toBe('1000')
  await page.getByRole('button', { name: 'Đóng', exact: true }).click()
  await launch.hover()
  expect(await launch.locator('svg').evaluate(icon => icon.ownerDocument.defaultView.getComputedStyle(icon).transform)).toBe('none')
})

it.skipIf(process.env.CRM_BROWSER_TESTS !== '1')('hoạt ảnh chạy theo bước viết và dừng khi bật giảm chuyển động', async () => {
  const page = await widgetPage()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  let stage = 'outline'
  await page.route('**/v1/widget/models', route => route.fulfill({ json: {
    crm_mode: 'single', service: { data: [{ model: '19', display_name: 'Model 19' }] },
  } }))
  await page.route(/\/v1\/widget\/previews(\/demo)?$/, route => route.fulfill({ json: {
    job_id: 'demo', status: 'writing', writing_stage: stage,
  } }))
  await page.goto('https://widget.test/')
  await page.locator('.launch').click()
  await page.locator('input[name=keyword]').fill('Nội dung')
  await page.locator('.submit').click()

  // Hiệu ứng hiện cảnh chỉ chạy một lần, các nét trong cảnh phải tiếp tục chuyển động.
  const moving = (step: string) => page.locator(`.stage-illustration [data-scene="${step}"].current`).evaluate(group => {
    for (const animation of group.getAnimations({ subtree: true })) {
      if (animation.effect?.target !== group && animation.effect?.getTiming().iterations === Infinity && animation.playState === 'running') return true
    }
    return false
  })
  expect(await moving('outline')).toBe(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  expect(await moving('outline')).toBe(false)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  stage = 'draft'
  expect(await moving('draft')).toBe(true)
  expect(await page.locator('[data-scene="outline"]').isVisible()).toBe(false)
})

it.skipIf(process.env.CRM_BROWSER_TESTS !== '1')(
  'tải lại model, chọn bằng bàn phím và xác nhận trước khi ghi đè bài một ngôn ngữ', async () => {
    const page = await widgetPage()
    const models = Array.from({ length: 20 }, (_, index) => ({ model: String(index), display_name: `Model ${index}` }))
    let loads = 0
    let writes = 0
    await page.route('**/v1/widget/**', route => {
      const path = new URL(route.request().url()).pathname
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

    // Sự kiện close của cửa sổ đến sau thông báo vài mili giây và trả focus về nút mở. Phải chờ xong: fill('') xóa chữ
    // bằng phím Delete, mất focus giữa chừng thì tiêu đề còn nguyên và widget hỏi ghi đè.
    await page.locator('.launch[aria-expanded=false]').waitFor()

    // Không hỏi lại khi chỉ có đoạn trống do trình soạn thảo tạo sẵn.
    await page.locator('#title').fill('')
    expect(await page.locator('#title').inputValue()).toBe('')
    await page.locator('#content').fill('<p><br></p>')
    await page.locator('.launch').click()
    await page.locator('input[name=keyword]').fill('Nội dung')
    await page.locator('.submit').click()
    await accept.click()
    await page.locator('.toast').waitFor()
    expect(await page.locator('#title').inputValue()).toBe('Bài mới')
  },
)
