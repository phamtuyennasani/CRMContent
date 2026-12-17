import { expect, test } from 'vitest'
import { validateCatalog } from '../src/sites/catalog.ts'

const domain = 'example.com'
const item = { id: 'p1', url: 'https://example.com/hoc-lai-xe', title: 'Học lái xe' }
const legacy = { slug: 'hoc-lai-xe-o-dau-tot-uy-tin', name: 'Học lái xe ở đâu tốt, uy tín?', desc: '' }

test('danh mục vẫn nhận định dạng đầy đủ và đối tượng items', () => {
  const expected = [{ ...item, summary: '', categories: [] }]
  expect(validateCatalog([item], domain)).toEqual(expected)
  expect(validateCatalog({ items: [item], total: 1, next_cursor: null }, domain)).toEqual(expected)
})

test('danh mục website cũ nhận slug, name, desc và ghép URL từ gốc website', () => {
  expect(validateCatalog([legacy], domain, 'https://example.com/crm/script.php')).toEqual([{
    id: legacy.slug, url: `https://example.com/${legacy.slug}`, title: legacy.name, summary: '', categories: [],
  }])
  expect(validateCatalog([{ slug: 'tai-lieu', name: ' Tài liệu ', desc: ' Hướng dẫn học lái xe ' }], domain)).toEqual([{
    id: 'tai-lieu', url: 'https://example.com/tai-lieu', title: 'Tài liệu', summary: 'Hướng dẫn học lái xe', categories: [],
  }])
})

test('danh mục cũ giữ giao thức và cổng của URL danh mục, cho phép thiếu desc', () => {
  expect(validateCatalog({ items: [{ slug: 'thi-ly-thuyet', name: 'Thi lý thuyết' }], total: 1 }, 'localhost:3400', 'http://localhost:3400/crm/script.php')).toEqual([{
    id: 'thi-ly-thuyet', url: 'http://localhost:3400/thi-ly-thuyet', title: 'Thi lý thuyết', summary: '', categories: [],
  }])
})

test('phân biệt giới hạn 2.000 mục với lỗi định dạng', () => {
  const items = Array.from({ length: 2000 }, (_, n) => ({ slug: `bai-${n}`, name: `Bài ${n}` }))
  expect(validateCatalog(items, domain)).toHaveLength(2000)
  expect(() => validateCatalog([...items, { slug: 'bai-them', name: 'Bài thêm' }], domain)).toThrow('Danh mục có 2.001 nội dung, vượt giới hạn 2.000 nội dung.')
  expect(() => validateCatalog([legacy, { slug: 'thieu-ten' }], domain)).toThrow('Nội dung thứ 2 không đúng định dạng.')
  expect(() => validateCatalog({ items: null }, domain)).toThrow('Danh mục cần là mảng JSON hoặc đối tượng chứa mảng items.')
})

test.each(['../khac', '//evil.com', 'https://evil.com', 'bai#anchor', 'bai?x=1', 'bai/khac', '%2e%2e', 'bai\\khac'])(
  'danh mục cũ từ chối slug không phải một đoạn đường dẫn an toàn: %s', slug => {
    expect(() => validateCatalog([{ ...legacy, slug }], domain)).toThrow('Nội dung thứ 1 không đúng định dạng.')
  },
)

test('danh mục cũ vẫn kiểm tra trùng mã, trùng URL và đúng website', () => {
  expect(() => validateCatalog([legacy, legacy], domain)).toThrow(/bị trùng/)
  expect(() => validateCatalog([legacy, { ...item, url: `https://example.com/${legacy.slug}` }], domain)).toThrow(/bị trùng/)
  expect(() => validateCatalog([legacy], domain, 'https://evil.com/script.php')).toThrow(/không thuộc đúng website/)
  expect(() => validateCatalog([{ ...item, url: 'https://evil.com/bai' }], domain)).toThrow(/không thuộc đúng website/)
})

test.each([
  { ...legacy, name: '<b>Học lái xe</b>' },
  { ...legacy, desc: '<script>alert(1)</script>' },
  { ...legacy, name: 'x'.repeat(301) },
  { ...legacy, desc: 'x'.repeat(1201) },
  { ...legacy, extra: true },
  { ...item, title: '' },
])('danh mục tiếp tục kiểm tra văn bản, độ dài và trường thừa', entry => {
  expect(() => validateCatalog([entry], domain)).toThrow('Nội dung thứ 1 không đúng định dạng.')
})

test('danh mục không nhận dữ liệu phân trang hoặc chưa đủ nội dung', () => {
  expect(() => validateCatalog({ items: [legacy], next_cursor: 'trang-2' }, domain)).toThrow(/không hỗ trợ dữ liệu phân trang/)
  expect(() => validateCatalog({ items: [legacy], total: 2 }, domain)).toThrow(/chưa chứa đủ/)
})
