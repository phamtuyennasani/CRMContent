// Kiểu tối thiểu để CMS cũng chạy được bộ kiểm tra trong trình duyệt.
type ResearchStatus = 'found' | 'empty' | 'disabled' | 'unavailable'
export interface EditorialContext {
  outline?: {
    questions: string[]
    sections: { heading: string, evidence?: { sourceIndex: number, fact: string, subject?: string, condition?: string }[] }[]
  } | null
  research?: { status: ResearchStatus, sources: { url: string, snippet: string }[] } | null
  summary?: string
}

export interface Passage {
  tag: string
  text: string
  heading: string
}

export interface EditorialReview {
  aeo: {
    direct: boolean
    opening: string
    answers: { index: number, excerpt: string | null }[]
  }
  geo: {
    research: ResearchStatus | 'unknown'
    sources: number
    evidence: { section: number, index: number, sourceIndex: number, inSource: boolean, excerpt: string | null }[]
    warnings: { kind: 'promise' | 'sensitive' | 'number' | 'scope', excerpt: string }[]
    warningCount: number
  }
  reviewRequired: boolean
}

type ReviewInput = EditorialContext & {
  keyword: string
  locale?: string
  title: string
  articleTitle?: string
  description: string
}

const stop = new Set(('là gì và hay có của cho trong ở sao nào những một bao nhiêu như thế làm khi thì được cần phải nên các việc muốn vào để từ theo trên tôi bạn với ra sẽ về cách ' +
  'how why what which who when is are should the do does can i a an in of to for with and or').split(' '))
