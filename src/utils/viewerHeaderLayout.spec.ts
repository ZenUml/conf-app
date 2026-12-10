import { describe, it, expect } from 'vitest'
import {
  MIN_TITLE_CHARS,
  controlsWidth,
  maxHeaderStage,
  moreMenuItems,
  pickHeaderSpill,
  pickHeaderStage,
  spillOrder,
  visibleTitleChars,
  type HeaderModel,
  type HeaderStage,
} from './viewerHeaderLayout'

// Deterministic stand-ins for canvas measureText (jsdom has no canvas): the
// title (600 14px) averages ~7.5px a glyph, a 13px button label ~7px, a 12px
// chip label ~6.5px. The stage logic only needs widths to be monotonic in
// length; the exact font metrics come from the browser at runtime.
const measureTitle = (text: string) => text.length * 7.5
const measureLabel = (text: string, size: 12 | 13) => text.length * (size === 13 ? 7 : 6.5)

// The three macros the Claude Design prototype (viewer-header-prototype.dc.html,
// MACROS) is built around.
const MERMAID_LONG = {
  title: 'Checkout service: order placement with payment retry and inventory compensation',
  model: { hasSource: true, magic: true, pages: 0, hasEdit: true, connectMcp: true } satisfies HeaderModel,
}
const PLANTUML_SHORT = {
  title: 'Auth token refresh',
  model: { hasSource: true, magic: false, pages: 0, hasEdit: true, connectMcp: true } satisfies HeaderModel,
}
const GRAPH_PAGES = {
  title: 'Payments platform regional deployment topology (EU-West, US-East, failover)',
  model: { hasSource: false, magic: false, pages: 3, hasEdit: true } satisfies HeaderModel,
}

// Prototype geometry: 1px frame border each side, 12px header padding each
// side, 12px between the title area and the controls.
const CHROME = 2 + 24 + 12
const stageAt = (fixture: { title: string; model: HeaderModel }, column: number) =>
  pickHeaderStage({
    title: fixture.title,
    maxStage: maxHeaderStage(fixture.model),
    measureTitle,
    titleSpaceAt: (s) => column - CHROME - controlsWidth(fixture.model, s, measureLabel),
  })

