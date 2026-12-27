import { describe, expect, it } from 'vitest'
import yaml from 'js-yaml'
import { DiagramType } from '@/model/Diagram/Diagram'
import { classifyContentState } from '@/utils/analytics/contentState'
import { applyBylineExample, BYLINE_EXAMPLE_SOURCES } from './exampleSources'

const asked = { extension: { modal: { origin: 'byline', useExample: true } } }

describe('applyBylineExample', () => {
  it.each([
    [DiagramType.Mermaid, 'mermaidCode'],
    [DiagramType.Sequence, 'code'],
    [DiagramType.Graph, 'graphXml'],
    [DiagramType.OpenApi, 'code'],
    [DiagramType.AsyncApi, 'code'],
  ] as const)('fills a new %s diagram', (type, field) => {
    const doc = applyBylineExample({ diagramType: type } as any, type, asked, false)
    expect(doc[field]).toBe(BYLINE_EXAMPLE_SOURCES[type])
  })

  it.each([
    ['a start without the example', { extension: { modal: { origin: 'byline' } } }, false, {}],
    ['stored content', asked, true, {}],
    ['a diagram that did not load', asked, false, { loadError: { kind: 'x' } }],
    ['a surface other than the byline', { extension: { modal: { useExample: true } } }, false, {}],
  ])('leaves %s alone', (_name, context, stored, extra) => {
    const doc = { code: 'mine', ...extra }
    expect(applyBylineExample(doc as any, DiagramType.Sequence, context, stored as boolean)).toBe(doc)
  })

  it('parses the two API examples', () => {
    expect((yaml.load(BYLINE_EXAMPLE_SOURCES[DiagramType.OpenApi]) as any).info.title).toBe('Orders API')
    expect(Object.keys((yaml.load(BYLINE_EXAMPLE_SOURCES[DiagramType.AsyncApi]) as any).channels)).toHaveLength(4)
  })

  it('counts a saved, unchanged example as starter content, not as authored', () => {
    expect(classifyContentState({ mermaidCode: BYLINE_EXAMPLE_SOURCES[DiagramType.Mermaid] }, DiagramType.Mermaid)).toBe('default')
    expect(classifyContentState({ code: BYLINE_EXAMPLE_SOURCES[DiagramType.Sequence] }, DiagramType.Sequence)).toBe('default')
  })
})
