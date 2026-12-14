import { diffLines } from 'diff'
import type { Diagram } from '@/model/Diagram/Diagram'
import { DiagramType } from '@/model/Diagram/Diagram'
import { alignChanges, type AlignedDiff } from '@/components/CodeDiff/diffRows'

export const sources = [
  { type: DiagramType.Sequence, field: 'code', label: 'Sequence' },
  { type: DiagramType.Mermaid, field: 'mermaidCode', label: 'Mermaid' },
  { type: DiagramType.PlantUml, field: 'plantUmlCode', label: 'PlantUML' },
  { type: DiagramType.Markdown, field: 'markdownCode', label: 'Markdown' },
] as const

// OpenAPI owns a separate editor. It shares the persisted 'code' field with
// Sequence, but never shares its tabs or their change counts.
const openApi = { type: DiagramType.OpenApi, field: 'code', label: 'OpenAPI' } as const
type Source = typeof sources[number] | typeof openApi
export type ReviewKey = Source['type'] | 'properties'
export type Snapshot = Pick<Diagram, Source['field'] | 'title' | 'diagramType'>

// Only user-editable fields. Never copy content ids, sync flags, chat bindings
// or editor state into a restore patch.
export function snapshot(d: Snapshot): Snapshot {
  return {
    title: d.title, diagramType: d.diagramType, code: d.code, mermaidCode: d.mermaidCode,
    plantUmlCode: d.plantUmlCode, markdownCode: d.markdownCode,
  }
}

export function sameSnapshot(a: Snapshot, b: Snapshot) {
  return a.title === b.title && a.diagramType === b.diagramType &&
    sources.every(({ field }) => a[field] === b[field])
}

export function restorePatch(saved: Snapshot, key: ReviewKey | 'all'): Partial<Snapshot> {
  if (saved.diagramType === DiagramType.OpenApi) return { code: saved.code, title: saved.title }
  if (key === 'all') return snapshot(saved)
  if (key === 'properties') return { title: saved.title, diagramType: saved.diagramType }
  const source = sources.find(s => s.type === key)!
  return { [source.field]: saved[source.field] }
}

export interface ReviewTab {
  key: ReviewKey
  label: string
  before: string
  after: string
  aligned: AlignedDiff | null
  count: number | null
}

export interface Comparison {
  tabs: ReviewTab[]
  changedSources: number
  changedProperties: string[]
  count: number | null
}

// Keep line terminators on the original strings. Comparison normalizes CRLF
// and the final newline, but a partial restore must not rewrite untouched lines.
function rawLines(text = '') {
  return text.match(/[^\r\n]*(?:\r\n|\r|\n)|[^\r\n]+$/g) ?? []
}

export function undoPatch(saved: Snapshot, current: Snapshot, tab: ReviewTab, index: number): Partial<Snapshot> | null {
  const block = tab.aligned?.blocks[index]
  if (!block || !tab.aligned) return null
  if (tab.key === 'properties') {
    const titleChanged = (saved.title ?? '') !== (current.title ?? '')
    return titleChanged && index === 0 ? { title: saved.title } : { diagramType: saved.diagramType }
  }
  const source = tab.key === openApi.type ? openApi : sources.find(s => s.type === tab.key)
  if (!source) return null
  const field = source.field
  // This also restores an uninitialized Markdown buffer to undefined.
  if (tab.count === 1) return { [field]: saved[field] }

  const before = rawLines(saved[field])
  const after = rawLines(current[field])
  const lines: string[] = []
  for (const row of tab.aligned.rows) {
    const original = row.blockIndex === index
    const line = original ? row.originalLineNumber : row.repairedLineNumber
    if (line !== null) lines.push((original ? before : after)[line - 1])
  }
  // A removed tail can be reattached to a previously unterminated last line.
  const eol = current[field]?.match(/\r\n|\r|\n/)?.[0] ?? saved[field]?.match(/\r\n|\r|\n/)?.[0] ?? '\n'
  const code = lines.map((line, i) => i < lines.length - 1 && !/[\r\n]$/.test(line) ? line + eol : line).join('')
  return { [field]: code }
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
  if (before === after) {
    // An explicitly initialized empty Markdown buffer is persisted; an absent
    // one can still be seeded from Mermaid on first open.
    if (field !== 'markdownCode' || saved[field] === current[field] ||
        (saved[field] !== undefined && current[field] !== undefined)) return
    return propertyTab(type, label, [[
      saved[field] === undefined ? 'Not initialized' : 'Empty document',
      current[field] === undefined ? 'Not initialized' : 'Empty document',
    ]])
  }
  // Bound both the edit search and the number of DOM rows. If alignment is
  // too expensive, still allow the two sources to be read and discarded.
  const large = before.length + after.length > 800_000 ||
    (before.match(/\n/g)?.length ?? 0) + (after.match(/\n/g)?.length ?? 0) > 8000
  const lines = (s: string) => s ? s + '\n' : ''
  const chunks = large ? undefined : diffLines(lines(before), lines(after), { timeout: 40, maxEditLength: 1500 })
  const aligned = chunks ? alignChanges(chunks) : null
  return { key: type, label, before, after, aligned, count: aligned?.blocks.length ?? null }
}

// Adjacent property edits remain individually navigable, unlike adjacent DSL lines.
function propertyTab(key: ReviewKey, label: string, changes: string[][]): ReviewTab {
  const rows = changes.map(([original, repaired], index) => ({
    original, repaired, index, originalPresent: true, repairedPresent: true,
    originalLineNumber: null, repairedLineNumber: null, hasChange: true, blockIndex: index,
  }))
  const blocks = rows.map(({ index }) => ({ index, startRow: index, endRow: index, hasAddition: true, hasRemoval: true }))
  return { key, label, before: rows.map(r => r.original).join('\n'), after: rows.map(r => r.repaired).join('\n'),
    count: rows.length, aligned: { rows, blocks } }
}

export function compare(saved: Snapshot, current: Snapshot): Comparison {
  const tabs: ReviewTab[] = []
  const isOpenApi = saved.diagramType === DiagramType.OpenApi
  for (const source of isOpenApi ? [openApi] : sources) {
    if (saved[source.field] === current[source.field]) continue
    const tab = sourceTab(source, saved, current)
    if (tab) tabs.push(tab)
  }
  const changedSources = tabs.length
  const changedProperties: string[] = []
  const properties: string[][] = []
  // Swagger mirrors info.title into the header. Count the source edit once.
  // Invalid specs can still have an independently edited document title.
  if ((!isOpenApi || !changedSources) && (saved.title ?? '') !== (current.title ?? '')) {
    changedProperties.push('title')
    properties.push([saved, current].map(d => 'Title: ' + (d.title || '(untitled)')))
  }
  if (saved.diagramType !== current.diagramType) {
    changedProperties.push('displayed type')
    properties.push([saved, current].map(d => 'Displayed type: ' + (sources.find(s => s.type === d.diagramType)?.label ?? d.diagramType)))
  }
  if (properties.length) tabs.push(propertyTab('properties', 'Document', properties))
  const count = tabs.some(t => t.count === null) ? null : tabs.reduce((sum, t) => sum + (t.count ?? 0), 0)
  return { tabs, changedSources, changedProperties, count }
}

export function changeLabel(count: number | null) {
  if (count === null) return 'Changes detected'
  return count === 1 ? '1 change' : count + ' changes'
}

export function summary(result: Comparison) {
  const label = changeLabel(result.count)
  return result.changedSources > 1 && result.changedSources === result.tabs.length
    ? label + ' in ' + result.changedSources + ' tabs' : label
}
