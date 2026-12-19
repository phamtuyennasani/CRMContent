import { useRef, useState, type PointerEvent } from 'react'
import { frameSize, logoMinSize, type FrameWindow, type LogoLayout } from '@crm/core/overlay-layout'
import type { Layer } from './overlay-file'
import { handleSide, resizedLogo, rotatedLogo, type Geometry } from './logo-transform'
import styles from './overlay.module.css'

export function position(box: FrameWindow) {
  return {
    left: `${100 * box.left / frameSize.width}%`, top: `${100 * box.top / frameSize.height}%`,
    width: `${100 * box.width / frameSize.width}%`, height: `${100 * box.height / frameSize.height}%`,
  }
}

type EditorProps = {
  logo: Layer
  geometry: Geometry
  layout: LogoLayout | null
  onChange: (value: LogoLayout | null) => void
  disabled: boolean
}
type Drag = {
  id: number, x: number, y: number, bounds: DOMRect, origin: Geometry, before: LogoLayout | null,
  corner?: string, turning: boolean
}

const corners = ['nw', 'ne', 'sw', 'se']
const arrows: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
}

function TurnIcon() {
  return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 3v5h5M3.5 8a6.8 6.8 0 1 1 .4 5" />
  </svg>
}

export function LogoHandle({ logo, geometry, layout, onChange, disabled }: EditorProps) {
  const drag = useRef<Drag | null>(null)
  const [turnSide, setTurnSide] = useState<string>()
  const { box, width, height, layout: placed } = geometry
  const side = turnSide ?? handleSide(geometry)

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary || drag.current) return
    const target = event.currentTarget
    const handle = (event.target as Element).closest('[data-corner], [data-turn]')
    const turning = !!handle?.hasAttribute('data-turn')
    if (turning) setTurnSide(side)
    target.setPointerCapture(event.pointerId)
    drag.current = {
      id: event.pointerId, x: event.clientX, y: event.clientY, origin: geometry, before: layout,
      bounds: target.parentElement!.getBoundingClientRect(), corner: handle?.getAttribute('data-corner') ?? undefined, turning,
    }
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.id !== event.pointerId || disabled) return
    const { bounds, corner, origin } = current
    if (current.turning) {
      const { box } = origin
      const cx = bounds.left + (box.left + box.width / 2) * bounds.width / frameSize.width
      const cy = bounds.top + (box.top + box.height / 2) * bounds.height / frameSize.height
      const delta = Math.atan2(event.clientY - cy, event.clientX - cx) - Math.atan2(current.y - cy, current.x - cx)
      const step = event.shiftKey ? 15 : 1
      const angle = Math.round((origin.layout.rotation + delta * 180 / Math.PI) / step) * step
      onChange(rotatedLogo(logo, origin, (angle + 540) % 360 - 180, current.before?.size))
      return
    }
    const dx = (event.clientX - current.x) * frameSize.width / bounds.width
    const dy = (event.clientY - current.y) * frameSize.height / bounds.height
    if (corner) onChange(resizedLogo(logo, origin, corner, dx, dy))
    else onChange({ ...origin.layout, left: origin.box.left + dx, top: origin.box.top + dy })
  }

  function finish() {
    drag.current = null
    setTurnSide(undefined)
  }

  function cancel() {
    if (drag.current) onChange(drag.current.before)
    finish()
  }

  // Xoay quanh tâm vùng bao. Viền chọn và bốn góc cùng xoay với logo.
  const style = position({
    left: box.left + (box.width - width) / 2, top: box.top + (box.height - height) / 2, width, height,
  })
  return <button type="button" data-drag-handle disabled={disabled} className={styles.mark}
    style={{ ...style, transform: `rotate(${placed.rotation}deg)` }}
    aria-label="Di chuyển logo" aria-describedby="logo-instructions"
    onPointerDown={start} onPointerMove={move} onPointerCancel={cancel} onLostPointerCapture={finish}
    onKeyDown={event => {
      if (event.key === 'Escape') { cancel(); return }
      const direction = arrows[event.key]
      if (!direction) return
      event.preventDefault()
      const step = event.shiftKey ? 10 : 1
      onChange({ ...placed, left: box.left + direction[0] * step, top: box.top + direction[1] * step })
    }}>
    <img src={logo.src} draggable={false} alt="" style={{ opacity: placed.opacity / 100 }} />
    {corners.map(corner => <span key={corner} aria-hidden="true" data-corner={corner} />)}
    <span data-turn={side} aria-hidden="true" title="Kéo để xoay logo. Giữ Shift để xoay từng 15°"><TurnIcon /></span>
  </button>
}

