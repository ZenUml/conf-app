import { describe, it, expect } from 'vitest'
import {
  MIN_TITLE_CHARS,
  controlsWidth,
  maxHeaderStage,
  moreMenuItems,
  overflowStageCap,
  overflowSteps,
  pickHeaderRow,
  pickOverflowLevel,
  pickHeaderStage,
  resolveOverflow,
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

    // Round 4 (A2): the title rule is main's; a diagram without source never
    // moves Connect MCP for the title, only when the row overflows.
    it('keeps main\'s title rule: stage 3 only for a diagram with source, Connect MCP or not', () => {
      expect(maxHeaderStage({ hasSource: false, connectMcp: true })).toBe(2)
      expect(maxHeaderStage({ hasSource: false, connectMcp: false })).toBe(2)
    })
  })

  describe('overflow: controls move into More only when the real row overflows (#1600)', () => {
    const MERMAID = MERMAID_LONG.model
    const GRAPH_MCP: HeaderModel = { ...GRAPH_PAGES.model, connectMcp: true, zoom: true }

    it('lets an overflowing row reach stage 3 when Connect MCP can move, whatever the title', () => {
      expect(overflowStageCap(GRAPH_MCP)).toBe(3)
      expect(overflowStageCap({ hasSource: false, connectMcp: false })).toBe(2)
      expect(overflowStageCap(MERMAID)).toBe(3)
    })

    // #1608: a control that main keeps reachable stays in the row. Main's row
    // runs Refined, page nav, zoom, More, Edit, Fullscreen and is cut off from
    // the right, so controls move into More from the right end first.
    it('moves Fullscreen, then Edit, then the zoom buttons, then Refined; More never moves', () => {
      expect(spillOrder(MERMAID)).toEqual(['fullscreen', 'edit', 'refined'])
      expect(spillOrder({ ...MERMAID, zoom: true })).toEqual(['fullscreen', 'edit', 'zoom', 'refined'])
      expect(spillOrder(GRAPH_MCP)).toEqual(['fullscreen', 'edit', 'zoom'])
      expect(spillOrder({ ...GRAPH_MCP, hasEdit: false })).toEqual(['fullscreen', 'zoom'])
    })

    it('climbs the stages left above main\'s stage first, then moves controls', () => {
      // Graph at main's stage 2: one stage step (Connect MCP into More), then Edit, Fullscreen, zoom.
      expect(overflowSteps(GRAPH_MCP, 2)).toBe(1 + 3)
      expect(resolveOverflow(GRAPH_MCP, 2, 0)).toEqual({ stage: 2, spill: 0 })
      expect(resolveOverflow(GRAPH_MCP, 2, 1)).toEqual({ stage: 3, spill: 0 })
      expect(resolveOverflow(GRAPH_MCP, 2, 2)).toEqual({ stage: 3, spill: 1 })
      expect(resolveOverflow(GRAPH_MCP, 2, 4)).toEqual({ stage: 3, spill: 3 })
      expect(resolveOverflow(GRAPH_MCP, 2, 9)).toEqual({ stage: 3, spill: 3 })
      // Source diagram already at stage 3 by its title: straight to Edit.
      expect(resolveOverflow(MERMAID, 3, 1)).toEqual({ stage: 3, spill: 1 })
      // Short title at stage 0: labels go before anything moves.
      expect(resolveOverflow(MERMAID, 0, 2)).toEqual({ stage: 2, spill: 0 })
    })

    it('keeps main\'s row when its widths fit, whatever else is wide', () => {
      // #1600 redo: an embed's frame grew past the column with a wide diagram
      // and the old loop read that as an overflowing row. Only widths count.
      expect(pickOverflowLevel(MERMAID, 0, () => true)).toEqual({ level: 0, stage: 0, spill: 0 })
    })

    it('picks the lowest level that fits in one pass, stages before controls', () => {
      // Graph at main's stage 2 fits only once Connect MCP and Edit have moved.
      const tried: string[] = []
      const fitsAt = (stage: number, spill: number) => { tried.push(`${stage}/${spill}`); return stage === 3 && spill >= 1 }
      expect(pickOverflowLevel(GRAPH_MCP, 2, fitsAt)).toEqual({ level: 2, stage: 3, spill: 1 })
      expect(tried).toEqual(['2/0', '3/0', '3/1'])
    })

    it('moves everything that can move when nothing fits; More stays', () => {
      expect(pickOverflowLevel(GRAPH_MCP, 2, () => false)).toEqual({ level: 4, stage: 3, spill: 3 })
    })

    it('gives the same answer from any starting row: it has no state', () => {
      const fitsAt = (stage: number, spill: number) => spill >= 2
      const first = pickOverflowLevel({ ...MERMAID, zoom: true }, 3, fitsAt)
      expect(pickOverflowLevel({ ...MERMAID, zoom: true }, 3, fitsAt)).toEqual(first)
      expect(first).toEqual({ level: 2, stage: 3, spill: 2 })
    })

    it('takes each moved control out of the row width, the zoom group by its measured width', () => {
      const z: HeaderModel = { ...MERMAID, zoom: true, zoomWidth: 64 }
      const at = (spill: number) => controlsWidth(z, 3, measureLabel, spill)
      expect(at(0) - at(1)).toBe(28 + 6) // Fullscreen
      expect(at(1) - at(2)).toBe(28 + 6) // Edit
      expect(at(2) - at(3)).toBe(64 + 6) // zoom
      expect(at(3) - at(4)).toBe(28 + 6) // Refined
    })

    // Round 4 (A4): moved controls first, Edit, Refined, Fullscreen, Connect
    // MCP, then the zoom buttons; the diagram type's own items and the
    // existing items follow.
    it('lists moved controls first in a fixed order, then the type items, then the existing items', () => {
      const mermaid = moreMenuItems({ stage: 3, hasSource: true, connectMcp: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, spilled: ['refined', 'edit'] })
      expect(mermaid.slice(0, 7)).toEqual(['edit', 'refined', 'separator', 'type-items', 'source', 'connect-mcp', 'separator'])
      const graph = moreMenuItems({ stage: 3, hasSource: false, connectMcp: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, spilled: ['zoom', 'fullscreen', 'edit'] })
      expect(graph.slice(0, 8)).toEqual(['edit', 'fullscreen', 'connect-mcp', 'zoom-in', 'zoom-out', 'separator', 'type-items', 'copy-diagram-link'])
    })

    it('keeps main\'s menu when nothing moved', () => {
      expect(moreMenuItems({ stage: 2, hasSource: false, connectMcp: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, spilled: [] }))
        .toEqual(['copy-diagram-link', 'export-png', 'separator', 'debug'])
    })
  })

  // F1 of the PR #1608 test: a control a reader can reach on main stays in the
  // row. An inline macro's frame is 100% wide and clips the row at the
  // column, so what runs past it is lost; there the overflow levels apply.
  // An embed of a text diagram has a fit-content frame: it grows with the
  // row and the page scrolls sideways to it, so every control main shows is
  // reachable and the row stays main's.
  describe('pickHeaderRow: overflow only where the frame clips the row (#1608 F1)', () => {
    const SEQUENCE_EMBED = {
      title: 'Order Service (Demonstration only)',
      model: { hasSource: true, magic: false, pages: 0, hasEdit: true, connectMcp: true, zoom: true, zoomWidth: 64 } satisfies HeaderModel,
    }
    const GRAPH_EMBED = {
      title: '',
      model: { hasSource: false, magic: false, pages: 2, hasEdit: true, connectMcp: true, zoom: true, zoomWidth: 64 } satisfies HeaderModel,
    }
    const row = (fixture: { title: string; model: HeaderModel }, column: number, clipsRow: boolean) =>
      pickHeaderRow({ ...fixture, measureTitle, measureLabel, column, fixed: CHROME + 50, edgePaddingRight: 12, clipsRow })
    // Two- and three-column page layouts, and the default column.
    const columns = [195, 221, 300, 355, 760]

    for (const column of columns) {
      it(`a fit-content frame keeps main's row at ${column} px: no control moves into More`, () => {
        for (const fixture of [SEQUENCE_EMBED, GRAPH_EMBED]) {
          const got = row(fixture, column, false)
          const clipped = row(fixture, column, true)
          expect(got.spill).toBe(0)
          expect(got.level).toBe(0)
          // Main's own stage pick, whatever the clipped frame would need.
          expect(got.stage).toBe(clipped.level === 0 ? clipped.stage : got.stage)
        }
      })
    }

    it('the 3-column Sequence embed (195 px) stays at main\'s stage 3 with Edit and Fullscreen in the row', () => {
      expect(row(SEQUENCE_EMBED, 195, false)).toMatchObject({ stage: 3, spill: 0 })
    })

    it('a clipping frame at the same width moves controls into More', () => {
      expect(row(SEQUENCE_EMBED, 195, true).spill).toBeGreaterThan(0)
      expect(row(GRAPH_EMBED, 195, true).spill).toBeGreaterThan(0)
    })

    // Live on main (lite-stg, 3-column embed of a 2-page Graph, 195 px):
    // Edit at x 171-199 is clickable, Fullscreen 205-233 is cut off.
    it('on a clipping frame, the first control to move is Fullscreen and Edit stays', () => {
      const oneMoved = []
      for (let column = 120; column <= 500; column++) {
        for (const fixture of [SEQUENCE_EMBED, GRAPH_EMBED, { title: '', model: { ...GRAPH_EMBED.model, zoom: false } }]) {
          const got = row(fixture, column, true)
          if (got.spill === 1) oneMoved.push(spillOrder(fixture.model).slice(0, 1)[0])
        }
      }
      expect(oneMoved.length).toBeGreaterThan(0)
      expect(new Set(oneMoved)).toEqual(new Set(['fullscreen']))
    })

    // Conf App division decision (#1608): a control stays in the row only if
    // it is fully inside the frame on main. Live on main, the 3-column 2-page
    // Graph embed (195 px) has Edit at x 171-199, 4 px past the edge; it may
    // move into More, after Fullscreen.
    it('moves Edit into More when, with Fullscreen gone, it would still end 4 px past a clipping frame', () => {
      const model = { ...GRAPH_EMBED.model, zoom: false }
      const fixed = CHROME + 50
      const column = fixed + controlsWidth(model, 3, measureLabel, 1) - 12 - 4
      const got = row({ title: '', model }, column, true)
      expect(got.stage).toBe(3)
      expect(spillOrder(model).slice(0, got.spill)).toEqual(['fullscreen', 'edit'])
      // Four pixels wider and Edit is fully inside: it stays.
      const wider = row({ title: '', model }, column + 4, true)
      expect(spillOrder(model).slice(0, wider.spill)).toEqual(['fullscreen'])
    })

    it('where main\'s row fits, both frame kinds give main\'s row', () => {
      expect(row(SEQUENCE_EMBED, 760, true)).toEqual(row(SEQUENCE_EMBED, 760, false))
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
    // title stage, and the row still ran 59px past the frame with the Comment
    // button. Since #1601 every overflow step is measured: stage 3 moves
    // Connect MCP into More for a type without Source, then the spill order.
    const GRAPH_COMMENTS: HeaderModel = { ...GRAPH_PAGES.model, pages: 0, connectMcp: true, comments: { count: 2 } }

    // Staging d070d4710: the comments never change the title stages.
    it('comments do not change the title stages or the stage cap', () => {
      expect(maxHeaderStage(GRAPH_COMMENTS)).toBe(2)
      expect(maxHeaderStage({ ...GRAPH_COMMENTS, hasSource: true })).toBe(3)
      const noComments = { ...GRAPH_COMMENTS, comments: undefined }
      expect(overflowStageCap(GRAPH_COMMENTS)).toBe(overflowStageCap(noComments))
    })

    // #1575 x #1601: the Comment entry is the first control to move into More,
    // and only when the measured row still overflows after the stages.
    it('Comment leads the spill order; without comments the order is main\'s', () => {
      const model = { hasEdit: true, magic: true, zoom: true }
      expect(spillOrder({ ...model, comments: { count: 2 } })).toEqual(['comment', 'fullscreen', 'edit', 'zoom', 'refined'])
      expect(spillOrder(model)).toEqual(['fullscreen', 'edit', 'zoom', 'refined'])
    })

    it('a type without Source: level 1 moves Connect MCP (stage 3), level 2 moves Comment', () => {
      expect(resolveOverflow(GRAPH_COMMENTS, 2, 0)).toEqual({ stage: 2, spill: 0 })
      expect(resolveOverflow(GRAPH_COMMENTS, 2, 1)).toEqual({ stage: 3, spill: 0 })
      expect(resolveOverflow(GRAPH_COMMENTS, 2, 2)).toEqual({ stage: 3, spill: 1 })
      expect(spillOrder(GRAPH_COMMENTS)[0]).toBe('comment')
      expect(overflowSteps(GRAPH_COMMENTS, 2)).toBe(overflowSteps({ ...GRAPH_COMMENTS, comments: undefined }, 2) + 1)
    })

    // N6 (round-2 user test): an existing control never gives way to the
    // Comment entry; stage 3 frees Connect MCP only, the page label stays.
    it('stage 3 frees Connect MCP only; spilling Comment removes exactly its entry', () => {
      const at = (s: HeaderStage, spill = 0) => controlsWidth(GRAPH_COMMENTS, s, measureLabel, spill)
      expect(at(2) - at(3)).toBe(28 + 6)
      expect(at(3, 1)).toBe(controlsWidth({ ...GRAPH_COMMENTS, comments: undefined }, 3, measureLabel, 0))
      expect(at(3) - at(3, 1)).toBe(28 + 28 + 6)
    })

    it('More lists "Comment" first once it moved, ahead of the other moved controls', () => {
      const base = { hasSource: false, connectMcp: true, isCustomContent: true, hasDeeplinkHost: true, fullscreen: false, stage: 3 as HeaderStage }
      expect(moreMenuItems({ ...base, spilled: ['comment'] }).slice(0, 3)).toEqual(['comment', 'connect-mcp', 'separator'])
      expect(moreMenuItems({ ...base, spilled: ['comment', 'edit'] }).slice(0, 3)).toEqual(['comment', 'edit', 'connect-mcp'])
      expect(moreMenuItems({ ...base })).not.toContain('comment')
      expect(moreMenuItems({ ...base, connectMcp: false, spilled: ['comment'] }).slice(0, 2)).toEqual(['comment', 'separator'])
    })

    // Every staging macro type at the widths the decision names: with comments
    // on, the last overflow level leaves the row no wider than with the flag off.
    // Extras are the measured non-modelled widths (zoom group, page arrows,
    // badges) from staging 789f0dd92; graph with pages is the widest.
    it.each([359, 340, 320, 300])('the flag never makes the row overflow more at %ipx', (frame) => {
      const fixtures: { model: HeaderModel; extras: number }[] = [
        { model: { hasSource: true, magic: false, pages: 0, hasEdit: true, connectMcp: true, comments: { count: 7 } }, extras: 0 },
        { model: { hasSource: true, magic: true, pages: 0, hasEdit: true, connectMcp: true, comments: { count: 4 } }, extras: 0 },
        { model: { hasSource: false, magic: false, pages: 0, hasEdit: true, connectMcp: true, comments: { count: 3 } }, extras: 64 + 6 },
        { model: { ...GRAPH_COMMENTS, comments: { count: 4 } }, extras: 64 + 6 + 28 + 2 + 48 + 2 + 28 + 6 },
        { model: { hasSource: false, magic: false, pages: 0, hasEdit: false, connectMcp: false, comments: { count: 12 } }, extras: 0 },
      ]
      for (const { model, extras } of fixtures) {
        const space = (m: HeaderModel, level: number) => {
          const mainStage = maxHeaderStage(m)
          const { stage, spill } = resolveOverflow(m, mainStage, level)
          return frame - CHROME - extras - controlsWidth(m, stage, measureLabel, spill)
        }
        const off = { ...model, comments: undefined }
        const firstFit = (m: HeaderModel) => {
          const max = overflowSteps(m, maxHeaderStage(m))
          for (let level = 0; level <= max; level++) if (space(m, level) >= 0) return space(m, level)
          return space(m, max)
        }
        expect(firstFit(model)).toBeGreaterThanOrEqual(Math.min(0, firstFit(off)))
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
