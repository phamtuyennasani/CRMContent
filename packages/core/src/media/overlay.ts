import sharp, { type OverlayOptions } from 'sharp'
import { UserError } from '../errors.ts'
import {
  findFrameWindow, frameSize, logoBox, logoGeometry, logoMaxSide, logoPlacement, maxLogoSize,
  overlayFileBytes, type FrameWindow, type LogoLayout,
} from './overlay-layout.ts'

export { frameSize, logoBox, logoMaxSide, overlayFileBytes, type FrameWindow, type LogoLayout }
export { overlayModes, type OverlayMode } from './overlay-layout.ts'

/**
 * Logo và khung của website, ghép lên ảnh khi CRM lưu ảnh. Model ảnh không vẽ logo:
 * chữ và logo do AI vẽ thường sai nét và mỗi ảnh một kiểu.
 */

export type LogoOverlay = { kind: 'logo', png: Buffer, layout?: LogoLayout | null }
export type FrameOverlay = { kind: 'frame', png: Buffer, window: FrameWindow }
export type ImageOverlay = LogoOverlay | FrameOverlay | { kind: 'both', logo: LogoOverlay, frame: FrameOverlay }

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

/** Khung: PNG hoặc WebP tỉ lệ 16:9, từ 1024 × 576 px, có vùng giữa trong suốt. Đưa về đúng 1024 × 576. */
export async function normalizeFrame(input: Buffer): Promise<{ png: Buffer, window: FrameWindow }> {
  const { image, meta, width, height } = await decode(input, 'khung', ['png', 'webp'], 'PNG hoặc WebP có nền trong suốt')
  if (!meta.hasAlpha) throw invalid('Khung cần có vùng giữa trong suốt để hiện ảnh. Xuất khung dạng PNG nền trong suốt.')
  if (width < frameSize.width || height < frameSize.height) throw invalid('Khung cần tối thiểu 1024 × 576 px.')
  if (Math.abs(width / height - 16 / 9) > 0.02) throw invalid('Khung cần đúng tỉ lệ 16:9, ví dụ 1024 × 576 hoặc 1920 × 1080 px.')
  const png = await image.autoOrient().resize({ ...frameSize, fit: 'fill' }).png().toBuffer()
  const alpha = await sharp(png).ensureAlpha().extractChannel('alpha').raw().toBuffer()
  return { png, window: findFrameWindow(alpha, 1) }
}

