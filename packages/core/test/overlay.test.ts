import sharp from 'sharp'
import { expect, test } from 'vitest'
import { applyOverlay, frameSize, normalizeFrame, normalizeLogo, overlayPreview } from '../src/media/overlay.ts'
import { findFrameWindow, logoGeometry, logoPlacement } from '../src/media/overlay-layout.ts'

const solid = (width: number, height: number, background: string, format: 'png' | 'webp' | 'jpeg' = 'png') =>
  sharp({ create: { width, height, channels: 4, background } })[format]().toBuffer()

/** Khung màu đỏ có ô trong suốt ở giữa. */
async function frameFile(size: { width: number, height: number }, hole: { left: number, top: number, width: number, height: number }) {
  const mask = await sharp({ create: { width: hole.width, height: hole.height, channels: 4, background: '#000000' } }).png().toBuffer()
  return sharp({ create: { ...size, channels: 4, background: '#cc0000' } })
    .composite([{ input: mask, left: hole.left, top: hole.top, blend: 'dest-out' }]).png().toBuffer()
}

const pixel = async (image: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(image).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const at = (y * info.width + x) * info.channels
  return [data[at]!, data[at + 1]!, data[at + 2]!]
}
const near = (color: number[], target: number[], tolerance = 40) => color.every((value, i) => Math.abs(value - target[i]!) <= tolerance)

test('logo: nhận PNG, WebP, JPEG; thu về tối đa 600 px; từ chối tệp sai', async () => {
  const logo = await normalizeLogo(await solid(1200, 400, '#0044cc'))
  expect(await sharp(logo).metadata()).toMatchObject({ format: 'png', width: 600, height: 200 })
  // Logo nhỏ giữ nguyên cỡ.
  expect(await sharp(await normalizeLogo(await solid(120, 40, '#0044cc', 'webp'))).metadata()).toMatchObject({ width: 120, height: 40 })
  await normalizeLogo(await solid(100, 100, '#0044cc', 'jpeg'))
  await expect(normalizeLogo(Buffer.from('không phải ảnh'))).rejects.toThrow('không phải ảnh hợp lệ')
  await expect(normalizeLogo(Buffer.alloc(0))).rejects.toThrow('Chọn tệp logo')
  await expect(normalizeLogo(await solid(100, 10, '#0044cc'))).rejects.toThrow('tối thiểu 24 px')
  await expect(normalizeLogo(Buffer.alloc(2 * 1024 * 1024 + 1))).rejects.toThrow('tối đa 2 MB')
  await expect(normalizeLogo(await sharp({ create: { width: 50, height: 50, channels: 3, background: '#fff' } }).gif().toBuffer())).rejects.toThrow('PNG, WebP hoặc JPEG')
})

test('khung: đưa về 1024 × 576, tự dò vùng trong suốt, từ chối khung sai tỉ lệ hoặc không có vùng trống', async () => {
  // Khung 1920 × 1080: viền 60 px, dải dày 240 px ở đáy.
  const file = await frameFile({ width: 1920, height: 1080 }, { left: 60, top: 60, width: 1800, height: 780 })
  const frame = await normalizeFrame(file)
  expect(await sharp(frame.png).metadata()).toMatchObject({ format: 'png', ...frameSize, hasAlpha: true })
  // 60/1920 × 1024 = 32; 780/1080 × 576 = 416.
  expect(Math.abs(frame.window.left - 32)).toBeLessThanOrEqual(1)
  expect(Math.abs(frame.window.top - 32)).toBeLessThanOrEqual(1)
  expect(Math.abs(frame.window.width - 960)).toBeLessThanOrEqual(2)
  expect(Math.abs(frame.window.height - 416)).toBeLessThanOrEqual(2)

  await expect(normalizeFrame(await solid(1024, 576, '#cc0000'))).rejects.toThrow('vùng giữa trong suốt')
  await expect(normalizeFrame(await sharp({ create: { width: 1024, height: 576, channels: 3, background: '#c00' } }).png().toBuffer())).rejects.toThrow('vùng giữa trong suốt')
  await expect(normalizeFrame(await frameFile({ width: 1200, height: 1200 }, { left: 100, top: 100, width: 1000, height: 1000 }))).rejects.toThrow('tỉ lệ 16:9')
  await expect(normalizeFrame(await frameFile({ width: 640, height: 360 }, { left: 20, top: 20, width: 600, height: 320 }))).rejects.toThrow('tối thiểu 1024 × 576')
  // Lỗ quá nhỏ không đủ để hiện ảnh.
  await expect(normalizeFrame(await frameFile({ width: 1024, height: 576 }, { left: 400, top: 200, width: 200, height: 100 }))).rejects.toThrow('vùng giữa trong suốt')
  await expect(normalizeFrame(await solid(1024, 576, '#c00', 'jpeg'))).rejects.toThrow('PNG hoặc WebP')
})

