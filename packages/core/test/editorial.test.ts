import { expect, test } from 'vitest'
import { articleTask, normalizeOutline, outlineTask, repairFields, repairTask, translationTask, type Article, type WritingInput } from '../src/writing/prompts.ts'
import { evaluateSeo, evaluateSeoFields, preservesEditorialContent, type SeoInput } from '../src/writing/seo.ts'
import type { ResearchReview } from '../src/writing/research.ts'

const fact = 'Gói dùng thử có thời hạn 30 ngày kể từ khi kích hoạt.'
const source = { title: 'Điều kiện sử dụng', url: 'https://example.org/terms', snippet: fact }
const research: ResearchReview = { status: 'found', sources: [source], query: 'gói dùng thử', checkedAt: '2026-12-21' }
const input: WritingInput = {
  keyword: 'gói dùng thử', locale: 'vi', siteDomain: 'example.org', length: 900, generateImages: false,
  instructions: null, style: 's', tone: 't', research: [source],
}
const raw = {
  questions: ['Thời hạn gói dùng thử là bao lâu?', 'Làm thế nào để hủy gia hạn tự động?'],
  sections: [{ heading: 'Thời hạn', evidence: [{ sourceIndex: 1, fact }] }],
}
const outline = normalizeOutline(raw, input)
const options = { keyword: input.keyword, locale: input.locale, targetWords: input.length, research, outline }
const draft: Article = {
  Title: 'Gói dùng thử', SeoTitle: 'Gói dùng thử và cách hủy gia hạn', Description: 'Gói dùng thử và điều kiện gia hạn.',
  Slug: 'goi-dung-thu', Desc: 'Điều kiện của gói dùng thử.', Keywords: [input.keyword],
  Content: '<p>' + fact + '</p><h2>Hủy gia hạn tự động</h2><p>Để hủy gia hạn tự động, chọn mục quản lý gói.</p>',
}

test('lọc nguồn ngoài phạm vi, lặp hoặc không có dữ kiện mà vẫn giữ dàn ý', () => {
  const section = raw.sections[0]!
  const data = { ...raw, sections: [{ ...section, evidence: [
    null, {}, ...[0, 2, -1, 1.5, '1'].map(sourceIndex => ({ sourceIndex, fact })),
    { sourceIndex: 1, fact: '  ' }, { sourceIndex: 1, fact: 'x'.repeat(261) },
    ...section.evidence, ...section.evidence,
  ] }] }
  expect(normalizeOutline(data, input).sections[0]).toMatchObject(section)
  expect(normalizeOutline(data, { ...input, research: null }).sections[0]?.evidence).toEqual([])
  expect(normalizeOutline(data, { ...input, research: [{ ...source, snippet: ' ' }] }).sections[0]?.evidence).toEqual([])
  expect(JSON.parse(articleTask(input, outline, null).prompt).dàn_ý_nội_bộ.sections[0].evidence).toEqual(section.evidence)
  expect(outlineTask(input).system).toContain('sourceIndex')
  expect(articleTask(input, outline, null).system).toContain('AEO')
  expect(articleTask(input, outline, null).system).toContain('GEO')
})

test('đối chiếu từng câu hỏi với đoạn trả lời và từng dữ kiện với nguồn', () => {
  const report = evaluateSeo(draft, options)
  expect(report.aeo.direct).toBe(true)
  expect(report.aeo.answers.map(a => a.excerpt)).toEqual([fact, expect.stringContaining('quản lý gói')])
  expect(report.geo.evidence).toEqual([{ section: 0, index: 0, sourceIndex: 1, inSource: true, excerpt: fact }])
  expect(report.reviewRequired).toBe(false)
  expect(report.geo.warningCount).toBe(0)
  const missing = evaluateSeo({ ...draft, Content: '<p>Gói dùng thử có một thời hạn nhất định.</p><h2>Hủy gia hạn tự động</h2>' }, options)
  expect(missing.aeo.answers.map(a => a.excerpt)).toEqual([null, null])
  expect(missing.geo.evidence[0]?.excerpt).toBeNull()
  const misleading = evaluateSeo({ ...draft, Content: draft.Content.replace('30 ngày', '30 năm') }, options)
  expect(misleading.geo.warnings[0]?.kind).toBe('scope')
  expect(misleading.reviewRequired).toBe(true)
  expect(misleading.geo.evidence[0]?.excerpt).toBeNull()
  const absent = evaluateSeo(draft, { ...options, research: { ...research, sources: [{ ...source, snippet: 'Chủ đề khác.' }] } })
  expect(absent.geo.evidence[0]?.inSource).toBe(false)
  expect(absent.geo.warningCount).toBeGreaterThan(0)
})

