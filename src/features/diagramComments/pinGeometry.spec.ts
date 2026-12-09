import { describe, expect, it } from 'vitest'
import { findDiagramSurface, placeCard, toClient, toPercent, type Box } from './pinGeometry'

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

  it('opens right of the pin when there is room', () => {
    expect(placeCard({ x: 100, y: 100 }, card, { width: 900, height: 500 })).toEqual({ left: 116, top: 80, side: 'right' })
  })

  it('flips left near the right edge', () => {
    expect(placeCard({ x: 800, y: 100 }, card, { width: 900, height: 500 })?.side).toBe('left')
  })

  it('moves up near the bottom', () => {
    expect(placeCard({ x: 100, y: 480 }, card, { width: 900, height: 500 })?.top).toBe(260)
  })

  it('is null (open the modal) when neither side has 360 x 240 px', () => {
    expect(placeCard({ x: 300, y: 50 }, card, { width: 600, height: 500 })).toBeNull()
    expect(placeCard({ x: 100, y: 50 }, card, { width: 900, height: 200 })).toBeNull()
  })
})
