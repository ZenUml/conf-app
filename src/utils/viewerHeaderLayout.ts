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
 *            (only when the diagram has source; otherwise stage 2 is the last)
 *
 * The chosen stage is the smallest one at which the title shows at least
 * min(MIN_TITLE_CHARS, title.length) characters. Everything here is pure: the
 * component injects text measurement (canvas measureText in the browser) and
 * the space the title gets at each stage.
 */

export type HeaderStage = 0 | 1 | 2 | 3 | 4

export const MIN_TITLE_CHARS = 24

export const HEADER_STAGE_NAMES: Record<HeaderStage, string> = {
  0: 'all labels',
  1: 'Edit + Refined + Connect MCP → icon',
  2: 'Fullscreen → icon',
  3: 'Source + Connect MCP → More (with comments: page label hidden)',
  4: 'Comment → More (comments on, the row still overflows at stage 3)',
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
    /** Width of the graph "1 of N" page label (6px padding each side); stage 3 hides it. */
    pageLabel?: number
  }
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

/** The last stage the header may use to win title characters. */
export function maxHeaderStage(model: Pick<HeaderModel, 'hasSource'>): HeaderStage {
  return model.hasSource ? 3 : 2
}

/**
 * Stages used only when the controls still overflow the row at the last
 * title stage, in order. Diagram comments add a button that never shrinks
 * below an icon: a type without Source first moves Connect MCP into More and
 * hides the page label (stage 3), then any type moves Comment into More
 * (stage 4). Without comments: none, so nothing changes.
 */
export function overflowHeaderStages(model: Pick<HeaderModel, 'hasSource' | 'connectMcp' | 'comments'>): HeaderStage[] {
  if (!model.comments) return []
  if (model.hasSource) return [4]
  return model.connectMcp || model.comments.pageLabel ? [3, 4] : [4]
}

/**
 * Stage-dependent width of the controls to the right of the title. The zoom
 * group keeps the same width at every stage and is accounted for by the DOM
 * measurement in GenericViewer, alongside badges and injected actions.
 */
export function controlsWidth(model: HeaderModel, stage: HeaderStage, measureLabel: MeasureLabel): number {
  const parts: number[] = []
  if (model.magic) {
    // 1px border + 8px padding each side, 16px icon, 5px gap, "Refined" label.
    parts.push(stage < 1 ? 2 + 8 + 16 + 5 + measureLabel('Refined', 12) + 8 : ICON)
  }
  if (model.pages > 1) {
    // prev + "1 of N" (6px padding each side) + next, 2px apart.
    parts.push(ICON + 2 + 12 + measureLabel(`1 of ${model.pages}`, 12) + 2 + ICON)
  }
  const toolbar: number[] = []
  if (model.hasSource && stage < 3) {
    // Source icon, then Connect MCP: labelled at stage 0 (8px padding
    // + 1px border each side, 16px icon, 6px gap, label), icon-only after.
    toolbar.push(ICON)
    if (model.connectMcp) toolbar.push(stage < 1 ? 40 + measureLabel(model.connectMcpLabel ?? 'MCP', 13) : ICON)
    toolbar.push(SEPARATOR)
  }
  if (!model.hasSource && model.comments && model.connectMcp && stage < 3) {
    // Without Source, Connect MCP stays an icon until stage 3 moves it into
    // More. Modelled only with comments, which is when that stage exists.
    toolbar.push(ICON)
  }
  toolbar.push(ICON) // More
  if (model.hasEdit) {
    // 8px padding + 1px border each side, 16px icon, 6px gap, label.
    toolbar.push(stage < 1 ? 40 + measureLabel('Edit', 13) : ICON)
  }
  // 10px padding each side, 16px icon, 6px gap, label.
  toolbar.push(stage < 2 ? 42 + measureLabel('Fullscreen', 13) : ICON)
  if (model.comments && stage < 4) {
    // Same geometry as Fullscreen: labelled below stage 2, icon-only after
    // (28: 16px icon, 5px padding and 1px border each side). The count is its own segment,
    // 8px padding each side, never narrower than an icon button.
    let entry = stage < 2 ? 42 + measureLabel('Comment', 13) : ICON
    if (model.comments.count > 0) entry += Math.max(ICON, 16 + measureLabel(String(model.comments.count), 12))
    toolbar.push(entry)
  }
  parts.push(sum(toolbar) + GAP * (toolbar.length - 1))
  // The page label sits in the page nav, which the DOM measures; it is
  // modelled here only so stage 3 can account for hiding it.
  if (model.comments?.pageLabel && stage < 3) return sum(parts) + GAP * (parts.length - 1) + model.comments.pageLabel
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
  /**
   * Stages used only while the controls still overflow (title space < 0),
   * tried in order after `maxStage`; never to win title characters.
   */
  overflowStages?: HeaderStage[]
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
  if (result.stage === maxStage) {
    for (const stage of options.overflowStages ?? []) {
      if (titleSpaceAt(result.stage) >= 0) break
      const titleSpace = Math.max(0, Math.round(titleSpaceAt(stage)))
      result = { stage, chars: visibleTitleChars(title, titleSpace, measureTitle), titleSpace }
    }
  }
  return result
}

export type MoreMenuItemId =
  | 'comment'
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
  /** Diagram comments are on: stage 4 lists "Comment (N)" first. */
  comments?: boolean
}): MoreMenuItemId[] {
  const versions = options.isCustomContent && !!options.developer
  if (options.fullscreen) return versions ? ['versions', 'separator', 'debug'] : ['debug']
  const items: MoreMenuItemId[] = []
  // Stage 3 exists without Source only when diagram comments are on; stage 4
  // adds the Comment entry ahead of the group.
  if (options.stage >= 4 && options.comments) items.push('comment')
  if (options.stage >= 3 && options.hasSource) items.push('source')
  if (options.stage >= 3 && options.connectMcp && (options.hasSource || options.comments)) items.push('connect-mcp')
  if (items.length) items.push('separator')
  if (options.isCustomContent && options.hasDeeplinkHost) items.push('copy-diagram-link')
  items.push('export-png')
  if (versions) items.push('versions')
  items.push('separator', 'debug')
  return items
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}