test('hỏi thời hạn cần có khoảng thời gian hoặc giới hạn rõ, không lấy số điều khoản hay năm ban hành', () => {
  for (const text of ['Năm 2027, hãy xem hợp đồng để tra thời hạn gói dùng thử.', 'Xem Điều 89 để biết thời hạn gói dùng thử.']) {
    const report = evaluateSeo({ ...draft, Content: '<p>' + text + '</p>' }, options)
    expect(report.aeo.direct).toBe(false)
    expect(report.aeo.answers[0]?.excerpt).toBeNull()
  }
  for (const text of ['Gói dùng thử có thời hạn ba tháng.', 'Chưa có căn cứ xác định thời hạn gói dùng thử.']) {
    const report = evaluateSeo({ ...draft, Content: '<p>' + text + '</p>' }, options)
    expect(report.aeo.direct).toBe(true)
    expect(report.aeo.answers[0]?.excerpt).toBe(text)
  }
})

test('vẫn phát hiện mốc tính bị đổi hoặc mất khi AI không điền trường điều kiện', () => {
  const short = 'Gói dùng thử có thời hạn 30 ngày.'
  for (const text of [short, fact.replace('kích hoạt', 'đăng ký')]) {
    const result = evaluateSeo({ ...draft, Content: '<p>' + text + '</p>' }, options)
    expect(result.geo.evidence[0]).toMatchObject({ inSource: true, excerpt: null })
    expect(result.geo.warnings[0]?.kind).toBe('scope')
    expect(result.reviewRequired).toBe(true)
  }
  const plan = normalizeOutline({ ...raw, sections: [{ heading: 'Thời hạn', evidence: [{ sourceIndex: 1, fact: short }] }] }, input)
  const incomplete = evaluateSeo({ ...draft, Content: '<p>' + short + '</p>' }, { ...options, outline: plan })
  expect(incomplete.geo.evidence[0]).toMatchObject({ inSource: false, excerpt: null })
  expect(incomplete.reviewRequired).toBe(true)
})

const page: SeoInput = { title: 'Thiết kế web cho người mới bắt đầu', keyword: 'thiết kế web',
  slug: 'thiet-ke-web', description: 'Thiết kế web cho người mới', locale: 'vi',
  contentHtml: '<p>Thiết kế web là quá trình sắp xếp giao diện và điều hướng.</p><h2>Cách làm</h2><p>Phác thảo giao diện.</p>',
}

test('mở bài chung chung, nhắc lại câu hỏi và hứa hẹn bịa đặt đều bị phát hiện dù điểm SEO như cũ', () => {
  const base = evaluateSeoFields(page)
  expect(base.aeo.direct).toBe(true)
  for (const intro of ['Thiết kế web là chủ đề được nhiều người quan tâm. Hãy cùng tìm hiểu.', 'Thiết kế web là gì?',
    'Thiết kế web chắc chắn làm tăng doanh thu 999% cho mọi cửa hàng chỉ sau một ngày.']) {
    const report = evaluateSeoFields({ ...page, contentHtml: '<p>' + intro + '</p><h2>Cách làm</h2><p>Phác thảo giao diện.</p>' })
    expect(report.score).toBe(base.score)
    expect(report.aeo.direct).toBe(false)
    expect(report.reviewRequired).toBe(intro.includes('999%'))
  }
  expect(evaluateSeoFields({ ...page, description: 'An toàn tuyệt đối.' }).reviewRequired).toBe(true)
  expect(evaluateSeoFields({ ...page, contentHtml: '<h2>Thiết kế web</h2><p>Thiết kế web là công việc thiết kế giao diện.</p>' }).aeo.direct).toBe(false)
})

