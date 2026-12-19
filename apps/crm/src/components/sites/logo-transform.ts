import { frameSize, logoGeometry } from '@crm/core/overlay-layout'

export type Geometry = ReturnType<typeof logoGeometry>
type Source = { width: number, height: number }

export function rotatedLogo(logo: Source, origin: Geometry, rotation: number, size = origin.layout.size) {
  const { layout, box } = origin
  const next = logoGeometry(logo.width, logo.height, { ...layout, rotation, size })
  // Trừ hai nửa đã làm tròn riêng để tâm không trôi sau nhiều bước xoay 1°.
  return {
    ...layout, rotation, size,
    left: box.left + Math.floor(box.width / 2) - Math.floor(next.box.width / 2),
    top: box.top + Math.floor(box.height / 2) - Math.floor(next.box.height / 2),
  }
}

function rotate(x: number, y: number, degrees: number) {
  const angle = degrees * Math.PI / 180
  const c = Math.cos(angle)
  const s = Math.sin(angle)
  return { x: x * c - y * s, y: x * s + y * c }
}

/** Chiếu quãng kéo lên đường chéo đã xoay, giữ góc đối diện tại chỗ. */
export function resizedLogo(logo: Source, origin: Geometry, corner: string, dx: number, dy: number) {
  const { box, layout } = origin
  const diagonal = ({ width, height }: Geometry) => rotate(
    corner.endsWith('w') ? -width : width, corner.startsWith('n') ? -height : height, layout.rotation,
  )
  const { x, y } = diagonal(origin)
  const anchorX = box.left + (box.width - x) / 2
  const anchorY = box.top + (box.height - y) / 2
  const factor = 1 + (dx * x + dy * y) / (x * x + y * y)
  // Cả bốn góc đều phải nằm trong ảnh, kể cả hai góc ngoài đường chéo.
  const limit = (distance: number, span: number) => span > 0.5 ? distance / span : Infinity
  const scale = Math.min(factor,
    limit(anchorX, anchorX - box.left), limit(frameSize.width - anchorX, box.left + box.width - anchorX),
    limit(anchorY, anchorY - box.top), limit(frameSize.height - anchorY, box.top + box.height - anchorY),
  )
  const next = logoGeometry(logo.width, logo.height, { ...layout, size: Math.round(layout.size * scale) })
  const vector = diagonal(next)
  return {
    ...next.layout,
    left: Math.round(anchorX + (vector.x - next.box.width) / 2),
    top: Math.round(anchorY + (vector.y - next.box.height) / 2),
  }
}

/** Đặt tay nắm trên cạnh dài còn chỗ trống, ưu tiên phía trong ảnh. */
export function handleSide({ box, width, height, layout }: Geometry) {
  const cx = box.left + box.width / 2
  const cy = box.top + box.height / 2
  const space = (angle: number, radius: number) => {
    const { x, y } = rotate(1, 0, layout.rotation + angle)
    return Math.min((x > 0 ? frameSize.width - cx : cx) / Math.abs(x),
      (y > 0 ? frameSize.height - cy : cy) / Math.abs(y)) - radius
  }
  const sides = [
    { side: 's', room: space(90, height / 2) }, { side: 'n', room: space(-90, height / 2) },
    { side: 'e', room: space(0, width / 2) }, { side: 'w', room: space(180, width / 2) },
  ]
  if (width < height) sides.reverse()
  return (sides.find(item => item.room >= 140) ?? sides.reduce((a, b) => a.room >= b.room ? a : b)).side
}
