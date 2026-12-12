import { describe, expect, it } from 'vitest'
import { drawingBox, findDiagramSurface, placeCard, toClient, toPercent, type Box } from './pinGeometry'

describe('toPercent / toClient', () => {
  const fitted: Box = { left: 40, top: 100, width: 400, height: 200 }

  it('stores a share of the diagram box, not of the iframe', () => {
    expect(toPercent(fitted, 140, 150)).toEqual({ x: 25, y: 25 })
  })

  it('keeps a pin on the same diagram point after zoom and pan', () => {
    const pin = toPercent(fitted, 140, 150)!
    // The reader zooms to 2x and pans: the drawing's box moves and grows.
    const zoomed: Box = { left: -60, top: 20, width: 800, height: 400 }
    // The diagram point that was at 25 % / 25 % is now here:
    expect(toClient(zoomed, pin)).toEqual({ x: -60 + 200, y: 20 + 100 })
    // And a click on that spot stores the same pin again.
    expect(toPercent(zoomed, 140, 120)).toEqual(pin)
  })

  it('gives the same pin at another macro width (the diagram re-fits)', () => {
    const narrow: Box = { left: 10, top: 50, width: 200, height: 100 }
    expect(toPercent(narrow, 60, 75)).toEqual(toPercent(fitted, 140, 150))
  })

  it('is null outside the drawing or for an empty box', () => {
    expect(toPercent(fitted, 20, 150)).toBeNull()
    expect(toPercent(fitted, 140, 301)).toBeNull()
    expect(toPercent({ left: 0, top: 0, width: 0, height: 10 }, 0, 0)).toBeNull()
  })
})

// N5 (round-2 user test): draw.io HTML labels are <foreignObject width="100%">,
// as wide as the whole <svg>. In the drawing's box they made it follow the
// container: docking the list narrowed the container, the box changed shape,
// and a pin on "Store" drew 166 px to its left.
describe('drawingBox (draw.io)', () => {
  const at = (el: Element, b: Box) => { el.getBoundingClientRect = () => ({ ...b, right: b.left + b.width, bottom: b.top + b.height, x: b.left, y: b.top, toJSON: () => b }) as DOMRect }
  function graph(container: Box) {
    const root = document.createElement('div')
    root.innerHTML = `<div class="graph-viewport"><div class="graph-viewer-canvas"><svg><g><g></g><g>
      <g><rect class="a"></rect></g><g><foreignObject class="la" width="100%" height="100%"><div>Queue</div></foreignObject></g>
      <g><path class="b"></path></g><g><foreignObject class="lb" width="100%" height="100%"><div>Store</div></foreignObject></g>
    </g></g></svg></div></div>`
    at(root.querySelector('.a')!, { left: 10, top: 20, width: 100, height: 40 })
    at(root.querySelector('.b')!, { left: 200, top: 150, width: 120, height: 50 })
    for (const el of root.querySelectorAll('foreignObject, foreignObject *, svg > g, svg > g > g, svg > g > g > g')) at(el, container)
    return findDiagramSurface(root)!
  }

  it('is the box of the shapes, not of the labels that span the whole svg', () => {
    expect(drawingBox(graph({ left: 0, top: 0, width: 758, height: 401 }))).toEqual({ left: 10, top: 20, width: 310, height: 180 })
    expect(drawingBox(graph({ left: 0, top: 0, width: 434, height: 318 }))).toEqual({ left: 10, top: 20, width: 310, height: 180 })
  })
})

