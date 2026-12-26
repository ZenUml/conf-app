import { describe, it, expect } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import { undoPatch, discardPatch, changeLabel, compare, sameSnapshot, snapshot, summary, type Snapshot } from './document'

const saved: Snapshot = {
  diagramType: DiagramType.Mermaid, title: 'Orders', code: 'A', mermaidCode: 'a\nb\nc\nd\ne',
  plantUmlCode: 'test', markdownCode: '# Hello',
}
const edits = { ...saved, code: 'B', mermaidCode: 'x\nb\ny\nc\nd', plantUmlCode: '', markdownCode: '## Hi' }

describe('document changes since the last save', () => {
  it('ignores the displayed type with and without simultaneous edits', () => {
    const switched = { ...saved, diagramType: DiagramType.Sequence }
    expect(compare(saved, switched)).toEqual({ count: 0, tabs: [] })
    expect(sameSnapshot(saved, switched)).toBe(true)
    expect(compare(saved, { ...edits, diagramType: DiagramType.PlantUml })).toEqual(compare(saved, edits))
  })

  it.each([
    ['openapi: 3.0.3\ninfo:\n  title: Orders\n  version: 1\npaths: {}', 'Orders'],
    ['{"openapi":"3.0.3","info":{"title":"Orders"}}', 'Orders'],
    ['info: [Orders', 'Orders'],
  ])('reviews a standalone OpenAPI source once, even when info.title is mirrored', (code, title) => {
    const api = { ...saved, diagramType: DiagramType.OpenApi, code, title }
    const current = { ...api, code: code.replace('Orders', 'Products'), title: 'Products', mermaidCode: 'unrelated' }
    expect(compare(api, current)).toMatchObject({
      count: 1, title: undefined,
      tabs: [{ key: DiagramType.OpenApi, label: 'OpenAPI', before: code, after: current.code }],
    })
  })

  it('can review a standalone title change on a spec without info.title', () => {
    const api = { ...saved, diagramType: DiagramType.OpenApi, code: 'paths: {}' }
    expect(compare(api, { ...api, title: 'Changed' })).toMatchObject({ count: 1, tabs: [], title: { before: saved.title, after: 'Changed' } })
  })

  it('counts continuous edits once per buffer, including removed and inserted sections', () => {
    const result = compare(saved, edits)
    expect(result.tabs.map(t => [t.key, t.count])).toEqual([
      ['sequence', 1], ['mermaid', 3], ['plantuml', 1], ['markdown', 1],
    ])
    expect(summary(result)).toBe('6 changes in 4 tabs')
    expect(compare(saved, { ...saved, mermaidCode: 'a\ny\nz\nd\ne' }).count).toBe(1)
    expect(summary(compare(saved, { ...saved, code: 'B' }))).toBe('1 change')
  })

  it('counts the title once across all four sources without adding a type tab', () => {
    const current = { ...edits, title: 'New', diagramType: DiagramType.Sequence, id: 'cc', metadata: 'preserved' }
    const result = compare(saved, current)
    expect(result.count).toBe(7)
    expect(result.title).toEqual({ before: saved.title, after: 'New' })
    expect(result.tabs).toHaveLength(4)
    expect(snapshot(current)).not.toHaveProperty('metadata')
    expect(snapshot(current)).not.toHaveProperty('id')
  })

  it('normalizes CRLF and one terminal newline, keeping whitespace and intentional blanks', () => {
    expect(compare(saved, { ...saved, mermaidCode: 'a\rb\r\nc\nd\ne\n' }).count).toBe(0)
    for (const code of ['  A', 'A ', 'A\n\n', '']) {
      expect(compare(saved, { ...saved, code }).count).toBe(1)
    }
  })

  it('does not report a new empty Markdown buffer as a content edit', () => {
    const original = { ...saved, markdownCode: undefined }
    expect(compare(original, { ...saved, markdownCode: '' }).count).toBe(0)
    expect(compare(saved, { ...saved, markdownCode: '' }).count).toBe(1)
  })

  it('keeps sources available without a misleading total for large comparisons', () => {
    const code = 'a\n'.repeat(8100)
    const result = compare(saved, { ...edits, code })
    expect(result.tabs[0]).toMatchObject({ aligned: null, count: null, before: 'A', after: code.slice(0, -1) })
    expect(result.count).toBeNull()
    expect(changeLabel(result.count)).toBe('Changes detected')
  })
})

describe('applying a reviewed selection', () => {
  it('batches independently selected replacements, additions and deletions without touching the other buffers', () => {
    const selection = new Map([
      [DiagramType.Sequence, new Set([0])],
      [DiagramType.Mermaid, new Set([0, 5])],
    ] as const)
    const patch = undoPatch(saved, edits, compare(saved, edits), selection)
    expect(patch).toEqual({ code: 'A', mermaidCode: 'a\nb\ny\nc\nd\ne' })
    selection.set(DiagramType.Mermaid, new Set([2]))
    expect(undoPatch(saved, edits, compare(saved, edits), selection).mermaidCode).toBe('x\nb\nc\nd')
  })

  it('preserves indentation, trailing spaces, mixed separators and an intentional final blank line', () => {
    const current = { ...saved, mermaidCode: 'X\r\nb\n  C  \r\nd\r\ne\r\n\r\n' }
    const patch = undoPatch(saved, current, compare(saved, current), new Map([[DiagramType.Mermaid, new Set([0])]]))
    expect(patch.mermaidCode).toBe('a\r\nb\n  C  \r\nd\r\ne\r\n\r\n')
  })

  it('restores an absent Markdown buffer exactly and never resets the editor type', () => {
    const baseline = { ...saved, markdownCode: undefined }
    const current = { ...edits, diagramType: DiagramType.Markdown, title: 'New' }
    const result = compare(baseline, current)
    expect(undoPatch(baseline, current, result, new Map([[DiagramType.Markdown, new Set([0])]])))
      .toStrictEqual({ markdownCode: undefined })
    expect(discardPatch(baseline, result, DiagramType.Sequence)).toStrictEqual({ code: 'A' })
    expect(discardPatch(baseline, result, 'all')).not.toHaveProperty('diagramType')
    expect(compare(baseline, { ...current, ...discardPatch(baseline, result, 'all') }).count).toBe(0)
  })

  it('mirrors info.title without serializing a partially restored JSON spec', () => {
    const code = '{\n  "info": {"title":"Orders"},\n  "paths": {},\n  "tags": []\n}'
    const api = { ...saved, diagramType: DiagramType.OpenApi, code }
    const current = { ...api, code: code.replace('Orders', 'Sales').replace('[]', '[ ]'), title: 'Sales' }
    const patch = undoPatch(api, current, compare(api, current), new Map([[DiagramType.OpenApi, new Set([1])]]))
    expect(patch).toEqual({ code: code.replace('[]', '[ ]'), title: 'Orders' })
  })
})