test('tách trạng thái không tra cứu được khỏi khẳng định nhạy cảm cần duyệt', () => {
  for (const status of ['unavailable', 'empty', 'disabled'] as const) {
    const failed = { ...research, status, sources: [] }
    const report = evaluateSeoFields({ ...page, research: failed })
    expect(report.geo).toMatchObject({ research: status, sources: 0 })
    expect(report.reviewRequired).toBe(false)
    for (const text of ['Pha 1g GA3 trong nước.', 'Áp dụng mức phạt theo quy định mới.', 'Kỳ thi lái xe ô tô 2027 có thêm phần mô phỏng.', 'Uống thuốc 20 mg mỗi ngày.']) {
      expect(evaluateSeoFields({ ...page, research: failed, contentHtml: '<p>' + text + '</p>' }).reviewRequired).toBe(true)
    }
  }
})

test('giữ đối tượng và giới hạn áp dụng của dữ kiện, không ghép số từ một câu khác', () => {
  const note = { ...raw.sections[0]!.evidence[0]!, subject: 'Gói dùng thử', condition: 'kể từ khi kích hoạt' }
  const plan = normalizeOutline({ ...raw, sections: [{ heading: 'Gói', evidence: [note] }] }, input)
  const withNote = { ...options, outline: plan }
  expect(plan.sections[0]?.evidence).toEqual([note])
  expect(evaluateSeo(draft, withNote).geo.evidence[0]?.excerpt).toBe(fact)
  for (const Content of [draft.Content.replace('Gói dùng thử', 'Mọi gói'), draft.Content.replace('khi kích hoạt', 'khi đăng ký')]) {
    const result = evaluateSeo({ ...draft, Content }, withNote)
    expect(result.geo.evidence[0]?.excerpt).toBeNull()
    expect(result.geo.warnings.some(w => w.kind === 'scope')).toBe(true)
  }
  const wrong = { ...source, snippet: 'Gói dùng thử có thời hạn 3 ngày kể từ khi kích hoạt. Gói thành viên có 30 ngày.' }
  expect(evaluateSeo(draft, { ...withNote, research: { ...research, sources: [wrong] } }).geo.evidence[0]?.inSource).toBe(false)
})

test('dùng cảnh báo AEO để sửa mở bài khi không có lỗi SEO và giữ bài chưa đủ căn cứ cho người duyệt', () => {
  const weak = { ...draft, Content: draft.Content.replace(fact, 'Gói dùng thử là chủ đề được nhiều người quan tâm.') }
  const report = evaluateSeo(weak, options)
  const plan = repairTask(input, weak, [], outline, report)
  expect(plan.fields).toEqual(['Content'])
  expect(JSON.parse(plan.task.prompt).cảnh_báo_AEO).toMatchObject({ mở_bài_cần_trả_lời_trực_tiếp: true })
  const risk = evaluateSeo({ ...weak, Description: 'Cam kết thành công 100%.' }, options)
  expect(repairTask(input, weak, [], outline, risk).fields).toEqual([])
})

test('bản sửa được cấp dàn ý và nguồn khi sửa nội dung, không được làm mất câu trả lời, số liệu hoặc đảo nghĩa', () => {
  const report = evaluateSeo(draft, options)
  const patch = repairTask(input, draft, report.warnings, outline, report)
  const fields = JSON.parse(patch.task.prompt)
  expect(fields.nghiên_cứu_web[0].trích_đoạn).toBe(fact)
  expect(fields.dàn_ý_nội_bộ).toEqual(outline)
  expect(JSON.parse(repairTask(input, draft, [], outline, report).task.prompt)).not.toHaveProperty('nghiên_cứu_web')
  for (const Content of [draft.Content.replace('30 ngày', '45 ngày'), draft.Content.replace('có thời hạn', 'không có thời hạn'),
    draft.Content.replace('kể từ khi kích hoạt', 'kể từ khi đăng ký'), '<p>' + fact + '</p>']) {
    const revised = { ...draft, Content }
    expect(preservesEditorialContent(report, evaluateSeo(revised, options), draft, revised)).toBe(false)
  }
  const clean = { ...draft, Slug: 'goi-dung-thu-huy-gia-han' }
  expect(preservesEditorialContent(report, evaluateSeo(clean, options), draft, clean)).toBe(true)
})

