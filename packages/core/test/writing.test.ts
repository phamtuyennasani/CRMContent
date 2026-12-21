import { expect, test } from 'vitest'
import { sanitizeArticleContent } from '../src/writing/article-html.ts'
import { cleanArticle, linkResolver, linksOf, urlsInText } from '../src/writing/article.ts'
import { articleSections, composeInlineImages, figureHtml, imageSections, insertImages } from '../src/writing/compose.ts'
import {
  articleTask, imagePlanPrompt, imagePlanTask, imagePromptSuffix, normalizeImagePlans, normalizeOutline, outlineTask, parseGeneratedJson,
  type ImageArticle, type WritingInput,
} from '../src/writing/prompts.ts'

const input: WritingInput = { keyword: 'đàn guitar', tone: 't', style: 's', length: 1000, instructions: null, locale: 'vi', siteDomain: 'a.vn', generateImages: true }

/** Bài đã viết: mỗi phần là tiêu đề H2, hoặc [tiêu đề, nội dung]. */
const written = (title: string, parts: (string | [string, string])[], summary = 'Tóm tắt bài'): ImageArticle => ({
  title, summary,
  sections: parts.map((part, i) => typeof part === 'string' ? { index: i + 1, heading: part, text: `Nội dung phần ${part}.` } : { index: i + 1, heading: part[0], text: part[1] }),
})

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
  const article = written('Học đàn', ['A', 'B', 'C', 'D', 'E'])
  const plans = normalizeImagePlans({ images: {
    cover: { prompt: 'A warm photo of a wooden acoustic guitar resting on a chair near a window', alt: 'Ảnh: cây đàn guitar' },
    inline: [{ sectionIndex: 9, prompt: 'x', alt: 'a' }, { sectionIndex: 9, prompt: 'y', alt: 'b' }],
  } }, article)
  expect(plans.map(plan => [plan.slot, plan.sectionIndex])).toEqual([[0, null], [1, 2], [2, 4]])
  expect(plans[0]!.alt).toBe('cây đàn guitar')
  expect(plans.every(plan => plan.prompt.endsWith(imagePromptSuffix))).toBe(true)
  expect(plans[1]!.prompt).toContain('Học đàn: B')
  // Ảnh trong bài ghi lại tiêu đề phần lúc soạn; ảnh đại diện thì không.
  expect(plans.map(plan => plan.heading)).toEqual([undefined, 'B', 'D'])
  expect(normalizeImagePlans({}, article)).toHaveLength(3)
  // Bài không có phần nào dùng được vẫn đủ ảnh, dựng theo tiêu đề bài.
  expect(normalizeImagePlans({}, written('Học đàn', []))).toHaveLength(3)
})

