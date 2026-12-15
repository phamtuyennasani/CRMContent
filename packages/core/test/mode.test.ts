import { expect, test } from 'vitest'
import { canUse, homePath, navigation, roleAllowed } from '../src/mode.ts'

const labels = (mode: 'single' | 'company', role: 'admin' | 'customer') =>
  navigation(mode, role).flatMap(group => group.items.map(item => item.label))

test('chế độ single không có khách hàng, gói, giá', () => {
  expect(labels('single', 'admin')).toEqual(['Thống kê', 'Bài viết', 'Lịch', 'Website', 'Nhà cung cấp API', 'Cài đặt'])
  for (const feature of ['customers', 'pricing', 'plan', 'keywords', 'deliveries', 'workers'] as const) {
    expect(canUse('single', 'admin', feature)).toBe(false)
  }
  expect(roleAllowed('single', 'customer')).toBe(false)
})

test('chế độ company theo menu của brief', () => {
  expect(navigation('company', 'admin').map(group => group.label)).toEqual([null, 'Nội dung', 'Khách hàng', 'AI', 'Hệ thống'])
  expect(labels('company', 'admin')).toContain('Bảng giá')
  expect(labels('company', 'customer')).toEqual(['Bài viết', 'Lịch', 'Website', 'Gói & API key'])
  expect(canUse('company', 'customer', 'customers')).toBe(false)
  expect(canUse('company', 'customer', 'pricing')).toBe(false)
})

test('trang đầu theo vai trò', () => {
  expect(homePath('single', 'admin')).toBe('/')
  expect(homePath('company', 'customer')).toBe('/bai-viet')
})
