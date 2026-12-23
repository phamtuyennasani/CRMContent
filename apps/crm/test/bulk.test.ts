import { expect, test } from 'vitest'
import { fitsInDay, parseKeywords, spreadSchedule } from '../src/components/articles/bulk'

test('danh sách từ khóa: bỏ dòng trống, dòng trùng và khoảng trắng thừa', () => {
  const list = parseKeywords('  cách chọn  đàn guitar \r\n\nCÁCH CHỌN ĐÀN GUITAR\nthay dây đàn\n   \nthay dây đàn\n')
  expect(list.keywords).toEqual(['cách chọn đàn guitar', 'thay dây đàn'])
  expect(list.duplicates).toBe(2)
  expect(list.tooLong).toBeNull()
  expect(parseKeywords('a'.repeat(501)).tooLong).toHaveLength(501)
  expect(parseKeywords('').keywords).toEqual([])
})

test('rải lịch: mỗi ngày đủ số bài, cách nhau đúng khoảng, ngày sau lặp lại giờ của ngày đầu', () => {
  const start = new Date('2027-01-04T01:00:00.000Z')
  const times = spreadSchedule(start, 5, 2, 120).map(time => time.toISOString())
  expect(times).toEqual([
    '2027-01-04T01:00:00.000Z', '2027-01-04T03:00:00.000Z',
    '2027-01-05T01:00:00.000Z', '2027-01-05T03:00:00.000Z',
    '2027-01-06T01:00:00.000Z',
  ])
  expect(spreadSchedule(start, 3, 1, 360).map(time => time.getTime() - start.getTime())).toEqual([0, 86_400_000, 172_800_000])
  expect(spreadSchedule(start, 0, 2, 60)).toEqual([])
})

test('số bài mỗi ngày và khoảng cách phải nằm gọn trong 24 giờ', () => {
  expect(fitsInDay(10, 120)).toBe(true)
  expect(fitsInDay(5, 360)).toBe(false)
  expect(fitsInDay(4, 360)).toBe(true)
  expect(fitsInDay(1, 360)).toBe(true)
})
