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
/** left/top là góc vùng bao sau khi xoay. size là cạnh dài của logo trước khi xoay.
 * Góc dương theo chiều kim đồng hồ. Logo cũ có góc 0° và độ đậm mặc định 100%. */
export interface LogoLayout { left: number, top: number, size: number, opacity?: number, rotation?: number }

export function validLogoLayout(value: unknown): value is LogoLayout {
  if (!value || typeof value !== 'object') return false
  const { left, top, size, opacity, rotation } = value as LogoLayout
  return Number.isInteger(left) && left >= 0 && left < frameSize.width
    && Number.isInteger(top) && top >= 0 && top < frameSize.height
    && Number.isInteger(size) && size >= logoMinSize && size <= logoMaxSide
    && (opacity === undefined || (Number.isInteger(opacity) && opacity >= 0 && opacity <= 100))
    && (rotation === undefined || (Number.isInteger(rotation) && rotation >= -180 && rotation <= 180))
}

function rotatedSize(width: number, height: number, rotation: number) {
  const angle = rotation * Math.PI / 180
  const cos = Math.abs(Math.cos(angle))
  const sin = Math.abs(Math.sin(angle))
  return { width: width * cos + height * sin, height: width * sin + height * cos }
}

export function maxLogoSize(width: number, height: number, rotation = 0, frame: { width: number, height: number } = frameSize) {
  const longest = Math.max(width, height)
  const bounds = rotatedSize(width, height, rotation)
  const fit = Math.min(frame.width / bounds.width, frame.height / bounds.height)
  return Math.min(logoMaxSide, longest, Math.floor(longest * fit + 1e-9))
}

/** Tính cả kích thước logo lẫn vùng bao để trình duyệt và bộ ghép ảnh cùng giới hạn vị trí. */
export function logoGeometry(width: number, height: number, layout?: LogoLayout | null) {
  const margin = Math.round(frameSize.width * logoBox.margin)
  const rotation = layout?.rotation ?? 0
  const maxSize = maxLogoSize(width, height, rotation)
  const scale = layout
    ? Math.min(maxSize, Math.max(logoMinSize, Math.round(layout.size))) / Math.max(width, height)
    : Math.min(1, Math.round(frameSize.width * logoBox.width) / width, Math.round(frameSize.height * logoBox.height) / height)
  const w = Math.max(1, Math.round(width * scale))
  const h = Math.max(1, Math.round(height * scale))
  const bounds = rotatedSize(w, h, rotation)
  const boxWidth = Math.round(bounds.width)
  const boxHeight = Math.round(bounds.height)
  const left = Math.max(0, Math.min(frameSize.width - boxWidth, Math.round(layout?.left ?? margin)))
  const top = Math.max(0, Math.min(frameSize.height - boxHeight, Math.round(layout?.top ?? margin)))
  return {
    width: w, height: h, maxSize,
    box: { left, top, width: boxWidth, height: boxHeight },
    layout: { left, top, size: Math.max(w, h), opacity: layout?.opacity ?? 100, rotation },
  }
}

export function logoPlacement(width: number, height: number, layout?: LogoLayout | null): FrameWindow {
  return logoGeometry(width, height, layout).box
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
