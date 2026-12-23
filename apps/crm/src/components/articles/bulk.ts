// Tạo nhiều bài một lần: đọc danh sách từ khóa và rải lịch viết. Form và máy chủ dùng chung để xem trước khớp với kết quả.

/** Số bài tối đa mỗi lần, khớp maxBulkJobs của @crm/core. */
export const maxBulk = 50
/** Khoảng cách giữa hai bài trong cùng một ngày (phút). */
export const gaps = [30, 60, 120, 180, 240, 360]
export const maxPerDay = 10

/** Mỗi dòng một từ khóa. Bỏ dòng trống và dòng trùng (không phân biệt hoa thường, khoảng trắng thừa). */
export function parseKeywords(text: string): { keywords: string[], duplicates: number, tooLong: string | null } {
  const seen = new Set<string>()
  const keywords: string[] = []
  let duplicates = 0
  for (const line of text.split(/\r?\n/)) {
    const keyword = line.replace(/\s+/g, ' ').trim()
    if (!keyword) continue
    const key = keyword.toLocaleLowerCase('vi')
    if (seen.has(key)) { duplicates += 1; continue }
    seen.add(key)
    keywords.push(keyword)
  }
  return { keywords, duplicates, tooLong: keywords.find(keyword => keyword.length > 500) ?? null }
}

/** Các bài trong một ngày phải viết xong lượt trước khi sang ngày sau. */
export const fitsInDay = (perDay: number, gapMinutes: number) => (perDay - 1) * gapMinutes < 24 * 60

/** Giờ viết của từng bài: mỗi ngày perDay bài, cách nhau gapMinutes, ngày sau lặp lại đúng các giờ của ngày đầu. */
export function spreadSchedule(start: Date, count: number, perDay: number, gapMinutes: number): Date[] {
  return Array.from({ length: count }, (_, index) =>
    new Date(start.getTime() + Math.floor(index / perDay) * 86_400_000 + (index % perDay) * gapMinutes * 60_000))
}