describe('findDiagramSurface', () => {
  const dom = (html: string) => {
    const root = document.createElement('div')
    root.innerHTML = html
    return root
  }

  it('uses the svg-pan-zoom group for Mermaid and PlantUML, inside the svg window', () => {
    const root = dom('<div class="diagram-viewport"><div class="diagram-viewport-content"><svg><g class="svg-pan-zoom_viewport"><rect/></g></svg></div></div>')
    const surface = findDiagramSurface(root)!
    expect(surface.content.classList.contains('svg-pan-zoom_viewport')).toBe(true)
    expect(surface.clip.className).toBe('diagram-viewport')
  })

  it('uses the ZenUML .frame for Sequence', () => {
    const root = dom('<div class="transform-viewport"><div class="transform-viewport-content"><div class="zenuml"><div><div class="frame" id="seq"></div></div></div></div></div>')
    expect(findDiagramSurface(root)!.content.id).toBe('seq')
  })

  it('uses the drawing group of the draw.io svg for Graph', () => {
    const root = dom('<div class="graph-viewport"><div class="graph-viewer-canvas"><svg><g id="draw"></g></svg></div></div>')
    expect(findDiagramSurface(root)!.content.id).toBe('draw')
  })

  it('is null before rendering, and for OpenAPI', () => {
    expect(findDiagramSurface(dom('<div class="swagger-ui"></div>'))).toBeNull()
  })
})

