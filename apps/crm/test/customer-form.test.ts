import { expect, it } from 'vitest'
import { creditAmount, daysLeft, packageQuota } from '../src/components/customers/format.ts'
import {
  customerField, packageField, paymentField, topupField, validateCustomer, validatePackage, validatePayment, validatePrice, validateTopup,
} from '../src/components/customers/validation.ts'

const form = (fields: Record<string, string>) => {
  const data = new FormData()
  for (const [name, value] of Object.entries(fields)) data.set(name, value)
  return data
}

it('gói dịch vụ theo số bài: cần số ngày, số bài, số ảnh và model; giới hạn mỗi ngày được bỏ trống', () => {
  const articles = (fields: Record<string, string>) => form({ name: 'Cơ bản', kind: 'articles', days: '30', quantity: '30', images: '50', models: 'gpt', imageModels: 'img', ...fields })
  expect(validatePackage(articles({}))).toEqual({})
  expect(validatePackage(articles({ images: '0', daily: '5' }))).toEqual({})
  expect(validatePackage(articles({ name: '', days: '', quantity: '', images: '' }))).toEqual({
    name: 'Nhập tên gói.', days: 'Nhập số ngày.', quantity: 'Nhập số bài.', images: 'Nhập số ảnh, hoặc 0.',
  })
  expect(validatePackage(articles({ days: '0' })).days).toMatch(/từ 1 đến 3\.650/)
  expect(validatePackage(articles({ images: '1.000.001' })).images).toMatch(/từ 0 đến 1\.000\.000/)
  expect(validatePackage(articles({ daily: '31' })).daily).toMatch(/từ 1 đến 30/)
  const noModels = articles({})
  noModels.delete('models')
  noModels.delete('imageModels')
  expect(validatePackage(noModels)).toEqual({
    models: 'Chọn ít nhất một model viết bài cho gói theo số bài.', imageModels: 'Chọn ít nhất một model tạo ảnh, hoặc nhập 0 ảnh.',
  })
  // Không cấp ảnh thì không cần chọn model ảnh.
  noModels.set('models', 'gpt')
  noModels.set('images', '0')
  expect(validatePackage(noModels)).toEqual({})
})

it('gói dịch vụ theo Credit: cần số Credit và giá bán, không cần model', () => {
  const credits = (fields: Record<string, string>) => form({ name: 'Credit', kind: 'credits', days: '30', quantity: '1.000', value: '1.000', ...fields })
  expect(validatePackage(credits({}))).toEqual({})
  expect(validatePackage(credits({ value: '', quantity: '' }))).toEqual({ value: 'Nhập giá bán 1 Credit.', quantity: 'Nhập số Credit.' })
  expect(validatePackage(credits({ daily: '1001' })).daily).toMatch(/từ 1 đến 1\.000/)
})

it('lỗi từ máy chủ về đúng ô của form gói', () => {
  expect([
    'Tên gói "Cơ bản" đã được dùng.', 'Số ngày sử dụng phải là số nguyên', 'Số Credit của gói phải là số nguyên', 'Số bài mỗi ngày phải là số nguyên',
    'Số ảnh của gói phải là số nguyên', 'Chọn ít nhất một model tạo ảnh, hoặc nhập 0 ảnh.', 'Model không tồn tại hoặc không phải model tạo ảnh: a.',
    'Model không tồn tại hoặc không phải model viết bài: a.', 'Không tìm thấy gói.',
  ].map(packageField)).toEqual(['name', 'days', 'quantity', 'daily', 'images', 'imageModels', 'imageModels', 'models', undefined])
  expect(['Chọn gói.', 'Số ảnh mỗi tháng phải là số nguyên từ 1 đến 1.000.000.'].map(customerField)).toEqual(['package', 'imageMonthly'])
})

it('form khách: số ảnh mỗi tháng chỉ kiểm tra với khách không dùng gói', () => {
  const customer = (fields: Record<string, string>) => validateCustomer(form({ name: 'Khách', ...fields }), false)
  expect(customer({ access: 'subscription', images: 'on', imageMonthly: '0' })).toEqual({})
  expect(customer({ access: 'unlimited', images: 'on', imageMonthly: '' })).toEqual({})
  expect(customer({ access: 'unlimited', images: 'on', imageMonthly: '0' }).imageMonthly).toMatch(/từ 1/)
  expect(customer({ access: 'unlimited', start: '15/01/2027', end: '14/01/2027' })).toEqual({ end: 'Ngày hết hạn phải sau ngày bắt đầu.' })
})

it('hiện hạn mức và số ngày còn lại của gói', () => {
  expect(packageQuota({ kind: 'credits', quantity: 1000 })).toBe('1.000 Credit')
  expect([50, 0, null].map(imageLimit => packageQuota({ kind: 'articles', quantity: 30, imageLimit }))).toEqual(['30 bài · 50 ảnh', '30 bài · không tạo ảnh', '30 bài · không giới hạn ảnh'])
  const now = new Date('2026-12-15T03:00:00Z')
  expect([30 * 24, 3, 0, -1].map(hours => daysLeft(new Date(now.getTime() + hours * 3_600_000), now))).toEqual([30, 1, 0, 0])
})

