import sharp from 'sharp'
import { UserError } from '../errors.ts'

/**
 * Logo hoặc khung của website, ghép lên ảnh khi CRM lưu ảnh. Model ảnh không vẽ logo:
 * chữ và logo do AI vẽ thường sai nét và mỗi ảnh một kiểu.
 */

export const overlayModes = ['none', 'logo', 'frame'] as const
export type OverlayMode = typeof overlayModes[number]

/** Vùng hiện ảnh của khung, theo pixel trên khung đã chuẩn hóa (frameSize). */
export interface FrameWindow { left: number, top: number, width: number, height: number }

export type ImageOverlay = { kind: 'logo', png: Buffer } | { kind: 'frame', png: Buffer, window: FrameWindow }

export const overlayFileBytes = 2 * 1024 * 1024
/** Khung được đưa về đúng cỡ ảnh lớn nhất CRM lưu. */
export const frameSize = { width: 1024, height: 576 } as const
export const logoMaxSide = 600
/** Logo nằm góc trên bên trái, vừa trong ô này (tỉ lệ theo cạnh ảnh), cách mép một khoảng. */
export const logoBox = { width: 0.22, height: 0.16, margin: 0.025 } as const

/** Pixel có alpha dưới mức này cần ảnh ở phía sau. */
const solidAlpha = 250
/** Dưới mức này là trong suốt hẳn. */
const clearAlpha = 16

const invalid = (message: string) => new UserError('invalid_input', message)

async function decode(input: Buffer, label: string, formats: readonly string[], formatHint: string) {
  if (!input.length) throw invalid(`Chọn tệp ${label}.`)
  if (input.length > overlayFileBytes) throw invalid(`Tệp ${label} tối đa 2 MB.`)
  try {
    const image = sharp(input, { limitInputPixels: 24_000_000, failOn: 'error' })
    const meta = await image.metadata()
    if (!formats.includes(meta.format)) throw invalid(`Tệp ${label} cần là ${formatHint}.`)
    return { image, meta, ...meta.autoOrient }
  } catch (error) {
    if (error instanceof UserError) throw error
    throw invalid(`Tệp ${label} không phải ảnh hợp lệ.`)
  }
}

/** Logo: PNG, WebP hoặc JPEG. Thu về tối đa 600 px mỗi cạnh, lưu PNG để giữ nền trong suốt. */
export async function normalizeLogo(input: Buffer): Promise<Buffer> {
  const { image, width, height } = await decode(input, 'logo', ['png', 'webp', 'jpeg'], 'PNG, WebP hoặc JPEG')
  if (Math.min(width, height) < 24) throw invalid('Logo cần tối thiểu 24 px mỗi cạnh.')
  return image.autoOrient().resize({ width: logoMaxSide, height: logoMaxSide, fit: 'inside', withoutEnlargement: true }).png().toBuffer()
}

/**
 * Vùng hiện ảnh: các hàng và cột có từ 10% pixel chưa đặc. Ngưỡng này bỏ qua vài pixel lẻ
 * và góc bo ngoài của khung, nhưng vẫn tính dải bán trong suốt chạy ngang ảnh.
 */
async function frameWindow(png: Buffer): Promise<FrameWindow> {
  const { data, info } = await sharp(png).ensureAlpha().extractChannel('alpha').raw().toBuffer({ resolveWithObject: true })
  const { width, height } = info
  const rows = new Uint32Array(height)
  const columns = new Uint32Array(width)
  let clear = 0
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[y * width + x]!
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
    throw invalid('Khung cần có vùng giữa trong suốt để hiện ảnh, rộng và cao ít nhất 40% khung.')
  }
  return { left: horizontal.start, top: vertical.start, width: horizontal.size, height: vertical.size }
}

