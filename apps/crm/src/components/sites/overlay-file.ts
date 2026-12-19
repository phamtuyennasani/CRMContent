import { findFrameWindow, frameSize, logoMaxSide, logoPlacement, overlayFileBytes, type FrameWindow } from '@crm/core/overlay-layout'

export const kinds = {
  logo: {
    label: 'Logo', accept: 'image/png,image/webp,image/jpeg',
    format: 'PNG, WebP hoặc JPEG', hint: 'Nên dùng nền trong suốt',
  },
  frame: {
    label: 'Khung ảnh', accept: 'image/png,image/webp',
    format: 'PNG hoặc WebP, giữa trong suốt', hint: 'Tỉ lệ 16:9, từ 1024 × 576 px',
  },
} as const

export type Kind = keyof typeof kinds
export type Layer = { src: string, box: FrameWindow, width: number, height: number }

// Giữ tệp gốc trong ô chọn tệp cho tới khi lưu. Chỉ dùng canvas để dựng bản xem trước.
export async function readLayer(kind: Kind, file: File): Promise<Layer> {
  const { label, accept, format } = kinds[kind]
  if (!file.size) throw new Error('Tệp trống. Hãy chọn ảnh khác')
  if (file.size > overlayFileBytes) throw new Error(`${label} vượt quá 2 MB. Hãy chọn tệp nhỏ hơn`)
  if (file.type && !accept.split(',').includes(file.type)) throw new Error(`Chọn tệp ${format}`)
  const image = await createImageBitmap(file).catch(() => { throw new Error('Không đọc được ảnh. Hãy chọn tệp khác') })
  try {
    const { width, height } = image
    if (kind === 'logo' && Math.min(width, height) < 24) throw new Error('Logo cần tối thiểu 24 px mỗi cạnh')
    if (kind === 'frame') {
      if (width < frameSize.width || height < frameSize.height) throw new Error('Khung cần tối thiểu 1024 × 576 px')
      if (Math.abs(width / height - 16 / 9) > 0.02) throw new Error('Chọn khung có tỉ lệ 16:9')
    }
    // Giữ đủ độ phân giải để kéo to lại sau khi thu nhỏ, giống tệp PNG lưu trên máy chủ.
    const scale = Math.min(1, logoMaxSide / Math.max(width, height))
    const size = kind === 'logo'
      ? { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
      : frameSize
    const canvas = document.createElement('canvas')
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Trình duyệt không thể xem trước ảnh')
    context.drawImage(image, 0, 0, size.width, size.height)
    const box = kind === 'logo' ? logoPlacement(size.width, size.height)
      : findFrameWindow(context.getImageData(0, 0, size.width, size.height).data, 4)
    return { src: canvas.toDataURL('image/webp', 0.92), box, ...size }
  } finally {
    image.close()
  }
}
