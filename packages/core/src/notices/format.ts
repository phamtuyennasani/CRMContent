const zone = 'Asia/Ho_Chi_Minh'

/** "09:05 ngày 25/12/2026" theo giờ Việt Nam. */
export function vietnamTime(at: Date): string {
  const time = at.toLocaleTimeString('vi-VN', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  return `${time} ngày ${at.toLocaleDateString('vi-VN', { timeZone: zone, day: '2-digit', month: '2-digit', year: 'numeric' })}`
}

export const vietnamNumber = (value: number) => Math.floor(value).toLocaleString('vi-VN')