test('xem trước dùng cùng vùng trong suốt cho dữ liệu RGBA của canvas và kênh alpha của Sharp', async () => {
  const hole = { left: 32, top: 24, width: 912, height: 384 }
  const frame = await frameFile(frameSize, hole)
  const pixels = await sharp(frame).ensureAlpha().raw().toBuffer()
  expect(findFrameWindow(new Uint8ClampedArray(pixels), 4)).toEqual(hole)
  expect((await normalizeFrame(frame)).window).toEqual(hole)
})

test('xem trước vừa cả logo ngang và dọc, không phóng to logo nhỏ', () => {
  expect(logoPlacement(300, 100)).toEqual({ left: 26, top: 26, width: 225, height: 75 })
  expect(logoPlacement(100, 200)).toEqual({ left: 26, top: 26, width: 46, height: 92 })
  expect(logoPlacement(48, 32)).toEqual({ left: 26, top: 26, width: 48, height: 32 })
})

test('kéo logo tới mép và đổi kích thước giữ tỉ lệ trên ảnh mẫu và ảnh nhỏ', async () => {
  const layout = { left: 904, top: 536, size: 120 }
  expect(logoPlacement(600, 200, { left: 1110, top: 560, size: 120 }))
    .toEqual({ left: 904, top: 536, width: 120, height: 40 })
  expect(logoPlacement(300, 600, { left: -12, top: 200, size: 600 }))
    .toEqual({ left: 0, top: 0, width: 288, height: 576 })
  expect(logoPlacement(48, 24, { left: 0, top: 0, size: 200 }))
    .toEqual({ left: 0, top: 0, width: 48, height: 24 })
  const png = await normalizeLogo(await solid(2400, 800, '#0000ff'))
  for (const scale of [1, 0.5]) {
    const photo = await solid(1024 * scale, 576 * scale, '#00aa44', 'webp')
    const stamped = await applyOverlay(photo, { kind: 'logo', png, layout })
    expect(near(await pixel(stamped, 1000 * scale, 560 * scale), [0, 0, 255])).toBe(true)
    expect(near(await pixel(stamped, 890 * scale, 560 * scale), [0, 170, 68])).toBe(true)
    expect(near(await pixel(stamped, 1000 * scale, 520 * scale), [0, 170, 68])).toBe(true)
  }
})

test('vùng bao logo xoay nằm trọn trong ảnh và không đổi tỉ lệ', () => {
  const layout = { left: 980, top: 560, size: 600 }
  expect(logoPlacement(600, 200, { ...layout, rotation: 90 })).toEqual({ left: 832, top: 0, width: 192, height: 576 })
  expect(logoGeometry(600, 600, { ...layout, rotation: -45 })).toMatchObject({
    width: 407, height: 407, box: { left: 448, top: 0, width: 576, height: 576 },
  })
  for (let rotation = -180; rotation <= 180; rotation++) {
    const box = logoPlacement(590, 512, { ...layout, rotation })
    expect(box.left + box.width).toBeLessThanOrEqual(frameSize.width)
    expect(box.top + box.height).toBeLessThanOrEqual(frameSize.height)
  }
})

