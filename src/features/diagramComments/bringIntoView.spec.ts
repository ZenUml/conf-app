import { afterEach, describe, expect, it, vi } from 'vitest'
import { bringIntoView, unlessFullyVisible } from './bringIntoView'

// F9 (PR #1575 user test): after a back-link the card opened below the fold;
// near the viewport bottom the composer did too. A macro cannot scroll the
// Confluence page, but focusing an element makes the browser scroll every
// ancestor, across the iframe boundary, to show it (revealDiagram.ts).
describe('bringIntoView', () => {
  afterEach(() => { vi.restoreAllMocks(); document.body.innerHTML = '' })

  it('focuses a bare element over the box, then gives focus back without scrolling', () => {
    document.body.innerHTML = '<textarea></textarea>'
    const typing = document.querySelector('textarea')!
    typing.focus()
    const focused: Array<{ el: HTMLElement; options?: FocusOptions; style: string }> = []
    const real = HTMLElement.prototype.focus
    vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      focused.push({ el: this, options, style: this.style.cssText })
      real.call(this, options)
    })
    bringIntoView({ left: 10, top: 300, width: 360, height: 260 })
    expect(focused[0].style).toContain('top: 300px')
    expect(focused[0].style).toContain('height: 260px')
    expect(focused[0].options).toBeUndefined()
    expect(focused[1]).toMatchObject({ el: typing, options: { preventScroll: true } })
    expect(document.activeElement).toBe(typing)
    expect(document.body.children).toHaveLength(1)
  })
})

describe('unlessFullyVisible', () => {
  afterEach(() => { vi.unstubAllGlobals() })

  function fakeObserver(ratio: number) {
    const disconnect = vi.fn()
    vi.stubGlobal('IntersectionObserver', class {
      constructor(private readonly cb: IntersectionObserverCallback) {}
      observe() { this.cb([{ intersectionRatio: ratio } as IntersectionObserverEntry], this as never) }
      disconnect = disconnect
    })
    return disconnect
  }

  it('runs when part of the element is outside the page viewport, once', () => {
    const disconnect = fakeObserver(0.4)
    const then = vi.fn()
    unlessFullyVisible(document.body, then)
    expect(then).toHaveBeenCalledTimes(1)
    expect(disconnect).toHaveBeenCalled()
  })

  it('does nothing when the element is fully in view', () => {
    fakeObserver(1)
    const then = vi.fn()
    unlessFullyVisible(document.body, then)
    expect(then).not.toHaveBeenCalled()
  })
})
