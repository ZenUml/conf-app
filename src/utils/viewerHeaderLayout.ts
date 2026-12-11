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
 * Overflow (#1600, round 4 decision 2026-12-11): the stage above is main's
 * title rule and stays as it is. Only when the real row still overflows the
 * frame at that stage does the header take further steps, one level per
 * measured frame (stepOverflow): first the stages left up to
 * overflowStageCap (stage 3 moves Connect MCP into More, also for a diagram
 * without source), then Comment (#1575), Edit, Refined, Fullscreen and the zoom buttons move
 * into More, in that order. More itself never moves. A row that fits at
 * main's stage is exactly main's row, however short the title gets.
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
  /** Diagram comments (Figma 07.10): the Comment button ends the row; absent when the feature is off. */
  comments?: {
    count: number
    /** F26: no Comment button (the reader cannot comment); only the count, which opens the list. */
    readOnly?: boolean
  }
  /** The zoom buttons are in the row (diagram types that zoom inline). */
  zoom?: boolean
  /** Their measured group width in px. */
  zoomWidth?: number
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

/** The last stage the title rule may pick (main's rule). */
export function maxHeaderStage(model: Pick<HeaderModel, 'hasSource' | 'connectMcp'>): HeaderStage {
  return model.hasSource ? 3 : 2
}

/** The last stage an overflowing row may reach: stage 3 also moves Connect MCP alone. */
export function overflowStageCap(model: Pick<HeaderModel, 'hasSource' | 'connectMcp'>): HeaderStage {
  return model.hasSource || model.connectMcp ? 3 : 2
}

/** A control that moves into More when the row overflows at the last stage. */
export type SpillItem = 'comment' | 'edit' | 'refined' | 'fullscreen' | 'zoom'

/** The order controls spill into More, limited to the ones present. */
export function spillOrder(model: Pick<HeaderModel, 'hasEdit' | 'magic' | 'zoom' | 'comments'>): SpillItem[] {
  const order: SpillItem[] = []
  // Diagram comments (#1575): the Comment entry is the widest control that
  // can move and the last one in the row, so it moves first.
  if (model.comments) order.push('comment')
  if (model.hasEdit) order.push('edit')
  if (model.magic) order.push('refined')
  order.push('fullscreen')
  if (model.zoom) order.push('zoom')
  return order
}

type OverflowModel = Pick<HeaderModel, 'hasSource' | 'connectMcp' | 'hasEdit' | 'magic' | 'zoom' | 'comments'>

/** How many overflow levels exist above main's stage: stages left, then controls. */
export function overflowSteps(model: OverflowModel, mainStage: HeaderStage): number {
  return Math.max(0, overflowStageCap(model) - mainStage) + spillOrder(model).length
}

/** The stage and spill count at an overflow level (0 = main's row). */
export function resolveOverflow(model: OverflowModel, mainStage: HeaderStage, level: number): { stage: HeaderStage; spill: number } {
  const stageSteps = Math.max(0, overflowStageCap(model) - mainStage)
  if (level <= stageSteps) return { stage: (mainStage + Math.max(0, level)) as HeaderStage, spill: 0 }
  return { stage: Math.max(mainStage, overflowStageCap(model)) as HeaderStage, spill: Math.min(level - stageSteps, spillOrder(model).length) }
}

/**
 * One step of the overflow loop, run after each layout with the row as it
 * really rendered. An overflowing row goes one level up and records the
 * column width at which that level overflowed. A row that fits tries one
 * level down only when the column is now wider than where the level below
 * overflowed, so the loop settles and never alternates.
 */
export function stepOverflow(options: {
  level: number
  max: number
  fits: boolean
  column: number
  failedAt: Record<number, number>
}): { level: number; failedAt: Record<number, number> } {
  const { level, max, fits, column, failedAt } = options
  if (!fits) {
    if (level >= max) return { level, failedAt }
    return { level: level + 1, failedAt: { ...failedAt, [level]: column } }
  }
  if (level > 0 && column > (failedAt[level - 1] ?? -Infinity)) return { level: level - 1, failedAt }
  return { level, failedAt }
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
  if (model.zoom && !spilled.has('zoom')) parts.push(model.zoomWidth ?? 0)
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
  if (model.comments && !spilled.has('comment')) {
    // Same geometry as Fullscreen: labelled below stage 2, icon-only after
    // (28: 16px icon, 5px padding and 1px border each side). The count is its own segment,
    // 8px padding each side, never narrower than an icon button.
    let entry = model.comments.readOnly ? 0 : stage < 2 ? 42 + measureLabel('Comment', 13) : ICON
    if (model.comments.count > 0) entry += Math.max(ICON, 16 + measureLabel(String(model.comments.count), 12))
    if (entry > 0) toolbar.push(entry)
  }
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
  | Exclude<SpillItem, 'zoom'>
  | 'zoom-in'
  | 'zoom-out'
  | 'type-items'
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
  /** Controls the overflowing row moved into More (resolveOverflow). */
  spilled?: SpillItem[]
}): MoreMenuItemId[] {
  const versions = options.isCustomContent && !!options.developer
  if (options.fullscreen) return versions ? ['versions', 'separator', 'debug'] : ['debug']
  const items: MoreMenuItemId[] = []
  // Moved controls lead in a fixed order (round 4, A4): Comment (#1575), Edit, Refined,
  // Fullscreen, Connect MCP (a diagram without source at stage 3), zoom.
  // Then 'type-items', where the diagram type's own items go, and the
  // existing items. With nothing moved the menu is main's: type items first.
  const spilled = options.spilled ?? []
  for (const id of ['comment', 'edit', 'refined', 'fullscreen'] as const) if (spilled.includes(id)) items.push(id)
  if (options.stage >= 3 && !options.hasSource && options.connectMcp) items.push('connect-mcp')
  if (spilled.includes('zoom')) items.push('zoom-in', 'zoom-out')
  if (items.length) items.push('separator', 'type-items')
  if (options.stage >= 3 && options.hasSource) {
    items.push('source')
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