describe('viewerHeaderLayout', () => {
  describe('visibleTitleChars', () => {
    it('returns the whole title when it fits', () => {
      expect(visibleTitleChars('Auth token refresh', 1000, measureTitle)).toBe(18)
    })

    it('counts the characters that fit in front of the ellipsis when truncated', () => {
      // 10 chars + '…' = 11 glyphs * 7.5 = 82.5 <= 85; 11 chars + '…' = 90 > 85.
      expect(visibleTitleChars('abcdefghijklmnopqrstuvwxyz', 85, measureTitle)).toBe(10)
    })

    it('returns 0 when not even one character fits', () => {
      expect(visibleTitleChars('abc', 5, measureTitle)).toBe(0)
      expect(visibleTitleChars('abc', -40, measureTitle)).toBe(0)
    })
  })

  describe('maxHeaderStage', () => {
    it('allows stage 3 (Source + Connect MCP into More) only when the diagram has source', () => {
      expect(maxHeaderStage(MERMAID_LONG.model)).toBe(3)
      expect(maxHeaderStage(GRAPH_PAGES.model)).toBe(2)
    })

    it('allows stage 3 for a diagram without source when Connect MCP can move into More (#1600)', () => {
      expect(maxHeaderStage({ hasSource: false, connectMcp: true })).toBe(3)
      expect(maxHeaderStage({ hasSource: false, connectMcp: false })).toBe(2)
    })
  })

  describe('spill: controls move into More only when the row would overflow (#1600)', () => {
    const MERMAID = MERMAID_LONG.model
    const GRAPH_MCP: HeaderModel = { ...GRAPH_PAGES.model, connectMcp: true }

    it('moves Edit first, then Refined, then Fullscreen, skipping the ones that are absent', () => {
      expect(spillOrder(MERMAID)).toEqual(['edit', 'refined', 'fullscreen'])
      expect(spillOrder(GRAPH_MCP)).toEqual(['edit', 'fullscreen'])
      expect(spillOrder({ ...GRAPH_MCP, hasEdit: false })).toEqual(['fullscreen'])
    })

    it('counts Connect MCP for a diagram without source and drops it at stage 3', () => {
      expect(controlsWidth(GRAPH_MCP, 3, measureLabel)).toBeLessThan(controlsWidth(GRAPH_MCP, 2, measureLabel))
      expect(controlsWidth(GRAPH_MCP, 2, measureLabel) - controlsWidth(GRAPH_MCP, 3, measureLabel)).toBe(28 + 6)
    })

    it('takes each moved control out of the row width', () => {
      const at = (spill: number) => controlsWidth(MERMAID, 3, measureLabel, spill)
      expect(at(0) - at(1)).toBe(28 + 6) // Edit
      expect(at(1) - at(2)).toBe(28 + 6) // Refined
      expect(at(2) - at(3)).toBe(28 + 6) // Fullscreen
    })

    it('moves nothing while the row fits, even when the title is short of the minimum', () => {
      expect(pickHeaderSpill({ model: MERMAID, spaceAt: () => 3 })).toBe(0)
      expect(pickHeaderSpill({ model: MERMAID, spaceAt: () => 0 })).toBe(0)
    })

    it('moves the fewest controls that make the row fit', () => {
      // Each moved control frees 34 px; the row is 40 px too wide at spill 0.
      expect(pickHeaderSpill({ model: MERMAID, spaceAt: (k) => -40 + 34 * k })).toBe(2)
      expect(pickHeaderSpill({ model: MERMAID, spaceAt: (k) => -20 + 34 * k })).toBe(1)
    })

    it('stops at the last control when nothing makes the row fit', () => {
      expect(pickHeaderSpill({ model: MERMAID, spaceAt: () => -500 })).toBe(3)
      expect(pickHeaderSpill({ model: GRAPH_MCP, spaceAt: () => -500 })).toBe(2)
    })

    it('lists the moved controls first in More, in row order, then a divider', () => {
      const items = moreMenuItems({ stage: 3, hasSource: true, connectMcp: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, spilled: ['edit', 'refined'] })
      expect(items.slice(0, 6)).toEqual(['refined', 'edit', 'separator', 'source', 'connect-mcp', 'separator'])
      const all = moreMenuItems({ stage: 3, hasSource: false, connectMcp: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, spilled: ['edit', 'fullscreen'] })
      expect(all.slice(0, 5)).toEqual(['edit', 'fullscreen', 'separator', 'connect-mcp', 'separator'])
    })
  })

  describe('controlsWidth', () => {
    it('shrinks monotonically through the stages', () => {
      for (const { model } of [MERMAID_LONG, PLANTUML_SHORT, GRAPH_PAGES]) {
        const widths = [0, 1, 2, 3].map(s => controlsWidth(model, s as HeaderStage, measureLabel))
        for (let i = 1; i < widths.length; i++) expect(widths[i]).toBeLessThanOrEqual(widths[i - 1])
      }
    })

    it('only changes at stage 3 when the diagram has source to move', () => {
      expect(controlsWidth(GRAPH_PAGES.model, 3, measureLabel)).toBe(controlsWidth(GRAPH_PAGES.model, 2, measureLabel))
      expect(controlsWidth(PLANTUML_SHORT.model, 3, measureLabel)).toBeLessThan(controlsWidth(PLANTUML_SHORT.model, 2, measureLabel))
    })

    it('makes Edit icon-only at stage 1 only when Edit is present', () => {
      // Without Connect MCP too, which also turns icon-only at stage 1.
      const noEdit = { ...PLANTUML_SHORT.model, hasEdit: false, connectMcp: false }
      expect(controlsWidth(noEdit, 0, measureLabel)).toBe(controlsWidth(noEdit, 1, measureLabel))
    })

    it('labels Connect MCP at stage 0 and makes it icon-only from stage 1', () => {
      const mcp = { ...PLANTUML_SHORT.model, connectMcp: true, hasEdit: false }
      const s0 = controlsWidth(mcp, 0, measureLabel)
      const s1 = controlsWidth(mcp, 1, measureLabel)
      // Labelled: 8px padding + 1px border each side, 16px icon, 6px gap and
      // 'MCP' (3 glyphs at 7px), against a 28px icon-only button.
      expect(s0 - s1).toBe(40 + 3 * 7 - 28)
      // Icon-only it is a 28px button 6px from Source.
      const without = { ...mcp, connectMcp: false }
      expect(s1).toBe(controlsWidth(without, 1, measureLabel) + 28 + 6)
      // Stage 3 moves it into More with Source.
      expect(controlsWidth(mcp, 3, measureLabel)).toBe(controlsWidth(without, 3, measureLabel))
    })

    it('measures the Connect MCP label the button test gives it', () => {
      const mcp = { ...PLANTUML_SHORT.model, connectMcp: true, hasEdit: false }
      const longer = { ...mcp, connectMcpLabel: 'Use with AI' }
      // 'Use with AI' is 11 glyphs against 'MCP''s 3, at 7px each; icon-only it is the same button.
      expect(controlsWidth(longer, 0, measureLabel) - controlsWidth(mcp, 0, measureLabel)).toBe((11 - 3) * 7)
      expect(controlsWidth(longer, 1, measureLabel)).toBe(controlsWidth(mcp, 1, measureLabel))
    })

    it('reserves the page navigation width for multi-page diagrams', () => {
      const one = { ...GRAPH_PAGES.model, pages: 1 }
      expect(controlsWidth(GRAPH_PAGES.model, 0, measureLabel)).toBeGreaterThan(controlsWidth(one, 0, measureLabel))
    })
  })

  describe('pickHeaderStage — prototype fixtures', () => {
    // Expected stage per column width. Read as: the smallest stage at which
    // the title still shows >= min(24, title.length) characters. 400 and 500
    // are below the desktop 560px floor; they exercise stages 2 and 3, which
    // a real header reaches sooner once Create / Connect / slot actions add
    // their own width (the component measures those).
    it.each([
      [400, 3], [500, 2], [560, 1], [680, 0], [760, 0], [1000, 0],
    ])('long Mermaid title with source + Refined at %ipx → stage %i', (column, stage) => {
      expect(stageAt(MERMAID_LONG, column).stage).toBe(stage)
    })

    it.each([560, 680, 760, 1000])('short PlantUML title keeps every label at %ipx', (column) => {
      const result = stageAt(PLANTUML_SHORT, column)
      expect(result.stage).toBe(0)
      expect(result.chars).toBe(PLANTUML_SHORT.title.length)
    })

    it.each([
      [400, 2], [500, 2], [560, 1], [680, 0], [760, 0], [1000, 0],
    ])('3-page Graph with a long title and no source at %ipx → stage %i', (column, stage) => {
      expect(stageAt(GRAPH_PAGES, column).stage).toBe(stage)
    })

    it('never goes past stage 2 for a diagram without source, even when the title is crushed', () => {
      expect(stageAt(GRAPH_PAGES, 300).stage).toBe(2)
    })

    it('stops at the last stage and reports what is visible there when nothing satisfies the minimum', () => {
      const result = stageAt(MERMAID_LONG, 300)
      expect(result.stage).toBe(3)
      expect(result.chars).toBeLessThan(MIN_TITLE_CHARS)
    })

    it('is monotonic: a wider column never needs a higher stage', () => {
      for (const fixture of [MERMAID_LONG, PLANTUML_SHORT, GRAPH_PAGES]) {
        let previous = 3
        for (let column = 400; column <= 1200; column += 10) {
          const { stage } = stageAt(fixture, column)
          expect(stage).toBeLessThanOrEqual(previous)
          previous = stage
        }
      }
    })

    it('shows at least the minimum number of title characters at the chosen stage', () => {
      for (const fixture of [MERMAID_LONG, GRAPH_PAGES]) {
        for (const column of [560, 680, 760, 1000]) {
          const { chars } = stageAt(fixture, column)
          expect(chars).toBeGreaterThanOrEqual(Math.min(MIN_TITLE_CHARS, fixture.title.length))
        }
      }
    })

    it('treats a title shorter than the minimum as satisfied once it is fully visible', () => {
      const result = pickHeaderStage({
        title: 'Flow',
        maxStage: 3,
        measureTitle,
        titleSpaceAt: (s) => [10, 20, 40, 400][s],
      })
      expect(result).toEqual({ stage: 2, chars: 4, titleSpace: 40 })
    })
  })

  describe('moreMenuItems', () => {
    const base = { hasSource: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, developer: true }

    it('lists the former bottom-pill actions, then debug info, below stage 3', () => {
      for (const stage of [0, 1, 2] as HeaderStage[]) {
        expect(moreMenuItems({ ...base, stage })).toEqual([
          'copy-diagram-link', 'export-png', 'versions', 'separator', 'debug',
        ])
      }
    })

    it('leads with Source at stage 3', () => {
      expect(moreMenuItems({ ...base, stage: 3 })).toEqual([
        'source', 'separator',
        'copy-diagram-link', 'export-png', 'versions', 'separator', 'debug',
      ])
    })

    it('lists Connect MCP after Source at stage 3', () => {
      expect(moreMenuItems({ ...base, connectMcp: true, stage: 3 }).slice(0, 3)).toEqual([
        'source', 'connect-mcp', 'separator',
      ])
      expect(moreMenuItems({ ...base, connectMcp: true, stage: 2 })).not.toContain('connect-mcp')
    })

    it('lists Connect MCP without Source at stage 3 for a diagram without source (#1600)', () => {
      expect(moreMenuItems({ ...base, hasSource: false, connectMcp: true, stage: 3 }).slice(0, 2)).toEqual(['connect-mcp', 'separator'])
      expect(moreMenuItems({ ...base, hasSource: false, connectMcp: true, stage: 2 })).not.toContain('connect-mcp')
    })

    it('never lists Source or Connect MCP for a diagram without source', () => {
      expect(moreMenuItems({ ...base, hasSource: false, stage: 3 })).toEqual([
        'copy-diagram-link', 'export-png', 'versions', 'separator', 'debug',
      ])
    })

    it('drops Copy diagram link and Versions without custom content', () => {
      expect(moreMenuItems({ ...base, isCustomContent: false, stage: 0 })).toEqual([
        'export-png', 'separator', 'debug',
      ])
    })

    it('drops Copy diagram link when the variant has no deeplink host (asyncapi)', () => {
      expect(moreMenuItems({ ...base, hasDeeplinkHost: false, stage: 0 })).toEqual([
        'export-png', 'versions', 'separator', 'debug',
      ])
    })

    // F70: Versions only prints to the developer console, a dead end for an
    // author who looks for history. It is listed for developers only.
    it('hides Versions from non-developers, inline and in Fullscreen', () => {
      expect(moreMenuItems({ ...base, developer: false, stage: 0 })).toEqual([
        'copy-diagram-link', 'export-png', 'separator', 'debug',
      ])
      expect(moreMenuItems({ ...base, developer: false, fullscreen: true, stage: 3 })).toEqual(['debug'])
    })

    it('puts Versions before a divider and debug in Fullscreen for custom content', () => {
      expect(moreMenuItems({ ...base, fullscreen: true, stage: 3 })).toEqual(['versions', 'separator', 'debug'])
      expect(moreMenuItems({ ...base, fullscreen: true, stage: 0, isCustomContent: false })).toEqual(['debug'])
      expect(moreMenuItems({ ...base, fullscreen: true, stage: 3, hasDeeplinkHost: false })).toEqual(['versions', 'separator', 'debug'])
    })
  })
})
