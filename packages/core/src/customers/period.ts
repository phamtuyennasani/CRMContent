// Ngày và tháng của hạn mức tính theo giờ Việt Nam (UTC+7, không đổi giờ mùa hè), theo giờ hẹn.

const offsetMs = 7 * 60 * 60 * 1000

/** "YYYY-MM-DD" theo giờ Việt Nam. */
export function vietnamDay(at: Date): string {
  return new Date(at.getTime() + offsetMs).toISOString().slice(0, 10)
}

/** Thời điểm 00:00 giờ Việt Nam của ngày đó. */
export function startOfVietnamDay(day: string): Date {
  return new Date(Date.parse(`${day}T00:00:00Z`) - offsetMs)
}

export interface QuotaPeriods {
  day: string
  /** Ngày đầu tháng, "YYYY-MM-01". */
  monthStart: string
  /** Ngày đầu tháng sau. */
  nextMonthStart: string
  dayResetsAt: Date
  monthResetsAt: Date
}

export function periodsOf(at: Date): QuotaPeriods {
  const day = vietnamDay(at)
  const [year, month] = day.split('-').map(Number) as [number, number]
  const monthStart = `${day.slice(0, 7)}-01`
  const next = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10)
  const tomorrow = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  return { day, monthStart, nextMonthStart: next, dayResetsAt: startOfVietnamDay(tomorrow), monthResetsAt: startOfVietnamDay(next) }
}

/** Cột DATE: truyền nửa đêm UTC để MySQL nhận đúng ngày, không cắt giờ. */
export const dateValue = (day: string) => new Date(`${day}T00:00:00Z`)
export const dayOf = (value: Date) => value.toISOString().slice(0, 10)