test('góc dương xoay theo chiều kim đồng hồ, giữ độ mờ và các góc trong suốt trên ảnh nhỏ', async () => {
  const png = await normalizeLogo(await solid(200, 40, '#0000ff', 'jpeg'))
  const layout = { left: 200, top: 100, size: 200, opacity: 50 }
  for (const scale of [1, 0.5]) {
    const photo = await solid(1024 * scale, 576 * scale, '#ffffff')
    const stamp = (rotation?: number) => applyOverlay(photo, { kind: 'logo', png, layout: { ...layout, rotation } })
    expect(await stamp(0)).toEqual(await stamp())
    for (const rotation of [-45, 45]) {
      const stamped = await stamp(rotation)
      const at = (x: number, y: number) => pixel(stamped, x * scale, y * scale)
      expect(near(await at(240, rotation > 0 ? 140 : 230), [128, 128, 255], 12)).toBe(true)
      expect(near(await at(240, rotation > 0 ? 230 : 140), [255, 255, 255], 10)).toBe(true)
    }
  }
})

test('logo lớn xoay sát mép vẫn ghép được với khung, kể cả khi làm tròn trên ảnh nhỏ', async () => {
  const png = await normalizeLogo(await solid(600, 600, '#0000ff'))
  const frame = await normalizeFrame(await frameFile(frameSize, { left: 50, top: 40, width: 924, height: 496 }))
  const layout = { left: 448, top: 0, size: 600, rotation: 45 }
  for (const [width, height] of [[1024, 576], [512, 288], [96, 54]] as const) {
    const photo = await solid(width, height, '#00aa44')
    const stamped = await applyOverlay(photo, { kind: 'both', frame: { kind: 'frame', ...frame }, logo: { kind: 'logo', png, layout } })
    expect(await sharp(stamped).metadata()).toMatchObject({ width, height })
    expect(near(await pixel(stamped, Math.round(width * .72), Math.round(height / 2)), [0, 0, 255])).toBe(true)
    expect(near(await pixel(stamped, 1, 1), [204, 0, 0])).toBe(true)
  }
})

test('độ mờ nhân với độ đậm của từng điểm ảnh, kể cả logo không có kênh alpha', async () => {
  const photo = await solid(1024, 576, '#ffffff', 'webp')
  const layout = { left: 100, top: 100, size: 160 }
  const stamp = (png: Buffer, opacity?: number) => applyOverlay(photo, { kind: 'logo', png, layout: { ...layout, opacity } })
  const jpeg = await normalizeLogo(await solid(320, 160, '#142850', 'jpeg'))
  expect(await stamp(jpeg, 0)).toEqual(photo)
  expect(await stamp(jpeg, 100)).toEqual(await stamp(jpeg))
  expect(near(await pixel(await stamp(jpeg, 50), 160, 140), [138, 148, 168], 8)).toBe(true)

  const logo = await normalizeLogo(await solid(320, 160, '#14285080'))
  const faded = await stamp(logo, 50)
  expect(near(await pixel(faded, 160, 140), [196, 201, 211], 8)).toBe(true)
  expect(near(await pixel(faded, 50, 50), [255, 255, 255], 4)).toBe(true)
  expect(near(await pixel(await stamp(logo, 100), 160, 140), [138, 148, 168], 8)).toBe(true)
})

test('đóng logo ở góc trên bên trái, giữ nguyên kích thước ảnh', async () => {
  const photo = await solid(1024, 576, '#00aa44', 'webp')
  const png = await normalizeLogo(await solid(300, 100, '#0000ff'))
  const stamped = await applyOverlay(photo, { kind: 'logo', png })
  expect(await sharp(stamped).metadata()).toMatchObject({ format: 'webp', width: 1024, height: 576 })
  // Lề 26 px, logo vừa ô 225 × 92 → 225 × 75.
  expect(near(await pixel(stamped, 60, 50), [0, 0, 255])).toBe(true)
  expect(near(await pixel(stamped, 10, 10), [0, 170, 68])).toBe(true)
  expect(near(await pixel(stamped, 400, 50), [0, 170, 68])).toBe(true)
  expect(near(await pixel(stamped, 60, 200), [0, 170, 68])).toBe(true)
  // Ảnh nhỏ: logo thu theo ảnh.
  const small = await applyOverlay(await solid(96, 54, '#00aa44', 'webp'), { kind: 'logo', png })
  expect(await sharp(small).metadata()).toMatchObject({ width: 96, height: 54 })
  expect(near(await pixel(small, 8, 6), [0, 0, 255], 70)).toBe(true)
  expect(near(await pixel(small, 60, 40), [0, 170, 68])).toBe(true)
})