test('mô tả ảnh soạn từ bài đã viết, không còn nằm trong yêu cầu dàn ý', () => {
  const body = { intro: 'Mở bài về đàn guitar.', sections: written('T', [['Thay dây', 'Luồn đầu dây qua chốt.'], 'Cất đàn']).sections }
  const task = imagePlanTask(input, { Title: 'Cách chọn đàn', Desc: 'Tóm tắt' }, body)
  expect(task.system).toContain(imagePlanPrompt())
  expect(task.system).toContain('chép câu đó vào quote')
  expect(task.system).toContain('để ảnh không nằm ở cuối bài')
  expect(task.system).toContain('Gọi đúng tên vật thể')
  expect(task.system).toContain('ảnh chụp đời thực')
  expect(task.system).toContain('Bố cục ngang 16:9')
  expect(task.system).toContain('Chỉ đưa người vào khi cần')
  expect(task.system).toContain('đúng nơi nội dung nói tới')
  expect(task.system).toContain('Không đổi bối cảnh về Việt Nam')
  expect(task.system).toContain('không để lộ thông tin cá nhân')
  expect(task.system).toContain('nhiều nhất một ảnh thấy rõ mặt')
  expect(task.system).toContain('"quote"')
  expect(task.system).toContain('"caption"')
  // Một ảnh đại diện thì không nhắc so sánh giữa các ảnh hay câu trích.
  expect(imagePlanPrompt({ cover: true, inline: 0 })).not.toMatch(/giữa các ảnh|Trong cả bài|quote/)
  expect(JSON.parse(task.prompt)).toMatchObject({
    từ_khóa_chính: 'đàn guitar', tiêu_đề: 'Cách chọn đàn', mở_bài: 'Mở bài về đàn guitar.',
    các_phần: [{ sectionIndex: 1, heading: 'Thay dây', nội_dung: 'Luồn đầu dây qua chốt.' }, { sectionIndex: 2, heading: 'Cất đàn', nội_dung: 'Nội dung phần Cất đàn.' }],
  })
  // Phần rất dài chỉ gửi đoạn đầu.
  const long = imagePlanTask(input, { Title: 'T', Desc: 'D' }, { intro: '', sections: [{ index: 1, heading: 'Dài', text: 'chữ '.repeat(2000) }] })
  expect(JSON.parse(long.prompt).các_phần[0].nội_dung).toHaveLength(3000)
  const outline = outlineTask(input)
  expect(outline.system).not.toContain('Trả trường images')
  expect(outline.maxTokens).toBe(outlineTask({ ...input, generateImages: false }).maxTokens)
})

test('chọn ảnh: chỉ ảnh đại diện, chỉ ảnh trong bài hoặc nhiều ảnh trong bài', () => {
  const article = written('Học đàn', ['A', 'B', 'C', 'D', 'E', 'F', 'G'])
  expect(normalizeImagePlans({}, article, { cover: true, inline: 0 }).map(plan => plan.slot)).toEqual([0])
  const inlineOnly = normalizeImagePlans({}, article, { cover: false, inline: 1 })
  expect(inlineOnly.map(plan => [plan.slot, plan.sectionIndex])).toEqual([[1, 4]])
  const many = normalizeImagePlans({ images: { inline: [{ sectionIndex: 3 }, { sectionIndex: 3 }] } }, article, { cover: true, inline: 5 })
  expect(many.map(plan => plan.slot)).toEqual([0, 1, 2, 3, 4, 5])
  const sections = many.slice(1).map(plan => plan.sectionIndex)
  expect(new Set(sections).size).toBe(5)
  expect(sections[0]).toBe(3)
  // Bài ít phần hơn số ảnh: vẫn đủ ảnh, cho phép trùng phần.
  expect(normalizeImagePlans({}, written('Học đàn', ['A', 'B']), { cover: false, inline: 4 })).toHaveLength(4)

  const body = { intro: 'Mở bài.', sections: article.sections }
  const plan = (images?: { cover: boolean, inline: number }) => imagePlanTask({ ...input, ...(images && { images }) }, { Title: 'T', Desc: 'D' }, body)
  const coverOnly = plan({ cover: true, inline: 0 })
  expect(coverOnly.system).toContain('chỉ gồm cover')
  expect(coverOnly.system).not.toContain('"inline"')
  expect(coverOnly.maxTokens).toBeLessThan(plan().maxTokens)
  const four = plan({ cover: false, inline: 4 })
  expect(four.system).toContain('mảng 4 ảnh trong bài')
  expect(four.system).not.toContain('"cover"')
  expect(four.maxTokens).toBeGreaterThan(plan().maxTokens)
  // Không có ảnh trong bài thì bước viết không cần dặn về ảnh.
  const outline = normalizeOutline(null, input)
  expect(articleTask({ ...input, images: { cover: true, inline: 0 } }, outline, null).system).not.toContain('CRM tự chèn ảnh')
  expect(articleTask(input, outline, null).system).toContain('CRM tự chèn ảnh')
})