test('không ép sửa chính tả ngược theo lỗi gõ của từ khóa hoặc theo mốc độ dài', () => {
  const report = evaluateSeoFields({ ...page, keyword: 'kinh nghiệp mua nhà ở xã hội',
    title: 'Kinh nghiệm mua nhà ở xã hội', slug: 'kinh-nghiem-mua-nha-o-xa-hoi' })
  expect(report.findings.find(f => f.key === 'keywordSpelling')).toMatchObject({ advisory: true, repairable: false })
  expect(report.warnings.map(w => w.key)).not.toContain('keywordInTitle')
  expect(repairFields(report.warnings)).not.toContain('Slug')
  expect(repairFields([{ key: 'lengthTitle' }, { key: 'lengthMetaDescription' }])).toEqual([])
})

test('prompt dặn trước những điều bộ chấm tính điểm và đưa mốc ngày cho các bước viết, không cho bản dịch', () => {
  // Bản nháp không theo các lời dặn dưới đây sẽ mất điểm và tốn lượt sửa.
  const failed = (changes: Partial<SeoInput>) => evaluateSeoFields({ ...page, ...changes }).warnings.map(w => w.key)
  expect(failed({ title: 'Giao diện website cho người mới', description: 'Cách dựng giao diện cho người mới.' }))
    .toEqual(expect.arrayContaining(['keywordInTitle', 'keywordInMetaDescription']))
  expect(failed({ contentHtml: page.contentHtml + '<h4>Ghi chú</h4><p>Xem lại bố cục.</p>' })).toContain('headingStructure')
  expect(failed({ contentHtml: page.contentHtml + '<h2>Cách làm</h2><p>Xem lại bố cục.</p>' })).toContain('headingStructure')

  const dated = { ...input, today: '2026-12-21' }
  for (const task of [outlineTask(dated), articleTask(dated, outline, null), repairTask(dated, draft, [], outline).task]) {
    expect(task.system).toContain('SeoTitle và Description đều cần chứa từ khóa chính: nguyên cụm, hoặc đủ các từ của cụm')
    expect(task.system).toContain('mở bài là một đoạn p đứng trước đề mục đầu tiên')
    expect(task.system).toContain('đề mục đầu tiên là h2')
    expect(task.system).toContain('không lặp lại tên đề mục khác')
    expect(task.system).toContain('Khi dữ liệu có ngày_hiện_tại')
    expect(JSON.parse(task.prompt).ngày_hiện_tại).toBe('2026-12-21')
  }
  // Tiếng không tách từ bằng khoảng trắng: bộ chấm chỉ nhận nguyên cụm từ khóa.
  const japanese = articleTask({ ...input, locale: 'ja' }, outline, null).system
  expect(japanese).toContain('đều cần chứa nguyên cụm từ khóa chính')
  expect(japanese).not.toContain('đủ các từ của cụm')
  expect(JSON.parse(articleTask(input, outline, null).prompt)).not.toHaveProperty('ngày_hiện_tại')
  expect(JSON.parse(translationTask(dated, { Title: 'Bài gốc' }).prompt)).not.toHaveProperty('ngày_hiện_tại')
})

test('ghép ảnh không đổi số từ, điểm SEO hoặc câu trả lời và vẫn kiểm tra riêng alt cùng chú thích', () => {
  const first = evaluateSeoFields(page)
  const withImages = evaluateSeoFields({ ...page, coverAlt: 'Bản phác thảo trang chủ', contentHtml: page.contentHtml +
    '<figure><img src="/a.webp" alt="Bản phác thảo màn hình"><figcaption>Thiết kế web an toàn tuyệt đối.</figcaption></figure>' })
  expect(withImages.metrics).toEqual(first.metrics)
  expect(withImages.score).toBe(first.score)
  expect(withImages.aeo).toEqual(first.aeo)
  expect(withImages.reviewRequired).toBe(true)
  expect(withImages.findings.find(f => f.key === 'keywordInImageAlt')?.passed).toBe(true)
  expect(withImages.findings.find(f => f.key === 'imageCaptions')?.passed).toBe(true)
  expect(evaluateSeoFields({ ...page, contentHtml: '<img src="/a.webp">' + page.contentHtml })
    .findings.find(f => f.key === 'keywordInImageAlt')?.passed).toBe(false)
})
