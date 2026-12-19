import { useRef, type PointerEvent } from 'react'
import {
  frameSize, logoMinSize, logoPlacement, maxLogoSize, type FrameWindow, type LogoLayout,
} from '@crm/core/overlay-layout'
import type { Layer } from './overlay-file'
import styles from './overlay.module.css'

export function position(box: FrameWindow) {
  return {
    left: `${100 * box.left / frameSize.width}%`, top: `${100 * box.top / frameSize.height}%`,
    width: `${100 * box.width / frameSize.width}%`, height: `${100 * box.height / frameSize.height}%`,
  }
}

export function layoutOf(box: FrameWindow, opacity = 100): LogoLayout {
  return { left: box.left, top: box.top, size: Math.max(box.width, box.height), opacity }
}

type EditorProps = {
  logo: Layer
  box: FrameWindow
  layout: LogoLayout | null
  onChange: (value: LogoLayout | null) => void
  disabled: boolean
}
type Drag = {
  id: number, x: number, y: number, bounds: DOMRect, box: FrameWindow, before: LogoLayout | null, corner?: string
}

const corners = ['nw', 'ne', 'sw', 'se']
const arrows: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

export function LogoHandle({ logo, box, layout, onChange, disabled }: EditorProps) {
  const drag = useRef<Drag | null>(null)

  function update(next: LogoLayout) {
    const placed = logoPlacement(logo.width, logo.height, next)
    onChange(layoutOf(placed, layout?.opacity))
  }

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return
    const target = event.currentTarget
    target.setPointerCapture(event.pointerId)
    drag.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY, box, before: layout,
      bounds: target.parentElement!.getBoundingClientRect(), corner: (event.target as HTMLElement).dataset.corner,
    }
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.id !== event.pointerId || disabled) return
    const { bounds, corner, box: origin } = current
    const dx = (event.clientX - current.x) * frameSize.width / bounds.width
    const dy = (event.clientY - current.y) * frameSize.height / bounds.height
    const { left, top, width, height } = origin
    const longest = Math.max(width, height)
    if (!corner) {
      update({ left: left + dx, top: top + dy, size: longest })
      return
    }
    // Chiếu chuyển động lên đường chéo để giữ tỉ lệ và giữ cố định góc đối diện.
    const west = corner.endsWith('w')
    const north = corner.startsWith('n')
    const factor = 1 + ((west ? -dx : dx) * width + (north ? -dy : dy) * height) / (width ** 2 + height ** 2)
    const limitX = (west ? left + width : frameSize.width - left) / width
    const limitY = (north ? top + height : frameSize.height - top) / height
    const size = Math.round(longest * Math.min(factor, limitX, limitY))
    const next = logoPlacement(logo.width, logo.height, { left, top, size })
    update({
      left: west ? left + width - next.width : left,
      top: north ? top + height - next.height : top, size,
    })
  }

  function cancel() {
    if (drag.current) onChange(drag.current.before)
    drag.current = null
  }

  return <button type="button" data-drag-handle disabled={disabled} className={styles.mark} style={position(box)}
    aria-label="Di chuyển logo" aria-describedby="logo-instructions"
    onPointerDown={start} onPointerMove={move} onPointerCancel={cancel}
    onLostPointerCapture={() => { drag.current = null }}
    onKeyDown={event => {
      if (event.key === 'Escape') { cancel(); return }
      const direction = arrows[event.key]
      if (!direction) return
      event.preventDefault()
      const step = event.shiftKey ? 10 : 1
      update({ ...layoutOf(box), left: box.left + direction[0] * step, top: box.top + direction[1] * step })
    }}>
    <img src={logo.src} draggable={false} alt="" style={{ opacity: (layout?.opacity ?? 100) / 100 }} />
    {corners.map(corner => <span key={corner} aria-hidden="true" data-corner={corner} />)}
  </button>
}

export function LogoControls({ logo, box, layout, onChange, disabled }: EditorProps) {
  const { size } = layoutOf(box)
  const opacity = layout?.opacity ?? 100
  return <div className={styles.sizing}>
    <label htmlFor="logo-size">Kích thước</label>
    <input id="logo-size" type="range" min={logoMinSize} max={maxLogoSize(logo.width, logo.height)}
      value={size} disabled={disabled} aria-valuetext={`${box.width} × ${box.height} px`}
      onChange={event => {
        const next = { left: box.left, top: box.top, size: event.currentTarget.valueAsNumber }
        onChange(layoutOf(logoPlacement(logo.width, logo.height, next), opacity))
      }} />
    <output htmlFor="logo-size">{box.width} × {box.height} px</output>
    <label htmlFor="logo-opacity">Độ mờ</label>
    <input id="logo-opacity" type="range" min={0} max={100} value={opacity} disabled={disabled}
      aria-valuetext={`${opacity}%`} title="Kéo sang trái để làm mờ logo. 0% ẩn logo, 100% giữ nguyên."
      onChange={event => onChange(layoutOf(box, event.currentTarget.valueAsNumber))} />
    <output htmlFor="logo-opacity">{opacity}%</output>
  </div>
}