test('câu trích có thật trong bài quyết định phần được minh họa và được giữ làm chỗ chèn ảnh', () => {
  const article = written('Chăm sóc đàn guitar', [
    ['Lau đàn', 'Dùng khăn mềm lau dọc thớ gỗ sau mỗi buổi tập.'],
    ['Thay dây', 'Luồn đầu dây qua chốt rồi kéo căng trước khi lên dây.'],
    ['Cất đàn', 'Đặt túi hút ẩm trong hộp đàn khi trời nồm.'],
  ])
  const scene = (what: string) => `Close-up of hands ${what} an acoustic guitar on a wooden table at home in Vietnam.`
  const [, first, second] = normalizeImagePlans({ images: { inline: [
    { sectionIndex: 1, quote: 'luồn đầu dây qua chốt rồi kéo căng', prompt: scene('restringing'), alt: 'Luồn dây qua chốt' },
    { sectionIndex: 3, quote: 'Câu này không có trong bài viết', prompt: scene('storing'), alt: 'Cất đàn vào hộp' },
  ] } }, article)
  // AI ghi nhầm phần 1: câu trích nằm ở phần 2 nên ảnh thuộc phần 2.
  expect(first).toMatchObject({ sectionIndex: 2, heading: 'Thay dây', anchor: 'luồn đầu dây qua chốt rồi kéo căng', alt: 'Luồn dây qua chốt' })
  expect(first!.prompt).toContain(scene('restringing'))
  expect(second).toMatchObject({ sectionIndex: 3, heading: 'Cất đàn', alt: 'Cất đàn vào hộp' })
  expect(second).not.toHaveProperty('anchor')
  // Cụm quá ngắn không đủ để định vị.
  const [, short] = normalizeImagePlans({ images: { inline: [{ sectionIndex: 1, quote: 'đầu dây', prompt: scene('cleaning'), alt: 'Lau đàn' }] } }, article, { cover: true, inline: 1 })
  expect(short).toMatchObject({ sectionIndex: 1 })
  expect(short).not.toHaveProperty('anchor')
})

test('khi đổi phần, bỏ cảnh và alt cũ, giữ ảnh hợp lệ ở đúng phần', () => {
  const outline = written('Chọn đàn guitar cho người mới học',
    ['Chọn kích thước', 'Kiểm tra dây đàn', ['Kiểm tra cần đàn', 'Nhìn dọc cần để kiểm tra độ cong'], 'Lưu ý'])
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
  const outline = written(title, [[heading, 'Đặt đàn lên đùi rồi duỗi tay tới phím đầu tiên.']], 'Chọn đàn vừa tầm tay')
  const plans = normalizeImagePlans({}, outline)
  expect(plans[0]!.prompt).toContain(outline.summary)
  // Mô tả dự phòng của ảnh trong bài lấy nội dung thật của phần làm ngữ cảnh.
  expect(plans[1]!.prompt).toContain('Đặt đàn lên đùi rồi duỗi tay tới phím đầu tiên.')
  expect(new Set(plans.map(plan => plan.prompt)).size).toBe(3)
  for (const plan of plans) {
    expect(plan.prompt).toContain(title)
    expect(plan.prompt).toContain('photorealistic snapshot in landscape 16:9')
    expect(plan.prompt).toContain('unaware of the camera')
    expect(plan.prompt).toContain('set in the country or place it refers to')
    expect(plan.prompt).toContain('keeps personal details hidden')
    if (plan.slot) expect(plan.prompt).toContain(heading)
  }
})

