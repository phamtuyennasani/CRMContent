export const number = (value: number) => value.toLocaleString('vi-VN')

const zone = 'Asia/Ho_Chi_Minh'
export const date = (value: Date) => value.toLocaleDateString('vi-VN', {
  timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric',
})
export const time = (value: Date) => value.toLocaleTimeString('vi-VN', {
  timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export const dateTime = (value: Date) => `${date(value)} ${time(value)}`
