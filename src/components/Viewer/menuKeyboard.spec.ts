import { describe, it, expect } from 'vitest'
import { fitMenuHeight, fitMenuInFrame } from './menuKeyboard'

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

  // The popover is anchored by its right edge (right: 0), so once max-width
  // applies it shrinks toward that edge. Staging, 199 px macro (PR #1601,
  // c9ed4593): trigger right edge 152, natural menu 210 px, content 182 px.
  // Pinning the left edge put the narrowed menu at 32-214, past the frame.
  it('narrows a menu wider than the frame and keeps it inside, whatever width it shrinks to', () => {
    const fit = fitMenuInFrame({ left: -58, right: 152 }, { left: 0, right: 199 })
    expect(fit.maxWidth).toBe(191)
    for (const width of [120, 182, 191]) {
      const right = 152 + fit.shift
      expect(right).toBeLessThanOrEqual(195)
      expect(right - width).toBeGreaterThanOrEqual(4)
    }
  })
})

// Round 4 (A3): in a short frame the menu ran past the bottom and its last
// items were cut off. It is capped to the room below its top and scrolls.
describe('fitMenuHeight', () => {
  it('does not cap a menu that fits without wrapping', () => {
    expect(fitMenuHeight({ top: 40, bottom: 260 }, { bottom: 300 })).toBeNull()
  })
  it('reserves the available height even if the menu is short before its labels wrap', () => {
    expect(fitMenuHeight({ top: 40 }, { bottom: 300 })).toBe(256)
  })

  it('caps a menu that runs past the bottom to the room left, 4 px inside', () => {
    expect(fitMenuHeight({ top: 40, bottom: 330 }, { bottom: 180 })).toBe(136)
  })

  it('keeps room for at least one item when the frame is very short', () => {
    expect(fitMenuHeight({ top: 40 }, { bottom: 50 })).toBe(36)
  })
})
