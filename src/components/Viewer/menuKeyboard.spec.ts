import { describe, it, expect } from 'vitest'
import { fitMenuInFrame } from './menuKeyboard'

// #1600: in a 221 px macro the More menu (210 px, right-aligned to its
// trigger) ran past the frame's right edge or its left edge.
describe('fitMenuInFrame', () => {
  const frame = { left: 0, right: 221 }

  it('leaves a menu that already sits inside the frame where it is', () => {
    expect(fitMenuInFrame({ left: 9, right: 219 }, { left: 0, right: 300 })).toEqual({ shift: 0, maxWidth: null })
  })

  it('moves a menu that runs past the left edge to the right, 4 px inside', () => {
    expect(fitMenuInFrame({ left: -40, right: 170 }, frame)).toEqual({ shift: 44, maxWidth: null })
  })

  it('moves a menu that runs past the right edge to the left, 4 px inside', () => {
    expect(fitMenuInFrame({ left: 151, right: 361 }, frame)).toEqual({ shift: -144, maxWidth: null })
  })

  it('narrows a menu wider than the frame and pins it 4 px from the left edge', () => {
    expect(fitMenuInFrame({ left: 20, right: 230 }, { left: 0, right: 200 })).toEqual({ shift: -16, maxWidth: 192 })
  })
})