it('Credit mua thêm: đọc số kiểu Việt Nam, trừ bớt cần lý do và không quá phần chưa dùng', () => {
  expect(['1.250,5', '1250,5', '0,25', '12'].map(creditAmount)).toEqual([1250.5, 1250.5, 0.25, 12])
  expect(['', '1.5', '1,234', '-1', '1e3', '12.50'].map(creditAmount)).toEqual(Array(6).fill(null))
  const topup = (fields: Record<string, string>) => {
    const data = new FormData()
    for (const [name, value] of Object.entries({ kind: 'add', credits: '1.000,5', amount: '1.000.500', note: '', ...fields })) data.set(name, value)
    return data
  }
  const valid = topup({})
  expect(validateTopup(valid, 0)).toEqual({})
  // Máy chủ nhận số chuẩn, không có dấu tách hàng nghìn.
  expect([valid.get('credits'), valid.get('amount')]).toEqual(['1000.5', '1000500'])
  expect(validateTopup(topup({ credits: '', amount: '' }), 0)).toEqual({ credits: 'Nhập số Credit.', amount: 'Nhập số tiền, hoặc 0.' })
  expect(validateTopup(topup({ credits: '0' }), 0).credits).toMatch(/lớn hơn 0/)
  expect(validateTopup(topup({ kind: 'subtract', credits: '6' }), 5.5)).toEqual({ credits: 'Khách chỉ còn 5,5 Credit mua thêm.', note: 'Nhập lý do trừ bớt.' })
  expect(validateTopup(topup({ kind: 'subtract', credits: '5,5', amount: '0', note: 'Nhập nhầm' }), 5.5)).toEqual({})
  expect(['Số Credit trừ bớt vượt phần chưa dùng.', 'Số tiền phải là số nguyên', 'Ghi chú tối đa 500 ký tự.', 'Credit mua thêm chỉ dùng cho gói Theo Credit.'].map(topupField))
    .toEqual(['credits', 'amount', 'note', undefined])
})

it('giá gói: bỏ trống được, đổi số có dấu chấm sang số máy chủ nhận', () => {
  const credits = (price: string) => form({ name: 'Pro', kind: 'credits', days: '30', quantity: '100', value: '1.000', price })
  expect(validatePackage(credits(''))).toEqual({})
  expect(validatePackage(credits('0'))).toEqual({})
  expect(validatePackage(credits('1.800.000'))).toEqual({})
  expect(validatePackage(credits('-1')).price).toMatch(/số nguyên/)
  expect(packageField('Giá gói phải là số nguyên từ 0 đến 100.000.000.000.')).toBe('price')
  expect(packageField('Giá bán 1 Credit (đồng) phải là số nguyên')).toBe('value')
  const price = form({ price: '1.800.000', paid: 'on' })
  expect(validatePrice(price)).toEqual({})
  expect(price.get('price')).toBe('1800000')
  expect(validatePrice(form({ price: '' }))).toEqual({})
  expect(validatePrice(form({ price: '', paid: 'on' })).price).toMatch(/Nhập giá phải trả/)
  expect(customerField('Giá phải trả phải là số nguyên từ 0 đến 100.000.000.000.')).toBe('price')
})

it('ghi nhận thanh toán: không nhận quá số còn phải trả, hoàn tiền không quá số đã nhận và phải có lý do', () => {
  const pay = (fields: Record<string, string>) => form({ kind: 'receive', price: '500.000', amount: '300.000', paidOn: '2026-12-15', note: '', ...fields })
  const data = pay({})
  expect(validatePayment(data, 200_000)).toEqual({})
  expect([data.get('price'), data.get('amount')]).toEqual(['500000', '300000'])
  expect(validatePayment(pay({ amount: '300.001' }), 200_000).amount).toMatch(/300\.000 ₫/)
  expect(validatePayment(pay({ price: '100.000' }), 200_000).price).toMatch(/200\.000 ₫ đang giữ/)
  // Đã hoàn bớt thì hạ được giá, để các chu kỳ sau tính giá mới.
  expect(validatePayment(pay({ price: '150.000', amount: '0' }), 200_000, 150_000)).toEqual({})
  expect(validatePayment(pay({ price: '', amount: '', paidOn: '' }), 0)).toEqual({
    price: 'Nhập giá phải trả của chu kỳ này.', amount: 'Nhập số tiền, hoặc 0 nếu chỉ sửa giá.', paidOn: 'Chọn ngày.',
  })
  const refund = (fields: Record<string, string>) => form({ kind: 'refund', amount: '50.000', paidOn: '2026-12-15', note: 'Hoàn', ...fields })
  expect(validatePayment(refund({}), 200_000)).toEqual({})
  expect(validatePayment(refund({ amount: '0', note: ' ' }), 200_000)).toEqual({ amount: 'Số tiền phải lớn hơn 0.', note: 'Nhập lý do.' })
  expect(validatePayment(refund({ amount: '200.001' }), 200_000).amount).toMatch(/còn giữ 200\.000 ₫/)
  expect(validatePayment(refund({ kind: 'correction', amount: '150.001' }), 200_000, 150_000).amount).toMatch(/còn giữ 150\.000 ₫/)
  expect(paymentField('Số tiền nhận vượt phần còn phải trả. Khách còn phải trả 1 đồng.')).toBe('amount')
  expect(paymentField('Giá phải trả không được thấp hơn 1 đồng đã nhận. Ghi hoàn tiền trước.')).toBe('price')
  expect(paymentField('Ngày nhận tiền không được sau hôm nay.')).toBe('paidOn')
})