test('chú thích riêng cho ảnh trong bài, bỏ thẻ HTML và dùng alt khi chú thích không hợp lệ', () => {
  const outline = written('Học đàn', ['Thay dây', 'Giữ đàn'])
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

test('lấy URL người dùng gõ trong hướng dẫn thêm', () => {
  expect(urlsInText('Chèn link https://a.vn/dich-vu/, và (xem https://a.vn/bang-gia). Thêm https://b.vn/x?y=1; trùng https://a.vn/dich-vu/')).toEqual([
    'https://a.vn/dich-vu/', 'https://a.vn/bang-gia', 'https://b.vn/x?y=1',
  ])
  expect(urlsInText('https://vi.wikipedia.org/wiki/Guitar_(nhạc_cụ)')).toEqual(['https://vi.wikipedia.org/wiki/Guitar_(nh%E1%BA%A1c_c%E1%BB%A5)'])
  expect(urlsInText(null)).toEqual([])
  expect(urlsInText('ftp://a.vn/x javascript:alert(1) https://user:pw@a.vn/x')).toEqual([])
})

test('giữ liên kết AI viết hơi khác URL đã cấp, đổi về đúng URL đã cấp', () => {
  const resolve = linkResolver(['https://a.vn/dich-vu/', 'https://www.a.vn/tin-tức', 'https://b.vn/x'], 'a.vn')
  const html = '<p><a href="https://a.vn/dich-vu">1</a> <a href="http://www.a.vn/dich-vu/">2</a> <a href="/tin-t%E1%BB%A9c">3</a>'
    + ' <a href="https://b.vn/x">4</a> <a href="https://b.vn/x/">5</a> <a href="https://a.vn/khac">6</a> <a href="https://a.vn/dich-vu#gia">7</a></p>'
  const article = cleanArticle({ Title: 'T', Content: html, Slug: 's', Desc: 'd', Description: 'm', Keywords: ['a'] }, { resolveLink: resolve })
  expect(article.Content).toBe('<p><a href="https://a.vn/dich-vu/">1</a> <a href="https://a.vn/dich-vu/">2</a> <a href="https://www.a.vn/tin-tức">3</a>'
    + ' <a href="https://b.vn/x">4</a> <span>5</span> <span>6</span> <span>7</span></p>')
})

test('bài viết: URL trong hướng dẫn thêm được đưa vào yêu cầu chèn liên kết', () => {
  const task = articleTask({ ...input, generateImages: false, requestedLinks: ['https://a.vn/dich-vu'] }, normalizeOutline(null, input), null)
  expect(JSON.parse(task.prompt).liên_kết_người_dùng_yêu_cầu).toEqual(['https://a.vn/dich-vu'])
  expect(task.system).toContain('Chèn mỗi URL đúng một lần')
  expect(articleTask({ ...input, generateImages: false }, normalizeOutline(null, input), null).system).not.toContain('liên_kết_người_dùng_yêu_cầu')
})

test('kiểm tra bài AI trả về', () => {
  const article = cleanArticle({ Title: 'T', Content: '<p>Nội dung</p>', Slug: 'Đàn Guitar!', Desc: 'd', Description: 'm', Keywords: 'a, b, a' })
  expect(article).toMatchObject({ SeoTitle: 'T', Slug: 'dan-guitar', Keywords: ['a', 'b'] })
  expect(() => cleanArticle({ Title: 'T', Content: '<script>x</script>', Slug: 's', Desc: 'd', Description: 'm', Keywords: ['a'] })).toThrow(/rỗng/)
  expect(() => cleanArticle({ Title: 'T' })).toThrow(/Content/)
})

test('bước viết không nhận gợi ý ảnh: ảnh được soạn sau, theo bài đã viết', () => {
  const outline = normalizeOutline(null, input)
  const task = articleTask(input, outline, null)
  expect(JSON.parse(task.prompt)).not.toHaveProperty('ảnh_trong_bài')
  expect(task.system).not.toContain('ảnh_trong_bài')
  expect(articleTask({ ...input, generateImages: false }, outline, null).system).not.toContain('CRM tự chèn ảnh')
})

test('tách bài đã viết thành các phần H2, bỏ hỏi đáp và kết luận, giữ thứ tự H2', () => {
  const html = '<p>Mở bài.</p><h2>Một</h2><p>A &amp; B</p><ul><li>x</li></ul><h2>Câu hỏi thường gặp</h2><p>Hỏi?</p>' +
    '<h2>Ba</h2><h3>Phụ</h3><p>C <strong>đậm</strong></p><h2>Kết luận</h2><p>Hết.</p>'
  expect(articleSections(html)).toEqual({ intro: 'Mở bài.', sections: [
    { index: 1, heading: 'Một', text: 'A & B x' }, { index: 3, heading: 'Ba', text: 'Phụ C đậm' },
  ] })
  // Bài không chia H2: cả bài là một phần.
  expect(articleSections('<p>Một.</p><p>Hai.</p>')).toEqual({ intro: '', sections: [{ index: 1, heading: '', text: 'Một. Hai.' }] })
  expect(articleSections('')).toEqual({ intro: '', sections: [] })
})

test('phần khép lại bài không nhận ảnh khi các phần còn lại vẫn đủ cho mỗi ảnh một phần', () => {
  const html = '<h2>Một</h2><p>Lau đàn bằng khăn mềm sau mỗi buổi tập.</p><h2>Hai</h2><p>B</p><h2>Ba</h2><p>Đặt túi hút ẩm trong hộp đàn khi trời nồm.</p>'
  const body = articleSections(html)
  expect(body.sections.map(section => section.closing)).toEqual([undefined, undefined, true])
  const indexes = (inline: number, sections = body.sections) => imageSections(sections, inline).map(section => section.index)
  expect(indexes(2)).toEqual([1, 2])
  // Không đủ phần cho từng ảnh thì giữ cả phần cuối.
  expect(indexes(3)).toEqual([1, 2, 3])
  // Bài kết bằng kết luận: phần nội dung cuối vẫn còn chữ phía sau nên được giữ.
  expect(indexes(2, articleSections(html + '<h2>Kết luận</h2><p>Hết.</p>').sections)).toEqual([1, 2, 3])

  // AI không được đọc phần khép lại bài, và không ảnh nào được xếp vào đó.
  const sent = JSON.parse(imagePlanTask(input, { Title: 'T', Desc: 'D' }, body).prompt).các_phần
  expect(sent.map((part: { sectionIndex: number }) => part.sectionIndex)).toEqual([1, 2])
  const article = { title: 'Chăm sóc đàn', summary: 'Tóm tắt', sections: body.sections }
  const scene = 'Close-up of a small humidity pack inside an open guitar case on a table at home in Vietnam.'
  const plans = normalizeImagePlans({ images: { inline: [
    { sectionIndex: 3, quote: 'Đặt túi hút ẩm trong hộp đàn khi trời nồm.', prompt: scene, alt: 'Túi hút ẩm' },
  ] } }, article)
  expect(plans.slice(1).map(plan => plan.sectionIndex).sort()).toEqual([1, 2])
  expect(plans.every(plan => !plan.anchor)).toBe(true)
  // Bài 4 phần: ảnh dự phòng nằm ở hai phần giữa.
  const four = articleSections(html.replace('<h2>Ba</h2>', '<h2>Ba</h2><p>C</p><h2>Bốn</h2>')).sections
  expect(normalizeImagePlans({}, { ...article, sections: four }).slice(1).map(plan => plan.sectionIndex)).toEqual([2, 3])
})

test('ảnh nằm ngay sau đoạn chứa câu được minh họa, kể cả khi alt khớp đoạn khác', () => {
  const html = '<h2>Thay dây</h2><p>Chuẩn bị bộ dây mới và kìm cắt.</p><p>Luồn đầu dây qua chốt rồi <em>kéo căng</em> trước khi lên dây.</p>' +
    '<h2>Cất đàn</h2><p>Bộ dây mới để trong hộp.</p>'
  const image = { ...photo(1, 'Bộ dây mới'), heading: 'Thay dây' }
  expect(insertImages(html, [image], [])).toContain('và kìm cắt.</p><figure>')
  const anchored = composeInlineImages(html, [{ ...image, anchor: 'Luồn đầu dây qua chốt rồi kéo căng' }], [])
  expect(anchored.html).toContain('trước khi lên dây.</p><figure>')
  expect(anchored.sections).toEqual([1])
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
  // Đoạn được chọn là đoạn khép lại bài: ảnh nằm ngay trên đoạn, không nằm ở cuối bài.
  expect(result.html).toContain('<h3>Lắp dây</h3><figure><img src="u1"')
  expect(result.html.endsWith('và giữ chặt.</p>')).toBe(true)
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
  // Ảnh của phần cuối nằm trên đoạn khép lại bài.
  expect(result).toBe(html.replace('<p>A1</p>', '<p>A1</p>' + expected('u1')).replace('<p>C1</p>', expected('u3') + '<p>C1</p>'))
  // Hai ảnh cùng một phần: ảnh thứ hai chuyển sang phần khác.
  const same = insertImages(html, [image(2, 'x'), image(2, 'y')], ['Một', 'Hai', 'Ba'])
  expect(same.indexOf('src="x"')).toBeGreaterThan(same.indexOf('B1'))
  expect(same.indexOf('src="y"')).toBeLessThan(same.indexOf('<h2>Hai'))
  expect(insertImages('<h2>X</h2>', [image(1, 'u')], ['X'])).toBe('<h2>X</h2>')
})

test('bài không kết thúc bằng ảnh: đoạn cuối bài nhận ảnh ở phía trên, kể cả khi sau nó chỉ còn khối trống', () => {
  const figure = /<figure>.*?<\/figure>/
  const html = '<h2>Lau đàn</h2><p>Dùng khăn mềm lau dọc thớ gỗ.</p><h2>Cất đàn</h2><p>Nới dây trước khi cất.</p><p>Đặt túi hút ẩm trong hộp đàn.</p>'
  const image = { ...photo(2, 'Túi hút ẩm'), heading: 'Cất đàn', anchor: 'Đặt túi hút ẩm trong hộp đàn' }
  expect(insertImages(html, [image], [])).toMatch(/trước khi cất\.<\/p><figure>.*<\/figure><p>Đặt túi hút ẩm trong hộp đàn\.<\/p>$/)
  expect(insertImages(html + '<p>&nbsp;</p><hr>', [image], [])).toMatch(/<\/figure><p>Đặt túi hút ẩm trong hộp đàn\.<\/p><p>&nbsp;<\/p><hr>$/)
  // Hai ảnh không chồng lên nhau quanh đoạn cuối.
  const two = insertImages(html, [image, { ...photo(2, 'Nới dây'), heading: 'Cất đàn', anchor: 'Nới dây trước khi cất' }], [])
  expect(two.split(figure)).toHaveLength(3)
  expect(two).not.toMatch(/<\/figure><figure>/)
  expect(two.endsWith('</figure>')).toBe(false)
  // Sau đoạn được chọn còn kết luận thì ảnh vẫn nằm ngay sau đoạn.
  expect(insertImages(html + '<h2>Kết luận</h2><p>Hết.</p>', [image], [])).toContain('trong hộp đàn.</p><figure>')
})

test('kiểm tra SEO: mốc ký tự chỉ để tham khảo, nhận từ khóa diễn đạt tự nhiên', async () => {
  const { evaluateSeoFields } = await import('../src/writing/seo.ts')
  const base = {
    keyword: 'công nghệ làm web 2027', title: 'Làm web 2027: công nghệ nào đáng học cho người mới?',
    description: 'x'.repeat(145), slug: 'cong-nghe-lam-web-2027',
    contentHtml: '<p>Công nghệ làm web 2027 thay đổi nhanh với nhiều công cụ mới cho người mới bắt đầu học.</p><h2>Công cụ chính</h2><p>Đoạn thứ hai mô tả các công cụ chính cần biết khi làm web.</p>',
    siteUrl: 'https://a.vn',
  }
  const byKey = (report: ReturnType<typeof evaluateSeoFields>) => Object.fromEntries(report.findings.map(f => [f.key, f]))
  const report = byKey(evaluateSeoFields(base))
  expect(report.lengthMetaDescription).toMatchObject({ applicable: false, advisory: true, passed: true, repairable: false })
  expect(report.lengthTitle).toMatchObject({ applicable: false, advisory: true, passed: true, repairable: false })
  // Đủ các từ theo thứ tự khác vẫn tính là có từ khóa.
  expect(report.keywordInTitle).toMatchObject({ passed: true })
  expect(report.keywordInTitle!.message).toContain('diễn đạt tự nhiên')
  expect(report.keywordInPermalink!.passed).toBe(true)
  const long = byKey(evaluateSeoFields({ ...base, title: 'Tiêu đề '.repeat(12), description: 'Mô tả ngắn.' }))
  expect(long.lengthTitle).toMatchObject({ passed: false, advisory: true, repairable: false })
  expect(long.lengthTitle!.message).toContain('30–60')
  expect(long.lengthMetaDescription).toMatchObject({ passed: false, advisory: true, repairable: false })
  expect(long.lengthMetaDescription!.message).toContain('120–160')
  expect(long.keywordInTitle!.passed).toBe(false)
  const all = [...Object.values(report), ...Object.values(long)].map(f => f.message).join(' ')
  expect(all).not.toMatch(/cũ|tham khảo nội bộ|không phải (giới hạn|yêu cầu) của Google|checklist CRM/i)
})

test('mật độ từ khóa: liệt kê cách gọi tương đương đã dùng, không đếm trùng phần nằm trong cụm từ khóa', async () => {
  const { evaluateSeoFields } = await import('../src/writing/seo.ts')
  const report = evaluateSeoFields({
    keyword: 'thi lái xe ô tô 2027', title: 'Thi lái xe ô tô 2027', description: 'Mô tả', slug: 'thi-lai-xe-o-to-2027',
    contentHtml: '<p>Kế hoạch thi lái xe ô tô 2027 cần chuẩn bị sớm. Năm 2027, việc thi lái xe ô tô sẽ đông người.</p>'
      + '<p>Người học lái xe ô tô nên chọn trung tâm uy tín. Học lái xe ô tô cần kiên nhẫn.</p>',
    relatedKeywords: ['học lái xe ô tô', 'thi lái xe ô tô', 'bằng lái hạng B', 'Thi lái xe ô tô 2027'],
  })
  const density = report.findings.find(f => f.key === 'keywordDensity')!
  expect(report.metrics.keywordOccurrences).toBe(1)
  expect(report.metrics.keywordVariants).toEqual([
    { term: 'học lái xe ô tô', count: 2, kind: 'related' },
    { term: 'thi lái xe ô tô 2027', count: 1, kind: 'reordered' },
  ])
  expect(report.metrics.topicMentions).toBe(4)
  // Bỏ năm vẫn là cùng chủ đề.
  const core = evaluateSeoFields({ keyword: 'thi lái xe ô tô 2027', title: 'T', description: 'D', slug: 's', contentHtml: '<p>Lịch thi lái xe ô tô thay đổi.</p>' })
  expect(core.metrics.keywordVariants).toEqual([{ term: 'thi lái xe ô tô', count: 1, kind: 'core' }])
  expect(core.findings.find(f => f.key === 'keywordDensity')!.message).toContain('"thi lái xe ô tô" (1 lần, không kèm số)')
  expect(density.message).toContain('"học lái xe ô tô" (2 lần)')
  expect(density.message).toContain('1 câu dùng đủ các từ "thi lái xe ô tô 2027" theo thứ tự khác')
  expect(density.message).not.toContain('bằng lái hạng b')
})