/** Khung: PNG hoặc WebP tỉ lệ 16:9, từ 1024 × 576 px, có vùng giữa trong suốt. Đưa về đúng 1024 × 576. */
export async function normalizeFrame(input: Buffer): Promise<{ png: Buffer, window: FrameWindow }> {
  const { image, meta, width, height } = await decode(input, 'khung', ['png', 'webp'], 'PNG hoặc WebP có nền trong suốt')
  if (!meta.hasAlpha) throw invalid('Khung cần có vùng giữa trong suốt để hiện ảnh. Xuất khung dạng PNG nền trong suốt.')
  if (width < frameSize.width || height < frameSize.height) throw invalid('Khung cần tối thiểu 1024 × 576 px.')
  if (Math.abs(width / height - 16 / 9) > 0.02) throw invalid('Khung cần đúng tỉ lệ 16:9, ví dụ 1024 × 576 hoặc 1920 × 1080 px.')
  const png = await image.autoOrient().resize({ ...frameSize, fit: 'fill' }).png().toBuffer()
  return { png, window: await frameWindow(png) }
}

/**
 * Đóng logo hoặc lồng khung lên ảnh 16:9 đã cắt. Kết quả giữ nguyên kích thước ảnh.
 * Khung: ảnh được cắt và co cho vừa vùng trong suốt rồi mới phủ khung, nên dải dày của khung không che mất nội dung.
 */
export async function applyOverlay(original: Buffer, overlay: ImageOverlay): Promise<Buffer> {
  const base = sharp(original, { failOn: 'error' })
  const { width, height } = await base.metadata()
  if (overlay.kind === 'logo') {
    const margin = Math.max(1, Math.round(width * logoBox.margin))
    const logo = await sharp(overlay.png).resize({
      width: Math.max(1, Math.round(width * logoBox.width)), height: Math.max(1, Math.round(height * logoBox.height)),
      fit: 'inside', withoutEnlargement: true,
    }).png().toBuffer()
    return base.composite([{ input: logo, left: margin, top: margin }]).webp({ quality: 80 }).toBuffer()
  }
  // Ảnh nhỏ hơn 1024 × 576 (nhà cung cấp trả ảnh nhỏ): co khung và vùng hiện ảnh theo cùng tỉ lệ.
  const scale = width / frameSize.width
  const frame = width === frameSize.width && height === frameSize.height ? overlay.png
    : await sharp(overlay.png).resize({ width, height, fit: 'fill' }).png().toBuffer()
  const left = Math.min(width - 1, Math.floor(overlay.window.left * scale))
  const top = Math.min(height - 1, Math.floor(overlay.window.top * scale))
  const photo = await base.resize({
    width: Math.max(1, Math.min(width - left, Math.ceil(overlay.window.width * scale))),
    height: Math.max(1, Math.min(height - top, Math.ceil(overlay.window.height * scale))),
    fit: 'cover', position: sharp.strategy.attention,
  }).png().toBuffer()
  return sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .composite([{ input: photo, left, top }, { input: frame, left: 0, top: 0 }]).webp({ quality: 80 }).toBuffer()
}

const sampleScene = `<svg xmlns="http://www.w3.org/2000/svg" width="${frameSize.width}" height="${frameSize.height}">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fc4dc"/><stop offset="1" stop-color="#e9efe6"/></linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#sky)"/>
  <circle cx="790" cy="150" r="54" fill="#f6e9c3"/>
  <path d="M0 400 L230 250 L420 380 L610 230 L860 400 L1024 320 L1024 576 L0 576 Z" fill="#7f9d8c"/>
  <path d="M0 470 L300 380 L560 460 L800 400 L1024 450 L1024 576 L0 576 Z" fill="#587a68"/>
</svg>`

/** Ảnh mẫu đã đóng logo hoặc lồng khung, để xem thử trong trang Website. */
export async function overlayPreview(overlay: ImageOverlay): Promise<Buffer> {
  const sample = await sharp(Buffer.from(sampleScene)).webp({ quality: 90 }).toBuffer()
  return sharp(await applyOverlay(sample, overlay)).resize({ width: 640 }).webp({ quality: 78 }).toBuffer()
}