const angleRange = { min: -180, max: 180, step: 1 }

function AngleField({ logo, geometry, layout, onChange, disabled }: EditorProps) {
  const [draft, setDraft] = useState<string>()
  const start = useRef({ geometry, layout })

  return <span className={styles.degrees}>
    <input type="number" {...angleRange} aria-label="Góc xoay logo (độ)" title="Nhập số nguyên từ −180 đến 180"
      value={draft ?? geometry.layout.rotation} disabled={disabled}
      onFocus={event => {
        start.current = { geometry, layout }
        event.currentTarget.select()
      }}
      onChange={event => {
        const { value, valueAsNumber, validity } = event.currentTarget
        // Cho phép xóa số cũ và gõ dấu trừ trước khi nhập góc âm.
        if (!Number.isFinite(valueAsNumber)) { setDraft(value); return }
        const degrees = Math.max(angleRange.min, Math.min(angleRange.max, Math.round(valueAsNumber)))
        setDraft(validity.rangeOverflow || validity.rangeUnderflow ? String(degrees) : value)
        const origin = start.current
        onChange(rotatedLogo(logo, origin.geometry, degrees, origin.layout?.size))
      }}
      onBlur={() => setDraft(undefined)}
      onKeyDown={event => {
        if (event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        if (event.key === 'Escape' && draft !== undefined) onChange(start.current.layout)
        event.currentTarget.blur()
      }} />
    <span aria-hidden="true">°</span>
  </span>
}

export function LogoControls(props: EditorProps) {
  const { logo, geometry, layout, onChange, disabled } = props
  const { width, height, maxSize, layout: placed } = geometry
  const { size, opacity, rotation } = placed
  const turn = (degrees: number) => onChange(rotatedLogo(logo, geometry, degrees, layout?.size))
  return <div className={styles.sizing}>
    <label htmlFor="logo-size">Kích thước</label>
    <input id="logo-size" type="range" min={logoMinSize} max={maxSize}
      value={size} disabled={disabled} aria-valuetext={`${width} × ${height} px`}
      onChange={event => onChange({ ...placed, size: event.currentTarget.valueAsNumber })} />
    <output htmlFor="logo-size">{width} × {height} px</output>
    <label htmlFor="logo-opacity">Độ mờ</label>
    <input id="logo-opacity" type="range" min={0} max={100} value={opacity} disabled={disabled}
      aria-valuetext={`${opacity}%`} title="Kéo sang trái để làm mờ logo. 0% ẩn logo, 100% giữ nguyên."
      onChange={event => onChange({ ...placed, opacity: event.currentTarget.valueAsNumber })} />
    <output htmlFor="logo-opacity">{opacity}%</output>
    <label htmlFor="logo-rotation">Góc xoay</label>
    <input id="logo-rotation" type="range" {...angleRange} value={rotation} disabled={disabled}
      aria-valuetext={`${rotation} độ`} onChange={event => turn(event.currentTarget.valueAsNumber)} />
    <div className={styles.angle}>
      <button type="button" disabled={disabled || rotation === 0} onClick={() => turn(0)}
        title="Đưa logo về 0°" aria-label="Đặt lại góc xoay về 0 độ"><TurnIcon /></button>
      <AngleField {...props} />
    </div>
  </div>
}
