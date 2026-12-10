/**
 * Staged collapse for the inline viewer header (Claude Design prototype
 * "viewer-header-prototype", 2026-10). The header gives up action labels in a
 * fixed order until the title has room again, instead of collapsing at fixed
 * container-query breakpoints that ignored how long the title actually is:
 *
 *   stage 0  every label shown
 *   stage 1  Edit, Refined and Connect MCP become icon-only
 *   stage 2  Fullscreen becomes icon-only
 *   stage 3  Source and Connect MCP move into the More (⋯) menu
 *            (only when there is one of them to move; otherwise stage 2 is
 *            the last)
 *
 * The chosen stage is the smallest one at which the title shows at least
 * min(MIN_TITLE_CHARS, title.length) characters. Everything here is pure: the
 * component injects text measurement (canvas measureText in the browser) and
 * the space the title gets at each stage.
 *
 * Spill (#1600, Conf App division 2026-12-11): when the row still overflows
 * the frame at the chosen stage, Edit, then Refined, then Fullscreen move into
 * More, as few as make the row fit. Zoom and the page navigation stay in the
 * row. A row that fits spills nothing, however short the title gets, so wider
 * macros are unchanged.
 */

export type HeaderStage = 0 | 1 | 2 | 3

export const MIN_TITLE_CHARS = 24

export const HEADER_STAGE_NAMES: Record<HeaderStage, string> = {
  0: 'all labels',
  1: 'Edit + Refined + Connect MCP → icon',
  2: 'Fullscreen → icon',
  3: 'Source + Connect MCP → More',
}

/** What the header contains — only the parts whose width depends on the stage. */
export interface HeaderModel {
  /** Source is present (text-DSL diagram types). */
  hasSource: boolean
  /** The Refined (Magic) toggle is present. */
  magic: boolean
  /** Diagram page count; page navigation shows when > 1. */
  pages: number
  /** The Edit button is present. */
  hasEdit: boolean
  /** Connect MCP sits next to Source (inline, every diagram type). */
  connectMcp?: boolean
  /** Its stage-0 label; "MCP" unless the button test gives another. */
  connectMcpLabel?: string
}

/** Width in px of a button label at the given font size (500 weight). */
export type MeasureLabel = (text: string, size: 12 | 13) => number
/** Width in px of title text (600 14px). */
export type MeasureTitle = (text: string) => number

// Geometry from the prototype: 28px square icon buttons, 6px between
// controls, 2px inside a split button or the page-nav group.
const ICON = 28
const GAP = 6
const SEPARATOR = 1

export function maxHeaderStage(model: Pick<HeaderModel, 'hasSource' | 'connectMcp'>): HeaderStage {
  return model.hasSource || model.connectMcp ? 3 : 2
}

/** A control that moves into More when the row overflows at the last stage. */
export type SpillItem = 'edit' | 'refined' | 'fullscreen'

/** The order controls spill into More, limited to the ones present. */
export function spillOrder(model: Pick<HeaderModel, 'hasEdit' | 'magic'>): SpillItem[] {
  const order: SpillItem[] = []
  if (model.hasEdit) order.push('edit')
  if (model.magic) order.push('refined')
  order.push('fullscreen')
  return order
}

/**
 * How many controls (in spillOrder) move into More: the fewest at which the
 * row fits, that is `spaceAt(spill)` (the title's raw space, negative when the
 * row overflows) is not negative. All of them when nothing fits.
 */
export function pickHeaderSpill(options: {
  model: Pick<HeaderModel, 'hasEdit' | 'magic'>
  spaceAt: (spill: number) => number
}): number {
  const max = spillOrder(options.model).length
  for (let spill = 0; spill < max; spill++) {
    if (options.spaceAt(spill) >= 0) return spill
  }
  return max
}

/**
 * Stage-dependent width of the controls to the right of the title. The zoom
 * group keeps the same width at every stage and is accounted for by the DOM
 * measurement in GenericViewer, alongside badges and injected actions.
 */
