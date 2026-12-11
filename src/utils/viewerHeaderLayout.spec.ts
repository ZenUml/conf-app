import { describe, it, expect } from 'vitest'
import {
  MIN_TITLE_CHARS,
  controlsWidth,
  maxHeaderStage,
  overflowHeaderStages,
  moreMenuItems,
  pickHeaderStage,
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

  // Figma Conf App 07.10 (PR #1575): the Comment button ends the header row.
  // Narrow macros (staging, 340px frame) cut it off the right edge; from stage
  // 2 it drops its label (icon and count stay) so the row fits.
  describe('the diagram-comments button', () => {
    const withComments = (count: number): HeaderModel => ({ ...PLANTUML_SHORT.model, comments: { count } })

    it('is counted in the controls at every stage', () => {
      for (const s of [0, 1, 2, 3] as HeaderStage[]) {
        expect(controlsWidth(withComments(3), s, measureLabel)).toBeGreaterThan(controlsWidth(PLANTUML_SHORT.model, s, measureLabel))
      }
    })

    // F26 (Figma 07.08): a reader who cannot comment has no Comment button,
    // only the open count, so the row reserves only the count.
    it('read-only: only the count segment, the same at every stage', () => {
      const ro = (count: number): HeaderModel => ({ ...PLANTUML_SHORT.model, comments: { count, readOnly: true } })
      const extra = (s: HeaderStage) => controlsWidth(ro(3), s, measureLabel) - controlsWidth(PLANTUML_SHORT.model, s, measureLabel)
      expect(extra(0)).toBe(28 + 6)
      expect(extra(2)).toBe(extra(0))
    })

    it('drops its label from stage 2, and the count adds the same width at every stage', () => {
      const extra = (s: HeaderStage, count: number) => controlsWidth(withComments(count), s, measureLabel) - controlsWidth(PLANTUML_SHORT.model, s, measureLabel)
      expect(extra(1, 0) - extra(2, 0)).toBeGreaterThanOrEqual(measureLabel('Comment', 13))
      expect(extra(2, 0)).toBe(extra(3, 0))
      expect(extra(2, 12) - extra(2, 0)).toBe(extra(0, 12) - extra(0, 0))
    })

    // Graph with pages at 340px (staging, 8324b0c92): stage 2 is its last
    // stage, and the row still ran 59px past the frame with the Comment
    // button. With comments on, a type without Source gets a stage 3 that
    // moves Connect MCP into More. Flag off keeps stage 2 as the last stage.
    const GRAPH_COMMENTS: HeaderModel = { ...GRAPH_PAGES.model, pages: 0, connectMcp: true, comments: { count: 2 } }

    // Staging d070d4710: a single-page graph at 359px moved to stage 3 (Connect
    // MCP into More) to win title characters, where 8324b0c92 kept it at
    // stage 2. The comments-only stages are for overflow, never for the title.
    it('a type without Source keeps stage 2 as its last title stage; 3 and 4 are overflow-only', () => {
      expect(maxHeaderStage(GRAPH_COMMENTS)).toBe(2)
      expect(maxHeaderStage({ ...GRAPH_COMMENTS, hasSource: true })).toBe(3)
      expect(overflowHeaderStages(GRAPH_COMMENTS)).toEqual([3, 4])
      expect(overflowHeaderStages({ ...GRAPH_COMMENTS, connectMcp: false, comments: { count: 2 } })).toEqual([4])
      expect(overflowHeaderStages({ ...GRAPH_COMMENTS, hasSource: true })).toEqual([4])
      expect(overflowHeaderStages({ ...GRAPH_COMMENTS, comments: undefined })).toEqual([])
    })

    it('a type without Source does not leave stage 2 while the row fits', () => {
      const pick = (space: Record<number, number>) => pickHeaderStage({
        title: 'Payments platform regional topology', maxStage: 2, overflowStages: [3, 4], measureTitle, titleSpaceAt: s => space[s],
      }).stage
      expect(pick({ 0: -60, 1: -40, 2: 4, 3: 86, 4: 148 })).toBe(2)
      expect(pick({ 0: -90, 1: -70, 2: -26, 3: 56, 4: 118 })).toBe(3)
      expect(pick({ 0: -200, 1: -180, 2: -140, 3: -58, 4: 4 })).toBe(4)
    })

    // N6 (round-2 user test): stage 3 hid the "1 of 2" label at 320-359px with
    // the flag on; flag off kept it. An existing control never gives way to
    // the Comment entry: stage 3 frees Connect MCP only, then stage 4 moves
    // Comment into More.
    it('its stage 3 frees Connect MCP only; the page label stays at every stage', () => {
      const at = (s: HeaderStage) => controlsWidth(GRAPH_COMMENTS, s, measureLabel)
      expect(at(2) - at(3)).toBe(28 + 6)
      expect(overflowHeaderStages({ ...GRAPH_COMMENTS, connectMcp: false })).toEqual([4])
      expect(moreMenuItems({ stage: 3, hasSource: false, connectMcp: true, comments: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false }).slice(0, 2))
        .toEqual(['connect-mcp', 'separator'])
    })

    // Decision msg_31051e55c319: below the width where even stage 3 fits, the
    // Comment entry moves into More ("Comment (N)"); zoom and every other
    // control stay. Stage 4 is used only when the row would overflow, never
    // to win title characters.
    it('stage 4 drops the Comment entry from the row', () => {
      const at = (s: HeaderStage) => controlsWidth(GRAPH_COMMENTS, s, measureLabel)
      expect(at(4)).toBe(controlsWidth({ ...GRAPH_COMMENTS, comments: undefined }, 4, measureLabel))
      expect(at(3) - at(4)).toBe(28 + 28 + 6)
    })

    it('picks stage 4 only when the last stage still overflows', () => {
      const pick = (space: Record<number, number>) => pickHeaderStage({
        title: 'Payments topology', maxStage: 3, overflowStages: [4], measureTitle, titleSpaceAt: s => space[s],
      }).stage
      expect(pick({ 0: -200, 1: -150, 2: -90, 3: 5, 4: 70 })).toBe(3)
      expect(pick({ 0: -200, 1: -150, 2: -90, 3: -10, 4: 52 })).toBe(4)
      expect(pickHeaderStage({ title: 'x', maxStage: 3, measureTitle, titleSpaceAt: () => -10 }).stage).toBe(3)
    })

    it('More lists "Comment" first at stage 4 only', () => {
      const base = { hasSource: false, connectMcp: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, comments: true }
      expect(moreMenuItems({ ...base, stage: 4 }).slice(0, 3)).toEqual(['comment', 'connect-mcp', 'separator'])
      expect(moreMenuItems({ ...base, stage: 3 })).not.toContain('comment')
      expect(moreMenuItems({ ...base, comments: false, stage: 3 })).not.toContain('comment')
      expect(moreMenuItems({ ...base, connectMcp: false, stage: 4 }).slice(0, 2)).toEqual(['comment', 'separator'])
    })

    // Every staging macro type at the widths the decision names: with comments
    // on, the picked stage never leaves the controls past the row's edge.
    // Extras are the measured non-modelled widths (zoom group, page arrows,
    // badges) from staging 789f0dd92; graph with pages is the widest.
    it.each([359, 340, 320, 300])('nothing overflows at %ipx', (frame) => {
      const fixtures: { model: HeaderModel; extras: number }[] = [
        { model: { hasSource: true, magic: false, pages: 0, hasEdit: true, connectMcp: true, comments: { count: 7 } }, extras: 0 },
        { model: { hasSource: true, magic: true, pages: 0, hasEdit: true, connectMcp: true, comments: { count: 4 } }, extras: 0 },
        { model: { hasSource: false, magic: false, pages: 0, hasEdit: true, connectMcp: true, comments: { count: 3 } }, extras: 64 + 6 },
        // The page nav (arrows and the 48px "1 of 2" label) is measured, never modelled.
        { model: { ...GRAPH_COMMENTS, comments: { count: 4 } }, extras: 64 + 6 + 28 + 2 + 48 + 2 + 28 + 6 },
        { model: { hasSource: false, magic: false, pages: 0, hasEdit: false, connectMcp: false, comments: { count: 12 } }, extras: 0 },
      ]
      for (const { model, extras } of fixtures) {
        const space = (s: HeaderStage) => frame - CHROME - extras - controlsWidth(model, s, measureLabel)
        const { stage } = pickHeaderStage({ title: 'Payments platform regional topology', maxStage: maxHeaderStage(model), overflowStages: overflowHeaderStages(model), measureTitle, titleSpaceAt: space })
        // Graph with pages at 300px overflows with the flag off too (its last
        // stage keeps Connect MCP, 28 + 6, in the row). The flag never makes it
        // worse, and no existing control gives way (N6).
        const flagOff = frame - CHROME - extras - controlsWidth({ ...model, comments: undefined }, maxHeaderStage(model), measureLabel) - (model.connectMcp && !model.hasSource ? 28 + 6 : 0)
        expect(space(stage)).toBeGreaterThanOrEqual(Math.min(0, flagOff))
      }
    })

    it('a model without comments measures as before (flag off)', () => {
      expect(controlsWidth({ ...PLANTUML_SHORT.model }, 0, measureLabel)).toBe(controlsWidth(PLANTUML_SHORT.model, 0, measureLabel))
      expect(controlsWidth(PLANTUML_SHORT.model, 0, measureLabel)).toBe(controlsWidth({ ...PLANTUML_SHORT.model, comments: undefined }, 0, measureLabel))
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
