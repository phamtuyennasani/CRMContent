import { expect, test } from 'vitest'
import { sanitizeArticleContent } from '../src/writing/article-html.ts'
import { cleanArticle, linksOf } from '../src/writing/article.ts'
import { insertImages } from '../src/writing/compose.ts'
import { imagePromptSuffix, normalizeImagePlans, normalizeOutline, parseGeneratedJson, type WritingInput } from '../src/writing/prompts.ts'

const input: WritingInput = { keyword: 'đàn guitar', tone: 't', style: 's', length: 1000, instructions: null, locale: 'vi', siteDomain: 'a.vn', generateImages: true }

test('đọc JSON AI trả về, kể cả bọc ``` hoặc thêm chữ', () => {
  expect(parseGeneratedJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
  expect(parseGeneratedJson('Đây là kết quả: {"a":2} hết')).toEqual({ a: 2 })
  expect(parseGeneratedJson('"{\\"a\\":3}"')).toEqual({ a: 3 })
  expect(() => parseGeneratedJson('không phải json')).toThrow()
})

test('dàn ý: nhận tên trường lạ, thiếu thì dùng dàn ý dự phòng', () => {
  const outline = normalizeOutline({ outline: { tiêu_đề: 'x', sections: [{ h2: 'Một', word_count: '300' }, 'Hai'] } }, input)
  expect(outline.sections.map(section => section.heading)).toEqual(['Một', 'Hai'])
  expect(outline.sections[0]!.estimatedWords).toBe(300)
  expect(normalizeOutline(null, input).sections).toHaveLength(4)
})

test('3 ảnh: sửa sectionIndex sai hoặc trùng, thiếu prompt thì dùng prompt mẫu', () => {
  const outline = normalizeOutline({ title: 'Học đàn', sections: ['A', 'B', 'C', 'D', 'E'].map(heading => ({ heading })) }, input)
  const plans = normalizeImagePlans({ images: {
    cover: { prompt: 'A warm photo of a wooden acoustic guitar resting on a chair near a window', alt: 'Ảnh: cây đàn guitar' },
    inline: [{ sectionIndex: 9, prompt: 'x', alt: 'a' }, { sectionIndex: 9, prompt: 'y', alt: 'b' }],
  } }, outline)
  expect(plans.map(plan => [plan.slot, plan.sectionIndex])).toEqual([[0, null], [1, 2], [2, 4]])
  expect(plans[0]!.alt).toBe('cây đàn guitar')
  expect(plans.every(plan => plan.prompt.endsWith(imagePromptSuffix))).toBe(true)
  expect(plans[1]!.prompt).toContain('Học đàn: B')
  expect(normalizeImagePlans({}, outline)).toHaveLength(3)
})

test('lọc HTML: bỏ script, ảnh AI tự chèn, liên kết ngoài danh mục', () => {
  const html = '<p>Xin <a href="https://a.vn/x">chào</a> <a href="https://b.vn">b</a></p><script>x</script><img src="https://evil/x.png"><figure><img src="https://crm.vn/media/1.webp" alt="a"></figure>'
  const clean = sanitizeArticleContent(html, { allowedLinks: new Set(['https://a.vn/x']) })
  expect(clean).toBe('<p>Xin <a href="https://a.vn/x">chào</a> <span>b</span></p>')
  expect(sanitizeArticleContent(html, { mediaPrefix: 'https://crm.vn/media/' })).toContain('<figure><img src="https://crm.vn/media/1.webp" alt="a" /></figure>')
  expect(linksOf(clean)).toEqual(['https://a.vn/x'])
})

test('kiểm tra bài AI trả về', () => {
  const article = cleanArticle({ Title: 'T', Content: '<p>Nội dung</p>', Slug: 'Đàn Guitar!', Desc: 'd', Description: 'm', Keywords: 'a, b, a' })
  expect(article).toMatchObject({ SeoTitle: 'T', Slug: 'dan-guitar', Keywords: ['a', 'b'] })
  expect(() => cleanArticle({ Title: 'T', Content: '<script>x</script>', Slug: 's', Desc: 'd', Description: 'm', Keywords: ['a'] })).toThrow(/rỗng/)
  expect(() => cleanArticle({ Title: 'T' })).toThrow(/Content/)
})

test('chèn ảnh sau đoạn đầu của phần đã chọn, không vào bảng hay danh sách', () => {
  const html = '<p>Mở</p><h2>Một</h2><ul><li><p>x</p></li></ul><p>A1</p><p>A2</p><h2>Hai</h2><p>B1</p><h2>Ba đã đổi</h2><table><tr><td><p>t</p></td></tr></table><p>C1</p>'
  const image = (sectionIndex: number, url: string) => ({ sectionIndex, url, alt: 'a "b"', width: 10, height: 5 })
  const result = insertImages(html, [image(1, 'u1'), image(3, 'u3')], ['Một', 'Hai', 'Ba'])
  expect(result).toBe('<p>Mở</p><h2>Một</h2><ul><li><p>x</p></li></ul><p>A1</p><figure><img src="u1" alt="a &quot;b&quot;" width="10" height="5" loading="lazy"></figure><p>A2</p><h2>Hai</h2><p>B1</p><h2>Ba đã đổi</h2><table><tr><td><p>t</p></td></tr></table><p>C1</p><figure><img src="u3" alt="a &quot;b&quot;" width="10" height="5" loading="lazy"></figure>')
  // Hai ảnh cùng một phần: ảnh thứ hai chuyển sang phần khác.
  const same = insertImages(html, [image(2, 'x'), image(2, 'y')], ['Một', 'Hai', 'Ba'])
  expect(same.indexOf('src="x"')).toBeGreaterThan(same.indexOf('B1'))
  expect(same.indexOf('src="y"')).toBeLessThan(same.indexOf('<h2>Hai'))
  expect(insertImages('<h2>X</h2>', [image(1, 'u')], ['X'])).toBe('<h2>X</h2>')
})
