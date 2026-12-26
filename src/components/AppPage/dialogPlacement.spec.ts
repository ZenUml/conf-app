import { describe, expect, it } from 'vitest'
import { anchorTop, dialogTop, DIALOG_MARGIN } from './dialogPlacement'

describe('app page dialog placement', () => {
  it('opens 40px above the control that opened it', () => {
    expect(dialogTop(500, 300, 2000)).toBe(460)
  })

  it('moves up so it never runs past the bottom of the iframe', () => {
    expect(dialogTop(1900, 600, 2000)).toBe(2000 - 600 - DIALOG_MARGIN)
  })

  it('never opens above the top margin, even when taller than the iframe', () => {
    expect(dialogTop(10, 300, 2000)).toBe(DIALOG_MARGIN)
    expect(dialogTop(900, 3000, 1000)).toBe(DIALOG_MARGIN)
  })

  it('reads the anchor from the control\'s viewport position', () => {
    const el = document.createElement('button')
    el.getBoundingClientRect = () => ({ top: 812 }) as DOMRect
    expect(anchorTop(el)).toBe(812)
    expect(anchorTop(null)).toBe(DIALOG_MARGIN)
  })
})