test('lồng khung: ảnh nằm trọn trong vùng trong suốt, khung phủ phần còn lại', async () => {
  const frame = await normalizeFrame(await frameFile(frameSize, { left: 40, top: 40, width: 944, height: 400 }))
  // Ảnh có dải trắng ở mép trên và dưới: phải được co vào trong vùng hiện ảnh chứ không bị khung che.
  const band = await solid(1024, 60, '#ffffff')
  const photo = await sharp({ create: { width: 1024, height: 576, channels: 3, background: '#00aa44' } })
    .composite([{ input: band, left: 0, top: 0 }, { input: band, left: 0, top: 516 }]).webp({ quality: 90 }).toBuffer()
  const framed = await applyOverlay(photo, { kind: 'frame', ...frame })
  expect(await sharp(framed).metadata()).toMatchObject({ format: 'webp', width: 1024, height: 576 })
  expect(near(await pixel(framed, 10, 10), [204, 0, 0])).toBe(true)
  expect(near(await pixel(framed, 512, 520), [204, 0, 0])).toBe(true)
  expect(near(await pixel(framed, 512, 240), [0, 170, 68])).toBe(true)
  // Ảnh nhỏ hơn khung: khung co theo ảnh.
  const small = await applyOverlay(await solid(320, 180, '#00aa44', 'webp'), { kind: 'frame', ...frame })
  expect(await sharp(small).metadata()).toMatchObject({ width: 320, height: 180 })
  expect(near(await pixel(small, 3, 3), [204, 0, 0])).toBe(true)
  expect(near(await pixel(small, 160, 70), [0, 170, 68])).toBe(true)
  expect(near(await pixel(small, 160, 170), [204, 0, 0])).toBe(true)
})

test('ghép logo lên viền khung theo tọa độ cả ảnh và giữ nguyên khung khi ẩn logo', async () => {
  const frame = { kind: 'frame', ...await normalizeFrame(await frameFile(frameSize, { left: 100, top: 60, width: 824, height: 400 })) } as const
  const png = await normalizeLogo(await solid(400, 160, '#0000ff'))
  const layout = { left: 300, top: 480, size: 200 }
  for (const scale of [1, 0.5]) {
    const photo = await solid(1024 * scale, 576 * scale, '#00aa44', 'webp')
    const stamp = (opacity: number) => applyOverlay(photo, {
      kind: 'both', frame, logo: { kind: 'logo', png, layout: { ...layout, opacity } },
    })
    const stamped = await stamp(50)
    expect(await sharp(stamped).metadata()).toMatchObject({ width: 1024 * scale, height: 576 * scale, format: 'webp' })
    // Logo xanh dương 50% trên viền đỏ, ngoài logo vẫn là viền đỏ và ảnh xanh lá.
    expect(near(await pixel(stamped, 400 * scale, 520 * scale), [102, 0, 128], 10)).toBe(true)
    expect(near(await pixel(stamped, 600 * scale, 520 * scale), [204, 0, 0], 10)).toBe(true)
    expect(near(await pixel(stamped, 400 * scale, 320 * scale), [0, 170, 68], 10)).toBe(true)
    expect(await stamp(0)).toEqual(await applyOverlay(photo, frame))
  }
})

test('ảnh xem thử là WebP rộng 640 px', async () => {
  const preview = await overlayPreview({ kind: 'logo', png: await normalizeLogo(await solid(300, 100, '#0000ff')) })
  expect(await sharp(preview).metadata()).toMatchObject({ format: 'webp', width: 640, height: 360 })
})
