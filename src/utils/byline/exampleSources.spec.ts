import { describe, expect, it } from 'vitest'
import yaml from 'js-yaml'
import { DiagramType } from '@/model/Diagram/Diagram'
import { classifyContentState } from '@/utils/analytics/contentState'
import { applyBylineStart, BYLINE_EXAMPLE_SOURCES } from './exampleSources'

const asked = { extension: { modal: { origin: 'byline', useExample: true } } }
const blank = { extension: { modal: { origin: 'byline', startBlank: true } } }

describe('applyBylineStart', () => {
  it.each([
    [DiagramType.Mermaid, 'mermaidCode'],
    [DiagramType.Sequence, 'code'],
    [DiagramType.Graph, 'graphXml'],
    [DiagramType.OpenApi, 'code'],
    [DiagramType.AsyncApi, 'code'],
  ] as const)('fills a new %s diagram', (type, field) => {
    const doc = applyBylineStart({ diagramType: type } as any, type, asked, false)
    expect(doc[field]).toBe(BYLINE_EXAMPLE_SOURCES[type])
  })

  it.each([
    ['a start without the example', { extension: { modal: { origin: 'byline' } } }, false, {}],
    ['stored content', asked, true, {}],
    ['a diagram that did not load', asked, false, { loadError: { kind: 'x' } }],
    ['a surface other than the byline', { extension: { modal: { useExample: true } } }, false, {}],
  ])('leaves %s alone', (_name, context, stored, extra) => {
    const doc = { code: 'mine', ...extra }
    expect(applyBylineStart(doc as any, DiagramType.Sequence, context, stored as boolean)).toBe(doc)
  })

  it('parses the two API examples', () => {
    expect((yaml.load(BYLINE_EXAMPLE_SOURCES[DiagramType.OpenApi]) as any).info.title).toBe('Orders API')
    expect(Object.keys((yaml.load(BYLINE_EXAMPLE_SOURCES[DiagramType.AsyncApi]) as any).channels)).toHaveLength(4)
  })

  it.each([
    [DiagramType.Mermaid, 'mermaidCode'],
    [DiagramType.Sequence, 'code'],
    [DiagramType.Graph, 'graphXml'],
    [DiagramType.OpenApi, 'code'],
    [DiagramType.AsyncApi, 'code'],
  ] as const)('counts a saved, unchanged %s example as starter content, not as authored', (type, field) => {
    expect(classifyContentState({ [field]: BYLINE_EXAMPLE_SOURCES[type] }, type)).toBe('default')
  })
})

describe('a start from scratch', () => {
  // A newline, not '': the editors and AsyncAPI Studio read '' as "no document"
  // and put their own sample back.
  it.each([DiagramType.Mermaid, DiagramType.Sequence])('empties every text tab of a new %s diagram', (type) => {
    const doc = applyBylineStart(
      { diagramType: type, code: 'seed', mermaidCode: 'seed', plantUmlCode: 'seed' } as any, type, blank, false)
    expect([doc.code, doc.mermaidCode, doc.plantUmlCode]).toEqual(['\n', '\n', '\n'])
    expect(classifyContentState(doc, type)).toBe('empty')
  })

  it.each([DiagramType.OpenApi, DiagramType.AsyncApi])('empties a new %s spec', (type) => {
    expect(applyBylineStart({ diagramType: type } as any, type, blank, false).code).toBe('\n')
  })

  it('leaves the empty graph canvas and stored content alone', () => {
    const doc = { graphXml: '<mxfile/>', code: 'mine' }
    expect(applyBylineStart(doc as any, DiagramType.Graph, blank, false)).toBe(doc)
    expect(applyBylineStart(doc as any, DiagramType.Sequence, blank, true)).toBe(doc)
  })
})
