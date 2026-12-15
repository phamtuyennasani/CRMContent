import { expect, test } from 'vitest'
import { sanitizeArticleContent } from '../src/writing/article-html.ts'
import { cleanArticle, linksOf } from '../src/writing/article.ts'
import { composeInlineImages, figureHtml, insertImages } from '../src/writing/compose.ts'
import { articleTask, imagePromptSuffix, normalizeImagePlans, normalizeOutline, outlineImagePrompt, outlineTask, parseGeneratedJson, type WritingInput } from '../src/writing/prompts.ts'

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

test('chỉ yêu cầu ảnh chụp theo chủ đề và từng phần khi bật tạo ảnh', () => {
  const task = outlineTask(input)
  expect(task.system).toContain(outlineImagePrompt)
  expect(task.system).toContain('heading và purpose')
  expect(task.system).toContain('ảnh chụp đời thực')
  expect(task.system).toContain('Bố cục ngang 16:9')
  expect(task.system).toContain('Chỉ đưa người vào khi cần')
  expect(task.system).toContain('"caption"')
  expect(outlineTask({ ...input, generateImages: false }).system).not.toContain(outlineImagePrompt)
})

test('khi đổi phần, bỏ cảnh và alt cũ, giữ ảnh hợp lệ ở đúng phần', () => {
  const outline = normalizeOutline({
    title: 'Chọn đàn guitar cho người mới học',
    sections: ['Chọn kích thước', 'Kiểm tra dây đàn', { heading: 'Kiểm tra cần đàn', purpose: 'Nhìn dọc cần để kiểm tra độ cong' }, 'Lưu ý'],
  }, input)
  const scene = 'Close-up of a guitarist checking the strings on a wooden guitar in a music shop.'
  const strings = { sectionIndex: 2, prompt: scene, alt: 'Kiểm tra dây đàn' }
  const wrong = { sectionIndex: 7, prompt: 'A wide shot of an unrelated concert hall filled with a crowd.', alt: 'Khán phòng', caption: 'Buổi hòa nhạc.' }
  const [, neck, valid] = normalizeImagePlans({ images: { inline: [wrong, strings] } }, outline)
  expect(neck).toMatchObject({ sectionIndex: 3, alt: 'Kiểm tra cần đàn', caption: 'Kiểm tra cần đàn' })
  expect(neck!.prompt).toContain('Nhìn dọc cần để kiểm tra độ cong')
  expect(neck!.prompt).not.toContain('concert hall')
  expect(valid).toMatchObject({ sectionIndex: 2, alt: strings.alt, prompt: scene + ' ' + imagePromptSuffix })
  const [, first, second] = normalizeImagePlans({ images: { inline: [strings, strings] } }, outline)
  expect(first!.prompt).toContain(scene)
  expect(second).toMatchObject({ sectionIndex: 3, alt: 'Kiểm tra cần đàn' })
  expect(second!.prompt).not.toContain(scene)
})

test('ba cảnh dự phòng khác nhau, giữ chi tiết của phần kể cả khi tiêu đề dài', () => {
  const title = 'Cách chọn đàn guitar '.repeat(8).trim()
  const heading = 'Ước lượng chiều dài cần đàn'
  const outline = normalizeOutline({ title, searchIntent: 'Chọn đàn vừa tầm tay', sections: [heading] }, input)
  const plans = normalizeImagePlans({}, outline)
  expect(plans[0]!.prompt).toContain(outline.searchIntent)
  expect(new Set(plans.map(plan => plan.prompt)).size).toBe(3)
  for (const plan of plans) {
    expect(plan.prompt).toContain(title)
    expect(plan.prompt).toContain('photorealistic editorial photograph')
    expect(plan.prompt).toContain('landscape 16:9')
    expect(plan.prompt).toContain('unposed gestures')
    if (plan.slot) expect(plan.prompt).toContain(heading)
  }
})

