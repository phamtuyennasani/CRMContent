import { expect, test } from 'vitest'
import { imageFileName, legacyMediaId, namedMediaPath, storedImageName } from '../src/media/image-name.ts'

const id = 'de2a0c3e-001a-47fb-88a0-4cbd02c7eac1'
const inline = { slot: 1, articleSlug: 'cach-chon-ten-mien', alt: 'Đối chiếu tên miền' }

test('ảnh đại diện lấy slug bài, ảnh trong bài lấy tên cảnh hoặc alt', () => {
  const description = { ...inline, subject: 'Kiểm TRA   tên miền, còn trống!.WEBP' }
  expect(imageFileName(id, { ...description, slot: 0 })).toBe('cach-chon-ten-mien-4cbd02c7eac1.webp')
  expect(imageFileName(id, description)).toBe('kiem-tra-ten-mien-con-trong-4cbd02c7eac1.webp')
  for (const subject of [undefined, '', '日', '../abc.php', 'C:\\private\\secret', '<img src=x>']) {
    expect(imageFileName(id, { ...inline, subject })).toBe('doi-chieu-ten-mien-4cbd02c7eac1.webp')
  }
  expect(imageFileName(id, { ...inline, alt: '日本語' })).toBe('cach-chon-ten-mien-4cbd02c7eac1.webp')
  expect(imageFileName(id, { ...inline, alt: '', articleSlug: '' })).toBe('anh-minh-hoa-4cbd02c7eac1.webp')
})

test('rút gọn tên theo từ, hai ảnh cùng mô tả vẫn có tên riêng', () => {
  const description = { ...inline, subject: 'Tên miền '.repeat(12) }
  const filename = imageFileName(id, description)
  expect(filename).toBe('ten-mien-'.repeat(6) + 'ten-4cbd02c7eac1.webp')
  expect(filename.length).toBeLessThanOrEqual(78)
  expect(imageFileName(id.slice(0, -1) + '2', description)).not.toBe(filename)
  expect(imageFileName(id, description)).toBe(filename)
})

test('chỉ nhận tên WebP khớp tệp đã lưu, tách biệt URL cũ và mới', () => {
  const filename = imageFileName(id, { ...inline, subject: '12345678-1111-2222-3333' })
  const path = namedMediaPath(filename)!
  expect(legacyMediaId(filename)).toBeUndefined()
  expect(storedImageName(id, path)).toBe(filename)
  expect(storedImageName(id, 'other/' + filename)).toBeNull()
  expect(legacyMediaId(id + '.webp')).toBe(id)
  expect(storedImageName(id, '2026/12/' + id + '.webp')).toBe(id + '.webp')
  for (const bad of ['../' + filename, 'a\\' + filename, filename + '.php', filename.toUpperCase(), '-' + filename]) {
    expect(namedMediaPath(bad)).toBeNull()
  }
})