/** Ghép ảnh, khung và logo theo thứ tự từ dưới lên. Chỉ nén WebP một lần, giữ nguyên cỡ ảnh 16:9. */
export async function applyOverlay(original: Buffer, overlay: ImageOverlay): Promise<Buffer> {
  const base = sharp(original, { failOn: 'error' })
  const { width, height } = await base.metadata()
  const frame = overlay.kind === 'both' ? overlay.frame : overlay.kind === 'frame' ? overlay : null
  const logo = overlay.kind === 'both' ? overlay.logo : overlay.kind === 'logo' ? overlay : null
  const layers: OverlayOptions[] = []
  let canvas = base
  if (frame) {
    // Chỉ cắt và thu ảnh gốc cho vừa vùng trong suốt. Logo vẫn dùng tọa độ trên toàn bộ ảnh.
    const scale = width / frameSize.width
    const border = width === frameSize.width && height === frameSize.height ? frame.png
      : await sharp(frame.png).resize({ width, height, fit: 'fill' }).png().toBuffer()
    const left = Math.min(width - 1, Math.floor(frame.window.left * scale))
    const top = Math.min(height - 1, Math.floor(frame.window.top * scale))
    const photo = await base.resize({
      width: Math.max(1, Math.min(width - left, Math.ceil(frame.window.width * scale))),
      height: Math.max(1, Math.min(height - top, Math.ceil(frame.window.height * scale))),
      fit: 'cover', position: sharp.strategy.attention,
    }).png().toBuffer()
    canvas = sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    layers.push({ input: photo, left, top }, { input: border, left: 0, top: 0 })
  }
  if (logo && logo.layout?.opacity !== 0) {
    const mark = sharp(logo.png)
    let { layout } = logo
    const opacity = layout?.opacity ?? 100
    const margin = Math.max(1, Math.round(width * logoBox.margin))
    // Tọa độ tính trên ảnh mẫu 1024 × 576. Cỡ ảnh thật có thể nhỏ hơn và lệch một pixel khi cắt.
    const scale = Math.min(width / frameSize.width, height / frameSize.height)
    let target: { width: number, height: number }
    if (layout?.rotation) {
      const source = await mark.metadata()
      const limit = maxLogoSize(source.width, source.height, layout.rotation, { width, height })
      layout = logoGeometry(source.width, source.height, layout).layout
      const side = Math.max(1, Math.min(limit, Math.round(layout.size * scale)))
      target = { width: side, height: side }
    } else if (layout) {
      const side = Math.max(1, Math.round(layout.size * scale))
      target = { width: Math.min(width, side), height: Math.min(height, side) }
    } else {
      target = { width: Math.max(1, Math.round(width * logoBox.width)), height: Math.max(1, Math.round(height * logoBox.height)) }
    }
    const resized = mark.resize({ ...target, fit: 'inside', withoutEnlargement: true })
    // Chỉ xoay logo, để trống bốn góc cho ảnh và khung bên dưới hiện qua.
    if (layout?.rotation) resized.rotate(layout.rotation, { background: '#00000000' })
    const { data, info } = await resized.ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    // Chỉ nhân kênh alpha sau khi thu ảnh, giữ nền trong suốt và các cạnh đã bán trong suốt.
    if (opacity < 100) {
      for (let i = 3; i < data.length; i += 4) data[i] = Math.round(data[i]! * opacity / 100)
    }
    const left = Math.min(width - info.width, layout ? Math.round(layout.left * width / frameSize.width) : margin)
    const top = Math.min(height - info.height, layout ? Math.round(layout.top * height / frameSize.height) : margin)
    const raw = { width: info.width, height: info.height, channels: info.channels }
    layers.push({ input: data, raw, left, top })
  }
  return layers.length ? canvas.composite(layers).webp({ quality: 80 }).toBuffer() : original
}

/** Bản nhẹ, giữ độ trong suốt để trình duyệt ghép với ảnh mẫu giống như tệp vừa chọn. */
export async function previewLayer(overlay: LogoOverlay | FrameOverlay) {
  const { data, info } = await sharp(overlay.png).resize({ width: 640, withoutEnlargement: true })
    .webp({ quality: 92 }).toBuffer({ resolveWithObject: true })
  const box = overlay.kind === 'frame' ? overlay.window : logoPlacement(info.width, info.height, overlay.layout)
  return { data, box, width: info.width, height: info.height }
}

const sampleScene = `<svg xmlns="http://www.w3.org/2000/svg" width="${frameSize.width}" height="${frameSize.height}">
  <defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#9fc4dc"/><stop offset="1" stop-color="#e9efe6"/></linearGradient></defs>
  <rect width="100%" height="100%" fill="url(#sky)"/>
  <circle cx="790" cy="150" r="54" fill="#f6e9c3"/>
  <path d="M0 400 L230 250 L420 380 L610 230 L860 400 L1024 320 L1024 576 L0 576 Z" fill="#7f9d8c"/>
  <path d="M0 470 L300 380 L560 460 L800 400 L1024 450 L1024 576 L0 576 Z" fill="#587a68"/>
</svg>`

/** Ảnh mẫu đã ghép các lớp đã chọn. */
export async function overlayPreview(overlay: ImageOverlay): Promise<Buffer> {
  const sample = await sharp(Buffer.from(sampleScene)).webp({ quality: 90 }).toBuffer()
  return sharp(await applyOverlay(sample, overlay)).resize({ width: 640 }).webp({ quality: 78 }).toBuffer()
}