export function controlsWidth(model: HeaderModel, stage: HeaderStage, measureLabel: MeasureLabel, spill = 0): number {
  const spilled = new Set(spillOrder(model).slice(0, spill))
  const parts: number[] = []
  if (model.magic && !spilled.has('refined')) {
    // 1px border + 8px padding each side, 16px icon, 5px gap, "Refined" label.
    parts.push(stage < 1 ? 2 + 8 + 16 + 5 + measureLabel('Refined', 12) + 8 : ICON)
  }
  if (model.pages > 1) {
    // prev + "1 of N" (6px padding each side) + next, 2px apart.
    parts.push(ICON + 2 + 12 + measureLabel(`1 of ${model.pages}`, 12) + 2 + ICON)
  }
  const toolbar: number[] = []
  if (stage < 3) {
    // Source icon, then Connect MCP: labelled at stage 0 (8px padding
    // + 1px border each side, 16px icon, 6px gap, label), icon-only after.
    // The separator follows Source only.
    if (model.hasSource) toolbar.push(ICON)
    if (model.connectMcp) toolbar.push(stage < 1 ? 40 + measureLabel(model.connectMcpLabel ?? 'MCP', 13) : ICON)
    if (model.hasSource) toolbar.push(SEPARATOR)
  }
  toolbar.push(ICON) // More
  if (model.hasEdit && !spilled.has('edit')) {
    // 8px padding + 1px border each side, 16px icon, 6px gap, label.
    toolbar.push(stage < 1 ? 40 + measureLabel('Edit', 13) : ICON)
  }
  // 10px padding each side, 16px icon, 6px gap, label.
  if (!spilled.has('fullscreen')) toolbar.push(stage < 2 ? 42 + measureLabel('Fullscreen', 13) : ICON)
  parts.push(sum(toolbar) + GAP * (toolbar.length - 1))
  return sum(parts) + GAP * (parts.length - 1)
}

/** How many title characters are visible in `width` px, ellipsis included. */
export function visibleTitleChars(title: string, width: number, measureTitle: MeasureTitle): number {
  if (measureTitle(title) <= width) return title.length
  let lo = 0
  let hi = title.length
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (measureTitle(title.slice(0, mid) + '…') <= width) lo = mid
    else hi = mid - 1
  }
  return lo
}

export interface HeaderStageResult {
  stage: HeaderStage
  /** Title characters visible at that stage. */
  chars: number
  /** Width in px the title gets at that stage (never negative). */
  titleSpace: number
}

export function pickHeaderStage(options: {
  title: string
  maxStage: HeaderStage
  measureTitle: MeasureTitle
  /** Width available to the title at each stage, in px. */
  titleSpaceAt: (stage: HeaderStage) => number
  minChars?: number
}): HeaderStageResult {
  const { title, maxStage, measureTitle, titleSpaceAt } = options
  const need = Math.min(options.minChars ?? MIN_TITLE_CHARS, title.length)
  let result: HeaderStageResult = { stage: 0, chars: 0, titleSpace: 0 }
  for (let s = 0; s <= maxStage; s++) {
    const stage = s as HeaderStage
    const titleSpace = Math.max(0, Math.round(titleSpaceAt(stage)))
    const chars = visibleTitleChars(title, titleSpace, measureTitle)
    result = { stage, chars, titleSpace }
    if (chars >= need) break
  }
  return result
}

export type MoreMenuItemId =
  | SpillItem
  | 'source'
  | 'connect-mcp'
  | 'separator'
  | 'copy-diagram-link'
  | 'export-png'
  | 'versions'
  | 'debug'

/**
 * Contents of the header More (⋯) menu, top to bottom. Inline, it holds the
 * actions the bottom pill used to carry, led by Source and Connect MCP once
 * stage 3 moves them out of the toolbar. Fullscreen shows those actions as
 * header buttons, so its menu holds Versions and Download debug info.
 * Versions only prints history to the developer console, so it is listed for
 * developers (zenumlDebug) only (IMPACT-MAP F70).
 */
export function moreMenuItems(options: {
  stage: HeaderStage
  hasSource: boolean
  /** Connect MCP sits next to Source (inline). */
  connectMcp?: boolean
  isCustomContent: boolean
  hasDeeplinkHost: boolean
  fullscreen: boolean
  /** localStorage.zenumlDebug is set: show developer-only items (Versions). */
  developer?: boolean
  /** Controls the overflowing row moved into More (pickHeaderSpill). */
  spilled?: SpillItem[]
}): MoreMenuItemId[] {
  const versions = options.isCustomContent && !!options.developer
  if (options.fullscreen) return versions ? ['versions', 'separator', 'debug'] : ['debug']
  const items: MoreMenuItemId[] = []
  // Moved controls lead, in the order the row shows them.
  const spilled = options.spilled ?? []
  for (const id of ['refined', 'edit', 'fullscreen'] as const) if (spilled.includes(id)) items.push(id)
  if (items.length) items.push('separator')
  if (options.stage >= 3 && (options.hasSource || options.connectMcp)) {
    if (options.hasSource) items.push('source')
    if (options.connectMcp) items.push('connect-mcp')
    items.push('separator')
  }
  if (options.isCustomContent && options.hasDeeplinkHost) items.push('copy-diagram-link')
  items.push('export-png')
  if (versions) items.push('versions')
  items.push('separator', 'debug')
  return items
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}