test('chú thích riêng cho ảnh trong bài, bỏ thẻ HTML và dùng alt khi chú thích không hợp lệ', () => {
  const outline = normalizeOutline({ title: 'Học đàn', sections: ['Thay dây', 'Giữ đàn'] }, input)
  const prompt = 'Close-up of a musician replacing strings on a guitar.'
  const alt = 'Nhạc công thay dây'
  const plans = (caption: unknown) => normalizeImagePlans({ images: {
    cover: { caption: 'Không chèn vào bài.' },
    inline: [{ sectionIndex: 1, prompt, alt, caption }],
  } }, outline)
  const [cover, first] = plans('  <b>Dây đàn</b>\n  &amp; chốt giữ dây.<script>bỏ</script> ')
  expect(cover!.caption).toBeNull()
  expect(first).toMatchObject({ alt, caption: 'Dây đàn & chốt giữ dây.' })
  for (const missing of [undefined, ' ', 0, {}, '<img src=x>', 'a'.repeat(301)]) {
    expect(plans(missing)[1]!.caption).toBe(alt)
  }
})

test('chú thích nằm ngay dưới ảnh, được mã hóa an toàn và không lặp lại trong bản nháp', () => {
  const image = { url: 'https://crm.vn/media/1.webp', alt: 'Đàn & hộp', width: 1024, height: 576 }
  const figure = figureHtml({ ...image, caption: 'A & B <img src=x> "C"' })
  expect(figure).toContain('alt="Đàn &amp; hộp"')
  expect(figure).toContain('loading="lazy"><figcaption>A &amp; B &lt;img src=x&gt; &quot;C&quot;</figcaption></figure>')
  const preview = sanitizeArticleContent(figure, { mediaPrefix: 'https://crm.vn/media/' })
  expect(preview).toContain('<figcaption>A &amp; B &lt;img src=x&gt;')
  expect(preview.match(/<img /g)).toHaveLength(1)
  expect(sanitizeArticleContent('<p>Bài</p>' + figure + '<figcaption>Trùng</figcaption>')).toBe('<p>Bài</p>')
  expect(figureHtml({ ...image, caption: '  ' })).toContain('<figcaption>Đàn &amp; hộp</figcaption>')
  expect(figureHtml({ ...image, alt: '' })).not.toContain('figcaption')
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

test('không gửi gợi ý ảnh cho bước viết khi người dùng tắt tạo ảnh', () => {
  const outline = normalizeOutline(null, input)
  const task = articleTask({ ...input, generateImages: false }, outline, null, normalizeImagePlans(null, outline))
  expect(JSON.parse(task.prompt)).not.toHaveProperty('ảnh_trong_bài')
  expect(task.system).not.toContain('ảnh_trong_bài')
})

const photo = (sectionIndex: number, alt: string) => ({ sectionIndex, url: 'u' + sectionIndex, alt, width: 10, height: 5 })

test('ảnh đi theo đoạn giải thích đúng cảnh khi các mục đổi tên và đảo thứ tự', () => {
  const html = '<p>Mở đầu</p><h2>Giữ đàn khi trời nồm</h2><p>Độ ẩm thay đổi theo mùa.</p>' +
    '<p>Đặt <strong>túi hút ẩm</strong> trong hộp đàn.</p><h2>Chuẩn bị trước khi chơi</h2>' +
    '<p>Chọn bộ dây phù hợp.</p><h3>Lắp dây</h3><p>Luồn đầu dây qua chốt và giữ chặt.</p>'
  const original = ['Thay dây đàn guitar', 'Cất đàn đúng cách']
  const photos = [photo(1, 'Luồn đầu dây qua chốt'), photo(2, 'Túi hút ẩm trong hộp đàn')]
  const result = composeInlineImages(html, photos, original)
  expect(result.sections).toEqual([2, 1])
  expect(result.html).toContain('trong hộp đàn.</p><figure><img src="u2"')
  expect(result.html).toContain('và giữ chặt.</p><figure><img src="u1"')
  expect(result.html.replace(/<figure>.*?<\/figure>/g, '')).toBe(html)
})

test('ảnh có hai lựa chọn nhường vị trí duy nhất phù hợp cho ảnh còn lại', () => {
  const html = '<h2>Bộ dụng cụ</h2><p>Nhiệt kế điện tử và ẩm kế cơ học.</p>' +
    '<h2>Đo tại nhà</h2><p>Chọn nhiệt kế điện tử.</p>'
  const result = composeInlineImages(html, [photo(1, 'Nhiệt kế điện tử'), photo(2, 'Ẩm kế cơ học')], [])
  expect(result.sections).toEqual([2, 1])
  expect(result.html).toContain('cơ học.</p><figure><img src="u2"')
})

test('tránh mở bài, FAQ, kết luận, đoạn trống và không tách lời dẫn khỏi danh sách', () => {
  const html = '<p>Kiểm tra độ cong cần đàn.</p><h2>Thực hành</h2><p>&nbsp;</p>' +
    '<p>Kiểm tra độ cong cần đàn:</p><ol><li><p>Kiểm tra độ cong cần đàn.</p></li></ol>' +
    '<p>Nhìn dọc theo cần từ phía ngựa đàn.</p><h2>Câu hỏi thường gặp</h2><p>Kiểm tra độ cong cần đàn.</p>' +
    '<h2>Kết luận</h2><p>Kiểm tra độ cong cần đàn.</p>'
  const result = insertImages(html, [photo(1, 'Kiểm tra độ cong cần đàn')], [])
  expect(result).toContain('từ phía ngựa đàn.</p><figure>')
  expect(result).toContain('cần đàn:</p><ol>')
})

test('bài không có H2 dùng nội dung đoạn, mỗi đoạn nhận tối đa một ảnh', () => {
  const html = '<p>Giới thiệu.</p><p>Lau mặt đàn bằng khăn mềm.</p><p>Cất đàn.</p>'
  const first = photo(1, 'Khăn mềm')
  expect(insertImages(html, [first], [])).toContain('bằng khăn mềm.</p><figure>')
  const short = insertImages('<p>Hộp đựng đàn.</p>', [first, photo(2, 'Hộp đựng đàn')], [])
  expect(short.match(/<figure>/g)).toHaveLength(1)
  expect(short).toContain('src="u2"')
})

test('khi thiếu chi tiết phân biệt, chèn sau đoạn đầu của phần đã chọn, không vào bảng hay danh sách', () => {
  const html = '<p>Mở</p><h2>Một</h2><ul><li><p>x</p></li></ul><p>A1</p><p>A2</p><h2>Hai</h2><p>B1</p><h2>Ba đã đổi</h2><table><tr><td><p>t</p></td></tr></table><p>C1</p>'
  const image = (sectionIndex: number, url: string) => ({ sectionIndex, url, alt: 'a "b"', width: 10, height: 5 })
  const result = insertImages(html, [image(1, 'u1'), image(3, 'u3')], ['Một', 'Hai', 'Ba'])
  const expected = (src: string) => '<figure><img src="' + src + '" alt="a &quot;b&quot;" width="10" height="5" loading="lazy"><figcaption>a &quot;b&quot;</figcaption></figure>'
  expect(result).toBe(html.replace('<p>A1</p>', '<p>A1</p>' + expected('u1')) + expected('u3'))
  // Hai ảnh cùng một phần: ảnh thứ hai chuyển sang phần khác.
  const same = insertImages(html, [image(2, 'x'), image(2, 'y')], ['Một', 'Hai', 'Ba'])
  expect(same.indexOf('src="x"')).toBeGreaterThan(same.indexOf('B1'))
  expect(same.indexOf('src="y"')).toBeLessThan(same.indexOf('<h2>Hai'))
  expect(insertImages('<h2>X</h2>', [image(1, 'u')], ['X'])).toBe('<h2>X</h2>')
})