const lower = (s: string) => s.normalize('NFC').toLowerCase().replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim()
const short = (s: string) => s.length > 260 ? s.slice(0, 257) + '…' : s
const quantities = (s: string) => lower(s).match(/\d+(?:[.,:/-]\d+)*(?:\s*(?:%|°c|đồng|vnd|usd|triệu|tỷ|m[²³]|cm|mm|mg|kg|ml|gam|lít|giờ|phút|ngày|tuần|tháng|năm|days?|weeks?|months?|years?|hours?|g|l)(?!\p{L}))?/gu)?.map(v => v.replace(/\s/g, '')) ?? []
const vague = /(?:hãy cùng|cùng (?:chúng tôi|tìm hiểu)|được (?:rất )?nhiều người quan tâm|trong bài viết này|bài viết (?:này |sau đây )?sẽ|chủ đề (?:hot|nóng)|in this (?:post|article)|let['’]s (?:explore|discover|dive))/iu
const promise = /(?:(?:tăng|giảm|increase|reduce).{0,35}\d{3,}\s*%|an toàn tuyệt đối|không (?:để lại (?:bất kỳ )?tồn dư|làm hư hại kết cấu|có (?:bất kỳ )?rủi ro)|(?:chắc chắn|cam kết|đảm bảo|bảo đảm).{0,50}(?:\d+\s*%|thành công|tăng doanh thu|lên (?:top|hạng)|khỏi bệnh|không (?:có |gây )?rủi ro)|(?:100\s*%|tuyệt đối) (?:hiệu quả|an toàn|thành công)|(?:hiệu quả|an toàn|thành công) 100\s*%|guaranteed? (?:results?|returns?|\d+%)|risk.free|100% (?:safe|effective))/iu
const sensitive = /(?:nhà ở xã hội|(?:điều|khoản) \d+ (?:luật|nghị định)|luật (?:số|nhà ở|hiện hành)|quy định (?:mới|pháp luật|hiện hành)|theo (?:bộ luật|pháp luật)|bắt buộc từ|quy chuẩn an toàn|theo (?:luật|quy định)|nghị định|thông tư|hiệu lực (?:từ|thi hành)|hạn (?:chế )?chuyển nhượng|mức phạt|(?:thi|sát hạch) (?:bằng )?lái xe|giấy phép lái xe|lãi suất|lợi nhuận|liều (?:dùng|lượng)|uống thuốc|điều trị|chữa bệnh|tải trọng (?:sàn|mái)|(?:thuốc|tồn dư) (?:trừ sâu|bảo vệ thực vật)|dosage|medical treatment|under (?:the )?law|interest rate|investment returns?|driving (?:test|licen[sc]e))/iu
const dose = /(?:\d+(?:[,.]\d+)?\s*(?:mg|ml|viên|mcg|µg|iu)(?!\p{L})|\bga3\b|(?:pha|uống|tiêm) .{0,20}\d+\s*(?:g|lít|thìa|giọt)(?!\p{L})|ngưng bón|thời gian cách ly|liều dùng)/iu
const limitation = /(?:chưa (?:có|đủ)|không đủ) (?:nguồn|thông tin|dữ liệu|căn cứ)|insufficient evidence/iu
const negative = /(?:^|[^\p{L}])(?:không|chưa|đừng|cấm|not|never|without|no)(?!\p{L})/iu
const conditions = /(?:^|[^\p{L}])(chỉ khi|nếu|ngoại trừ|trừ (?:khi|trường hợp)|với điều kiện|tối thiểu|tối đa|ít nhất|kể từ|unless|except|only if|at least|at most)(?!\p{L})/iu
/** Giữ cả mốc tính hay ngoại lệ khi AI bỏ trống trường condition của dàn ý. */
function conditionKey(text: string) {
  const line = lower(text)
  const match = conditions.exec(line)
  if (!match) return ''
  const marker = match[1]!
  if (/^(?:tối thiểu|tối đa|ít nhất|at least|at most)$/u.test(marker)) return marker
  const clause = line.slice(match.index + match[0].length).split(/[,.;:!?]/u, 1)[0]!
  return marker + ' ' + clause.trim().split(/\s+/u).slice(0, 4).join(' ')
}
const asksDuration = /bao lâu|thời hạn|(?:mấy|bao nhiêu) (?:giây|phút|giờ|ngày|tuần|tháng|năm)|how long|how many (?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)/iu
const duration = /(?:^|[^\p{L}\p{N}])(?:\d+(?:[.,]\d+)?|nửa|một|hai|ba|bốn|năm|sáu|bảy|tám|chín|mười|mươi|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:giây|phút|giờ|ngày|tuần|tháng|năm|seconds?|minutes?|hours?|days?|weeks?|months?|years?)(?!\p{L})|vô thời hạn|không (?:phải|cần) chờ|ngay sau khi|immediately|indefinitely/iu
// Năm xuất bản, số điều luật hay số thứ tự bước không trả lời câu hỏi về khoảng thời gian.
function matchesQuantity(question: string, answer: string) {
  if (limitation.test(answer)) return true
  if (asksDuration.test(question)) return duration.test(answer)
  return !/bao nhiêu|how (?:many|much)/iu.test(question) || /\d/u.test(answer)
}
const statements = (text: string) => text.split(/(?<=[.!?。！？])\s+|\n+/u).map(s => s.trim()).filter(Boolean)
const substantive = (text: string) => !/[?？]$/u.test(text) && !vague.test(text) && !promise.test(text)
const intersect = (a: Set<string>, b: Set<string>) => {
  let hits = 0
  for (const word of a) if (b.has(word)) hits++
  return hits
}

/** Sàng lọc theo nội dung có thể đối chiếu. Không suy ra "đã xác minh" từ số nguồn, lượt khớp hay điểm SEO. */
export function reviewEditorial(input: ReviewInput, passages: Passage[], imageDescriptions: string[] = []): EditorialReview {
  const segmenter = /^(ja|zh|th|km|lo|my)(-|$)/i.test(input.locale ?? '')
    ? new Intl.Segmenter(input.locale, { granularity: 'word' }) : null
  function terms(text: string) {
    const value = lower(text)
    const tokens = segmenter ? Array.from(segmenter.segment(value)).filter(t => t.isWordLike).map(t => t.segment)
      : value.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? []
    return new Set(tokens.filter(t => !stop.has(t)))
  }

  const topic = terms(input.keyword)
  const blocks = passages.filter(p => p.text && !/^h[1-6]$/.test(p.tag)).map(p => ({
    ...p, words: terms(p.text), context: terms(p.heading + ' ' + p.text),
  }))
  const intro = blocks[0]?.heading === '' && blocks[0].tag === 'p' ? blocks[0].text : ''
  const opening = statements(intro).slice(0, 3).join(' ')
  const mainQuestion = input.outline?.questions?.[0] ?? input.keyword
  const primary = terms(mainQuestion)
  const lead = terms(opening)
  const direct = !!opening && substantive(opening) && lead.size >= 3 && matchesQuantity(mainQuestion, opening)
    && (intersect(topic, lead) > 0 || intersect(primary, lead) > 0 || (!topic.size && !primary.size))
    && [...lead].some(word => !primary.has(word) && !topic.has(word))

  // So khớp theo đoạn. Không tính bản thân câu hỏi trong đề mục là lời giải.
  const answers = (input.outline?.questions ?? []).slice(0, 6).map((question, index) => {
    const wanted = terms(question)
    const specific = new Set([...wanted].filter(word => !topic.has(word)))
    let excerpt: string | null = null
    let best = 0
    for (const block of blocks) {
      if (!wanted.size || !substantive(block.text) || ![...block.words].some(w => !wanted.has(w))) continue
      if (!matchesQuantity(question, block.text)) continue
      const hits = intersect(wanted, block.context)
      if (hits < Math.ceil(wanted.size * 0.45) || (specific.size && !intersect(specific, block.context))) continue
      const score = hits + intersect(wanted, block.words)
      if (score > best) { best = score; excerpt = short(block.text) }
    }
    return { index, excerpt }
  })

  const research = input.research
  const sources = research?.status === 'found' ? research.sources : []
  const notes = (input.outline?.sections ?? []).flatMap((part, section) =>
    (part.evidence ?? []).map(({ sourceIndex, fact, subject, condition }, index) => {
      const source = sources[sourceIndex - 1]
      const snippet = source?.snippet ?? ''
      const words = terms(fact)
      const values = quantities(fact)
      const scope = [subject, condition].filter((s): s is string => Boolean(s)).map(lower)
      const qualifier = conditionKey(fact)
      let similar = false
      const inSource = !!source && /^https?:\/\//i.test(source.url) && words.size >= 2
        && statements(snippet).some(s => {
          if (intersect(words, terms(s)) < Math.ceil(0.65 * words.size)) return false
          similar = true
          const numbers = quantities(s)
          return negative.test(s) === negative.test(fact) && qualifier === conditionKey(s)
            && values.every(value => numbers.includes(value)) && scope.every(phrase => lower(fact).includes(phrase) && lower(s).includes(phrase))
        })
      const social = /(?:^|\.)(?:facebook\.com|tiktok\.com|reddit\.com|instagram\.com|x\.com)$/i.test(URL.parse(source?.url ?? '')?.hostname ?? '')
      return { section, index, sourceIndex, fact, words, values, scope, qualifier, similar, inSource, social, excerpt: null as string | null }
    }))

  const warnings: EditorialReview['geo']['warnings'] = []
  let warningCount = 0
  let reviewRequired = false
  const seen = new Set<string>()
  const warn = (kind: typeof warnings[number]['kind'], value: string) => {
    // Ưu tiên hiển thị lý do giữ bài, kể cả khi trước đó đã có nhiều số liệu cần xem.
    const key = lower(value)
    if (seen.has(key)) return
    seen.add(key)
    warningCount++
    if (kind !== 'number') reviewRequired = true
    if (kind !== 'number' && warnings.length === 10) {
      const replace = warnings.findIndex(w => w.kind === 'number')
      if (replace !== -1) warnings.splice(replace, 1)
    }
    if (warnings.length < 10) warnings.push({ kind, excerpt: short(value) })
  }
  const sensitiveTopic = sensitive.test(input.keyword + ' ' + input.title)
  const sourceAvailable = notes.some(n => n.inSource && !n.social)
  const metadata = [input.articleTitle, input.title, input.description, input.summary].filter((s): s is string => !!s)
  const check = (text: string, heading: string, body: boolean, label = false) => {
    for (const line of statements(text)) {
      const numbers = quantities(line)
      const risk = dose.test(line) || sensitive.test(line) || ((sensitiveTopic || sensitive.test(heading)) &&
        (numbers.length > 0 || /phải |bắt buộc|kể từ |không được|được phép|quy định|must |required /iu.test(line)))
      if (promise.test(line)) { warn('promise', line); continue }
      // Tiêu đề chỉ nêu chủ đề chưa phải là một khẳng định. Kiểm tra các dữ kiện ở phần trả lời riêng.
      if (label && sourceAvailable && !numbers.length && !dose.test(line) && !/phải |bắt buộc|được phép|theo luật|quy định|hiệu lực|must |required /iu.test(line)) continue
      if (/[?？]$/u.test(line) || (limitation.test(line) && !numbers.length)) continue
      if (!notes.length && !risk && !numbers.length) continue
      const words = terms(line)
      let linked = false
      let conflict = false
      for (const note of notes) {
        if (!note.similar || intersect(note.words, words) < Math.max(2, Math.ceil(note.words.size * 0.6))) continue
        if (!note.inSource || negative.test(line) !== negative.test(note.fact) || note.qualifier !== conditionKey(line)
          || !numbers.every(n => note.values.includes(n))
          || note.values.some(n => !numbers.includes(n)) || note.scope.some(s => !lower(line).includes(s))) {
          conflict = true
          continue
        }
        if (body) note.excerpt ??= short(line)
        if (!risk || !note.social) linked = true
      }
      if (!linked && conflict && (numbers.length || risk || body)) warn('scope', line)
      else if (!linked && risk) warn('sensitive', line)
      else if (!linked && numbers.some(v => /[^\d]|^\d{4}$/u.test(v))) warn('number', line)
    }
  }
  // Luôn kiểm tra cả metadata. Một lời hứa trong tiêu đề vẫn phải được duyệt dù nội dung không có lời hứa đó.
  for (const part of [...metadata, ...imageDescriptions]) check(part, '', false, part === input.title || part === input.articleTitle)
  for (const part of passages) {
    const heading = /^h[1-6]$/.test(part.tag)
    check(part.text, part.heading, !heading, heading)
  }
  warnings.sort((a, b) => Number(a.kind === 'number') - Number(b.kind === 'number'))
  const evidence = notes.map(({ section, index, sourceIndex, inSource, excerpt }) => ({ section, index, sourceIndex, inSource, excerpt }))
  return {
    aeo: { direct, opening: short(opening), answers },
    geo: { research: research?.status ?? 'unknown', sources: sources.length, evidence, warnings, warningCount },
    reviewRequired,
  }
}

/** So sánh cùng hai phiên bản. Tránh thay đổi số liệu, đảo nghĩa, bỏ ngoại lệ hoặc đánh mất câu trả lời. */
export function preservesReview(before: EditorialReview, after: EditorialReview, original: string[], revised: string[]) {
  if (before.aeo.direct && !after.aeo.direct) return false
  if (before.aeo.answers.some((a, i) => a.excerpt && !after.aeo.answers[i]?.excerpt)) return false
  if (before.geo.evidence.some((e, i) => e.excerpt && !after.geo.evidence[i]?.excerpt)) return false
  if ((!before.reviewRequired && after.reviewRequired) || after.geo.warningCount > before.geo.warningCount) return false
  if (after.geo.warnings.some(w => !before.geo.warnings.some(old => old.kind === w.kind && old.excerpt === w.excerpt))) return false
  function protectedClaims(parts: string[]) {
    return parts.flatMap(part => statements(lower(part))).filter(sentence =>
      quantities(sentence).length || sensitive.test(sentence) || dose.test(sentence) || negative.test(sentence)
      || conditions.test(sentence) || promise.test(sentence)).sort()
  }
  return JSON.stringify(protectedClaims(original)) === JSON.stringify(protectedClaims(revised))
}
