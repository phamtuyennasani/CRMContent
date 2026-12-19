import { expect, it } from 'vitest'
import { logoGeometry } from '@crm/core/overlay-layout'
import { resizedLogo, rotatedLogo } from '../src/components/sites/logo-transform'

const logo = { width: 500, height: 200 }
const layout = { left: 300, top: 240, size: 200, opacity: 64, rotation: 0 }

it('xoay từng độ quanh tâm rồi trở về 0° không làm trôi logo hoặc thay đổi độ mờ', () => {
  const start = logoGeometry(logo.width, logo.height, layout)
  let current = start
  for (let angle = -1; angle >= -180; angle--) {
    current = logoGeometry(logo.width, logo.height, rotatedLogo(logo, current, angle))
    expect(Math.abs(current.box.left + current.box.width / 2 - 400)).toBeLessThanOrEqual(.5)
    expect(Math.abs(current.box.top + current.box.height / 2 - 280)).toBeLessThanOrEqual(.5)
  }
  expect(rotatedLogo(logo, current, 0)).toEqual(layout)
})

it('đổi cỡ theo các góc đã xoay và giữ nguyên góc đối diện', () => {
  const origin = logoGeometry(logo.width, logo.height, { ...layout, rotation: 90 })
  expect(resizedLogo(logo, origin, 'se', 40, -100)).toEqual({ ...layout, left: 340, size: 100, rotation: 90 })
  expect(resizedLogo(logo, origin, 'nw', -40, 100)).toEqual({ ...layout, top: 340, size: 100, rotation: 90 })
  const edge = logoGeometry(logo.width, logo.height, { ...layout, left: 0, rotation: -30 })
  expect(resizedLogo(logo, edge, 'sw', -400, 400)).toEqual(edge.layout)
})
