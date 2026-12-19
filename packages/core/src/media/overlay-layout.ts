import { UserError } from '../errors.ts'
import { maxImageHeight, maxImageWidth } from './image-size.ts'

/** Vùng hiện ảnh, theo pixel trên khung đã chuẩn hóa (frameSize). */
export interface FrameWindow { left: number, top: number, width: number, height: number }

export const overlayFileBytes = 2 * 1024 * 1024
export const overlayModes = ['none', 'logo', 'frame', 'both'] as const
export type OverlayMode = typeof overlayModes[number]
export const usesLayer = (mode: OverlayMode, layer: 'logo' | 'frame') => mode === layer || mode === 'both'

/** Khung được đưa về đúng cỡ ảnh lớn nhất CRM lưu. */
export const frameSize = { width: maxImageWidth, height: maxImageHeight } as const
export const logoMaxSide = 600
export const logoMinSize = 16
/** Mặc định ở góc trên bên trái. Lưu một cạnh để không làm méo logo khi điều chỉnh. */
export const logoBox = { width: 0.22, height: 0.16, margin: 0.025 } as const
/** opacity là phần trăm độ đậm của logo gốc. Cài đặt cũ mặc định giữ nguyên 100%. */
export interface LogoLayout { left: number, top: number, size: number, opacity?: number }

export function validLogoLayout(value: unknown): value is LogoLayout {
  if (!value || typeof value !== 'object') return false
  const { left, top, size, opacity } = value as LogoLayout
  return Number.isInteger(left) && left >= 0 && left < frameSize.width
    && Number.isInteger(top) && top >= 0 && top < frameSize.height
    && Number.isInteger(size) && size >= logoMinSize && size <= logoMaxSide
    && (opacity === undefined || (Number.isInteger(opacity) && opacity >= 0 && opacity <= 100))
}

export function maxLogoSize(width: number, height: number) {
  const longest = Math.max(width, height)
  return Math.min(logoMaxSide, longest, Math.floor(longest * frameSize.height / height))
}

/** Vị trí logo trên ảnh mẫu. Giữ nguyên kích thước khi logo nhỏ hơn ô cho phép. */
export function logoPlacement(width: number, height: number, layout?: LogoLayout | null): FrameWindow {
  const margin = Math.round(frameSize.width * logoBox.margin)
  const scale = layout
    ? Math.min(maxLogoSize(width, height), Math.max(logoMinSize, Math.round(layout.size))) / Math.max(width, height)
    : Math.min(1, Math.round(frameSize.width * logoBox.width) / width, Math.round(frameSize.height * logoBox.height) / height)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  return {
    left: Math.max(0, Math.min(frameSize.width - w, Math.round(layout?.left ?? margin))),
    top: Math.max(0, Math.min(frameSize.height - h, Math.round(layout?.top ?? margin))),
    width: w, height: h,
  }
}

/** Pixel có alpha dưới mức này cần ảnh ở phía sau. */
const solidAlpha = 250
/** Dưới mức này là trong suốt hẳn. */
const clearAlpha = 16

/**
 * Vùng hiện ảnh: các hàng và cột có từ 10% pixel chưa đặc. Ngưỡng này bỏ qua vài pixel lẻ
 * và góc bo ngoài của khung, nhưng vẫn tính dải bán trong suốt chạy ngang ảnh.
 * Sharp trả kênh alpha riêng, còn canvas trả cả bốn kênh RGBA.
 */
export function findFrameWindow(data: Uint8Array | Uint8ClampedArray, channels: 1 | 4): FrameWindow {
  const { width, height } = frameSize
  const rows = new Uint32Array(height)
  const columns = new Uint32Array(width)
  let clear = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x + 1) * channels - 1]!
      if (alpha >= solidAlpha) continue
      rows[y]! += 1
      columns[x]! += 1
      if (alpha < clearAlpha) clear += 1
    }
  }
  const span = (counts: Uint32Array, least: number) => {
    const first = counts.findIndex(count => count >= least)
    return first < 0 ? null : { start: first, size: counts.findLastIndex(count => count >= least) - first + 1 }
  }
  const vertical = span(rows, width * 0.1)
  const horizontal = span(columns, height * 0.1)
  if (!vertical || !horizontal || clear < width * height * 0.2 || horizontal.size < width * 0.4 || vertical.size < height * 0.4) {
    throw new UserError('invalid_input', 'Khung cần có vùng giữa trong suốt để hiện ảnh, rộng và cao ít nhất 40% khung.')
  }
  return { left: horizontal.start, top: vertical.start, width: horizontal.size, height: vertical.size }
}
