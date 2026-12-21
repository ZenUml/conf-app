import { describe, it, expect } from 'vitest'
import { DiagramType } from '@/model/Diagram/Diagram'
import { changeLabel, compare, restorePatch, snapshot, summary, undoPatch, type Snapshot } from './document'

const saved: Snapshot = {
  diagramType: DiagramType.Mermaid, title: 'Orders', code: 'A', mermaidCode: 'a\nb\nc\nd\ne',
  plantUmlCode: 'test', markdownCode: '# Hello',
}
const edits = { ...saved, code: 'B', mermaidCode: 'x\nb\ny\nc\nd', plantUmlCode: '', markdownCode: '## Hi' }

describe('document changes since the last save', () => {
  it.each([
    ['a\nb\nc\nd\ne', 'A\nb\nx\ny\nz\nw\nd\nE', 1, 'A\nb\nc\nd\nE'],
    ['a\nb\nc', 'A\nb\nnew\nmore\nc', 1, 'A\nb\nc'],
    ['a\nb\nc\nd\ne', 'A\nb\ne', 1, 'A\nb\nc\nd\ne'],
    ['a\nb\nc', 'A\nb', 1, 'A\nb\nc'],
    ['a\nb\nc', 'x\na\nb\nC', 0, 'a\nb\nC'],
    ['a\r\nb\r\nc\r\nd\r\ne', 'a  \r\nb\r\nX\r\nd\nE\n', 1, 'a  \r\nb\r\nc\r\nd\nE\n'],
    ['a\nb\nc\nd', 'A\nb\n\nc\nd', 1, 'A\nb\nc\nd'],
  ] as const)('restores only the chosen source block in %j → %j', (before, after, index, expected) => {
    const baseline = { ...saved, markdownCode: before }
    const current = { ...saved, markdownCode: after }
    const tab = compare(baseline, current).tabs[0]
    expect(undoPatch(baseline, current, tab, index)).toEqual({ markdownCode: expected })
    expect(undoPatch(baseline, current, tab, 99)).toBeNull()
  })

  it('keeps title and displayed type independent even when their rows are adjacent', () => {
    const current = { ...saved, title: 'Changed', diagramType: DiagramType.Sequence }
    const tab = compare(saved, current).tabs[0]
    expect(undoPatch(saved, current, tab, 0)).toEqual({ title: saved.title })
    expect(undoPatch(saved, current, tab, 1)).toEqual({ diagramType: saved.diagramType })
  })
  it.each([
    ['openapi: 3.0.3\ninfo:\n  title: Orders\n  version: 1\npaths: {}', 'Orders'],
    ['{"openapi":"3.0.3","info":{"title":"Orders"}}', 'Orders'],
    ['info: [Orders', 'Orders'],
  ])('reviews a standalone OpenAPI source once, even when info.title is mirrored', (code, title) => {
    const api = { ...saved, diagramType: DiagramType.OpenApi, code, title }
    const current = { ...api, code: code.replace('Orders', 'Products'), title: 'Products', mermaidCode: 'unrelated' }
    expect(compare(api, current)).toMatchObject({
      count: 1, changedSources: 1, changedProperties: [],
      tabs: [{ key: DiagramType.OpenApi, label: 'OpenAPI', before: code, after: current.code }],
    })
    expect(restorePatch(api, 'all')).toEqual({ code, title })
    expect(compare(api, { ...current, ...restorePatch(api, 'all') }).count).toBe(0)
  })

  it('can review a standalone title change on a spec without info.title', () => {
    const api = { ...saved, diagramType: DiagramType.OpenApi, code: 'paths: {}' }
    expect(compare(api, { ...api, title: 'Changed' })).toMatchObject({ count: 1, changedProperties: ['title'] })
  })

  it('counts continuous edits once per buffer, including removed and inserted sections', () => {
    const result = compare(saved, edits)
    expect(result.tabs.map(t => [t.key, t.count])).toEqual([
      ['sequence', 1], ['mermaid', 3], ['plantuml', 1], ['markdown', 1],
    ])
    expect(summary(result)).toBe('6 changes in 4 tabs')
    expect(compare(saved, { ...saved, mermaidCode: 'a\ny\nz\nd\ne' }).count).toBe(1)
    expect(summary(compare(saved, { ...saved, code: 'B' }))).toBe('1 change')
    expect(compare(saved, { ...edits, ...restorePatch(saved, 'all') }).count).toBe(0)
  })

  it('compares shared fields only once and restores only the selected scope', () => {
    const current = { ...edits, title: 'New', diagramType: DiagramType.Sequence, id: 'cc', metadata: 'preserved' }
    const result = compare(saved, current)
    expect(result.count).toBe(8)
    expect(result.tabs.at(-1)).toMatchObject({ key: 'properties', count: 2 })
    const partial = { ...current, ...restorePatch(saved, DiagramType.Mermaid) }
    expect(partial).toEqual({ ...current, mermaidCode: saved.mermaidCode })
    expect(compare(saved, partial).count).toBe(5)
    expect({ ...current, ...restorePatch(saved, 'properties') }).toEqual({ ...edits, id: 'cc', metadata: 'preserved' })
    expect(snapshot(current)).not.toHaveProperty('metadata')
    expect(snapshot(current)).not.toHaveProperty('id')
  })

  it('normalizes CRLF and one terminal newline, keeping whitespace and intentional blanks', () => {
    expect(compare(saved, { ...saved, mermaidCode: 'a\rb\r\nc\nd\ne\n' }).count).toBe(0)
    for (const code of ['  A', 'A ', 'A\n\n', '']) {
      expect(compare(saved, { ...saved, code }).count).toBe(1)
    }
  })

  it('keeps an explicit empty Markdown draft distinct from a never opened tab', () => {
    const original = { ...saved, markdownCode: undefined }
    const tab = compare(original, { ...saved, markdownCode: '' }).tabs[0]
    expect(tab).toMatchObject({ count: 1, before: 'Not initialized', after: 'Empty document' })
    expect(restorePatch(original, DiagramType.Markdown)).toHaveProperty('markdownCode', undefined)
    expect(undoPatch(original, { ...saved, markdownCode: '' }, tab, 0)).toHaveProperty('markdownCode', undefined)
  })

  it('keeps sources available without a misleading total for large comparisons', () => {
    const code = 'a\n'.repeat(8100)
    const result = compare(saved, { ...edits, code })
    expect(result.tabs[0]).toMatchObject({ aligned: null, count: null, before: 'A', after: code.slice(0, -1) })
    expect(undoPatch(saved, { ...edits, code }, result.tabs[0], 0)).toBeNull()
    expect(result.count).toBeNull()
    expect(changeLabel(result.count)).toBe('Changes detected')
  })
})