describe('placeCard', () => {
  const card = { width: 360, height: 240 }
  // PinLayer passes the pin's centre and a gap of 22 px (half a pin + 8).
  const gap = 22

  it('opens right of the pin when there is room', () => {
    expect(placeCard({ x: 100, y: 100 }, card, { width: 900, height: 500 })).toEqual({ left: 116, top: 80, side: 'right', height: 500 })
  })

  it('flips left near the right edge', () => {
    expect(placeCard({ x: 800, y: 100 }, card, { width: 900, height: 500 })?.side).toBe('left')
  })

  it('moves up near the bottom', () => {
    expect(placeCard({ x: 100, y: 480 }, card, { width: 900, height: 500 })?.top).toBe(260)
  })

  it('760 px macro, pin at x=366 (no room right or left): opens below the pin, inside the macro, not over it', () => {
    const pin = { x: 366 + 14, y: 100 }
    const place = placeCard(pin, card, { width: 760, height: 420 }, gap)
    expect(place).toEqual({ left: 200, top: 122, side: 'below', height: 420 })
    expect(place!.top).toBeGreaterThan(pin.y + 14)
  })

  it('640 px macro, every pin in the old dead zone (x 245..367) gets a card in the macro', () => {
    for (let x = 245; x <= 367; x += 1) {
      const place = placeCard({ x: x + 14, y: 60 }, card, { width: 640, height: 420 }, gap)
      expect(place?.side).toBe('below')
      expect(place!.left).toBeGreaterThanOrEqual(0)
      expect(place!.left + card.width).toBeLessThanOrEqual(640)
    }
  })

  it('a card below or above a pin near the macro edge stays inside the macro', () => {
    const room = { width: 400, height: 420 }
    expect(placeCard({ x: 40, y: 60 }, card, room, gap)).toEqual({ left: 0, top: 82, side: 'below', height: 420 })
    expect(placeCard({ x: 380, y: 60 }, card, room, gap)).toEqual({ left: 40, top: 82, side: 'below', height: 420 })
    expect(placeCard({ x: 40, y: 400 }, card, room, gap)).toEqual({ left: 0, top: 138, side: 'above', height: 420 })
    expect(placeCard({ x: 380, y: 400 }, card, room, gap)).toEqual({ left: 40, top: 138, side: 'above', height: 420 })
  })

  it('no room right, left or below: opens above the pin when it fits there', () => {
    expect(placeCard({ x: 380, y: 380 }, card, { width: 760, height: 420 }, gap)).toEqual({ left: 200, top: 118, side: 'above', height: 420 })
  })

  it('no room right, left, below or above: opens below and asks for a taller macro', () => {
    expect(placeCard({ x: 380, y: 200 }, card, { width: 760, height: 420 }, gap)).toEqual({ left: 200, top: 222, side: 'below', height: 462 })
  })

  it('a macro shorter than the card: opens beside the pin and asks for the card\'s height', () => {
    expect(placeCard({ x: 100, y: 50 }, card, { width: 900, height: 200 })).toEqual({ left: 116, top: 0, side: 'right', height: 240 })
  })

  describe('other pins (Conf App division, 2026-12-10: prefer a side that covers no other pin)', () => {
    const room = { width: 900, height: 500 }
    const r = 14

    it('skips right when the card there would cover another pin, and opens left', () => {
      expect(placeCard({ x: 450, y: 100 }, card, room, gap, [{ x: 600, y: 95 }], r)?.side).toBe('left')
    })

    it('skips right and left when both cover a pin, and opens below', () => {
      expect(placeCard({ x: 450, y: 100 }, card, room, gap, [{ x: 600, y: 95 }, { x: 300, y: 90 }], r)).toEqual({ left: 270, top: 122, side: 'below', height: 500 })
    })

    it('grows the macro below rather than cover a pin, when no side in the macro is free', () => {
      // Story C_ShortMacroGrows: 900 x 200, the open pin between two others.
      const place = placeCard({ x: 516, y: 85 }, card, { width: 900, height: 200 }, gap, [{ x: 391, y: 61 }, { x: 570, y: 48 }], r)
      expect(place).toEqual({ left: 336, top: 107, side: 'below', height: 347 })
    })

    it('a pin just outside the card counts as free; one touching its edge does not', () => {
      expect(placeCard({ x: 100, y: 100 }, card, room, gap, [{ x: 122 + 360 + r + 1, y: 100 }], r)?.side).toBe('right')
      expect(placeCard({ x: 100, y: 100 }, card, room, gap, [{ x: 122 + 360 + r - 1, y: 100 }], r)?.side).not.toBe('right')
    })

    it('when every side covers a pin, keeps the usual rule', () => {
      const all = [{ x: 600, y: 95 }, { x: 300, y: 90 }, { x: 450, y: 200 }, { x: 450, y: 20 }]
      expect(placeCard({ x: 450, y: 100 }, card, room, gap, all, r)).toEqual(placeCard({ x: 450, y: 100 }, card, room, gap))
    })
  })

  describe('the macro title bar (F17, PR #1575 user test)', () => {
    // A 164 px Mermaid macro: the card covered the title bar and toolbar while
    // the space the macro grew into stayed empty.
    it('a macro shorter than the card: the card starts below the title bar and the macro grows under it', () => {
      expect(placeCard({ x: 100, y: 90 }, card, { width: 900, height: 164 }, gap, [], 0, 40)).toEqual({ left: 122, top: 40, side: 'right', height: 280 })
    })

    it('never opens above the pin into the title bar', () => {
      // Room above the pin in the iframe (top 38), but not below the 40 px title bar.
      expect(placeCard({ x: 380, y: 300 }, card, { width: 760, height: 320 }, gap, [], 0, 0)?.side).toBe('above')
      expect(placeCard({ x: 380, y: 300 }, card, { width: 760, height: 320 }, gap, [], 0, 40)?.side).toBe('below')
    })
  })

  // Coordinator, 2026-12-10: a place that covers no pin and needs no growth wins
  // over one that covers no pin but grows the macro; grow only when no such place exists.
  it('order: free and in the macro, then free with growth, then the usual rule', () => {
    const room = { width: 760, height: 420 }
    // Right and left do not fit; below would grow; above fits but covers a pin: the free grown place wins.
    expect(placeCard({ x: 380, y: 380 }, card, room, gap, [{ x: 380, y: 200 }], 14)?.side).toBe('below')
    // Above is free and fits: it wins over the free grown place below.
    expect(placeCard({ x: 380, y: 380 }, card, room, gap, [], 14)).toEqual({ left: 200, top: 118, side: 'above', height: 420 })
  })

  it('is null (open the modal) only when the macro is narrower than the card', () => {
    expect(placeCard({ x: 100, y: 50 }, card, { width: 359, height: 900 })).toBeNull()
    expect(placeCard({ x: 100, y: 50 }, card, { width: 360, height: 100 })).not.toBeNull()
  })
})
