// Tiền tệ tính bằng số nguyên lớn để không sai số làm tròn của số thực.

/** Chuỗi thập phân không âm → số nguyên đã nhân 10^scale. Trả null nếu sai định dạng hoặc quá nhiều chữ số lẻ. */
export function parseDecimal(value: string | number, scale: number, maxIntegerDigits = 12): bigint | null {
  const text = String(value).trim().replace(',', '.')
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text)
  if (!match) return null
  const [, whole = '', fraction = ''] = match
  if (whole.replace(/^0+/, '').length > maxIntegerDigits || fraction.replace(/0+$/, '').length > scale) return null
  return BigInt(whole + fraction.padEnd(scale, '0').slice(0, scale))
}

/** Chia làm tròn nửa lên (số không âm). */
export function divRound(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n)
}

export function formatDecimal(value: bigint, scale: number): string {
  const text = value.toString().padStart(scale + 1, '0')
  const whole = text.slice(0, text.length - scale)
  const fraction = text.slice(text.length - scale).replace(/0+$/, '')
  return fraction ? `${whole}.${fraction}` : whole
}
