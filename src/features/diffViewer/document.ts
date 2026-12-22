import { captureOpenApiEditorBaseline } from '@/model/OpenApi/OpenApiEditorState'
import { diffLines } from 'diff'
import type { Diagram } from '@/model/Diagram/Diagram'
import { DiagramType } from '@/model/Diagram/Diagram'
import { alignChanges, buildDiffRows, type AlignedDiff } from '@/components/CodeDiff/diffRows'

export const sources = [
  { type: DiagramType.Sequence, field: 'code', label: 'Sequence' },
  { type: DiagramType.Mermaid, field: 'mermaidCode', label: 'Mermaid' },
  { type: DiagramType.PlantUml, field: 'plantUmlCode', label: 'PlantUML' },
  { type: DiagramType.Markdown, field: 'markdownCode', label: 'Markdown' },
] as const

// OpenAPI owns a separate document. It shares the persisted 'code' field with
// Sequence, but never shares its tabs or their change counts.
const openApi = { type: DiagramType.OpenApi, field: 'code', label: 'OpenAPI' } as const
type Source = typeof sources[number] | typeof openApi
export type ReviewKey = Source['type']
export type Snapshot = Pick<Diagram, Source['field'] | 'title' | 'diagramType'>

// Capture the editor buffers without retaining the reactive diagram or its metadata.
export function snapshot(d: Snapshot): Snapshot {
  return {
    title: d.title, diagramType: d.diagramType, code: d.code, mermaidCode: d.mermaidCode,
    plantUmlCode: d.plantUmlCode, markdownCode: d.markdownCode,
  }
}

export function sameSnapshot(a: Snapshot, b: Snapshot) {
  return a.title === b.title &&
    sources.every(({ field }) => a[field] === b[field])
}

export interface ReviewTab {
  field: Source['field']
  key: ReviewKey
  label: string
  before: string
  after: string
  aligned: AlignedDiff | null
  count: number | null
}

export interface Comparison {
  tabs: ReviewTab[]
  title?: { before: string; after: string }
  count: number | null
}

function normalized(text = '') {
  // Equalize platform line endings and a single editor-inserted final newline.
  // Never trim indentation, intentional blank lines or Markdown hard breaks.
  return text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
}

function sourceTab(source: Source, saved: Snapshot, current: Snapshot): ReviewTab | undefined {
  const { field, type, label } = source
  const before = normalized(saved[field])
  const after = normalized(current[field])
  if (before === after) return
  // Bound both the edit search and the number of DOM rows. If alignment is
  // too expensive, keep both sources readable without claiming an exact count.
  const large = before.length + after.length > 800_000 ||
    (before.match(/\n/g)?.length ?? 0) + (after.match(/\n/g)?.length ?? 0) > 8000
  const lines = (s: string) => s ? s + '\n' : ''
  const chunks = large ? undefined : diffLines(lines(before), lines(after), { timeout: 40, maxEditLength: 1500 })
  const aligned = chunks ? alignChanges(chunks) : null
  return { field, key: type, label, before, after, aligned, count: aligned?.blocks.length ?? null }
}

export function compare(saved: Snapshot, current: Snapshot): Comparison {
  const tabs: ReviewTab[] = []
  const isOpenApi = saved.diagramType === DiagramType.OpenApi
  for (const source of isOpenApi ? [openApi] : sources) {
    if (saved[source.field] === current[source.field]) continue
    const tab = sourceTab(source, saved, current)
    if (tab) tabs.push(tab)
  }
  // Swagger mirrors info.title into the header. Count the source edit once.
  // A separately edited title belongs to the document, never to a fifth tab.
  const title = (!isOpenApi || !tabs.length) && (saved.title ?? '') !== (current.title ?? '')
    ? { before: saved.title || '(untitled)', after: current.title || '(untitled)' }
    : undefined
  const count = tabs.some(t => t.count === null) ? null
    : tabs.reduce((sum, t) => sum + (t.count ?? 0), title ? 1 : 0)
  return { tabs, title, count }
}

// A fully reverted tab stays readable until the user confirms the batch.
export function restoredTab(tab: ReviewTab): ReviewTab {
  const source = tab.before ? tab.before + '\n' : ''
  return { ...tab, after: tab.before, count: 0, aligned: buildDiffRows(source, source) }
}

export function changeLabel(count: number | null) {
  if (count === null) return 'Changes detected'
  return count === 1 ? '1 change' : count + ' changes'
}

export function summary(result: Comparison) {
  const label = changeLabel(result.count)
  return result.tabs.length > 1 && !result.title
    ? label + ' in ' + result.tabs.length + ' tabs' : label
}

export type DiscardScope = 'current_type' | 'all'
export type UndoSelection = Map<ReviewKey, Set<number>>

// Alignment uses synthetic newlines. Reuse the actual current separators on
// untouched lines, including mixed endings, and preserve the file's EOF style.
function undoSource(tab: ReviewTab, saved: string | undefined, current = '', selected: Set<number>) {
  const rows = tab.aligned!.rows
  if (rows.every(row => !row.hasChange || selected.has(row.index))) return saved
  const endings = current.match(/\r\n?|\n/g) ?? []
  const separator = endings[0] ?? saved?.match(/\r\n?|\n/)?.[0] ?? '\n'
  const lines: string[] = []
  let previousEnd = ''
  for (const row of rows) {
    const undo = selected.has(row.index)
    if (!(undo ? row.originalPresent : row.repairedPresent)) continue
    if (lines.length) lines.push(previousEnd || separator)
    lines.push((undo ? row.original : row.repaired).replace(/\n$/, ''))
    previousEnd = row.repairedLineNumber ? endings[row.repairedLineNumber - 1] : ''
  }
  if (lines.length && (lines.at(-1) === '' || /[\r\n]$/.test(current))) {
    lines.push(previousEnd || separator)
  }
  return lines.join('')
}

export function undoPatch(saved: Snapshot, current: Snapshot, result: Comparison, selection: UndoSelection) {
  const patch: Partial<Snapshot> = {}
  for (const tab of result.tabs) {
    const selected = selection.get(tab.key)
    if (!tab.aligned || !selected?.size) continue
    const code = undoSource(tab, saved[tab.field], current[tab.field], selected)
    patch[tab.field] = code
    if (tab.key === DiagramType.OpenApi) {
      patch.title = code === saved.code ? saved.title : captureOpenApiEditorBaseline({ code, title: current.title }).title
    }
  }
  return patch
}

export function discardPatch(saved: Snapshot, result: Comparison, key: ReviewKey | 'all') {
  const patch: Partial<Snapshot> = {}
  for (const tab of result.tabs) {
    if (key === 'all' || key === tab.key) patch[tab.field] = saved[tab.field]
  }
  if ((key === 'all' && result.title) || saved.diagramType === DiagramType.OpenApi) patch.title = saved.title
  return patch
}
