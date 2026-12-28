import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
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

// The preview is a drawn picture, so no test can read it. What it states is
// copied here, and the picture is pinned: a new picture fails until these
// figures are checked against it.
describe('the AsyncAPI preview picture and the source it opens', () => {
  const spec = yaml.load(BYLINE_EXAMPLE_SOURCES[DiagramType.AsyncApi]) as any

  it('is the picture these figures were read from', () => {
    const png = readFileSync('public/image/byline-example-asyncapi.png')
    expect(createHash('sha256').update(png).digest('hex')).toBe('130084ff12231beb14583f452c472feb05b95c70caf885d100deec26dcc0d8e8')
  })

  it('has the server, channel and message counts on the picture', () => {
    expect(Object.values(spec.servers ?? {}).map((server: any) => server.protocol)).toEqual(['kafka'])
    expect(Object.keys(spec.channels)).toHaveLength(4)
    expect(Object.values(spec.channels).flatMap((channel: any) => Object.keys(channel.messages))).toHaveLength(5)
  })

  it('shows the four operations on the picture, each with its one message', () => {
    const rows = Object.values(spec.operations).map((operation: any) => {
      const channel = spec.channels[operation.channel.$ref.split('/').pop()]
      const messages = operation.messages?.map((m: any) => m.$ref.split('/').pop()) ?? Object.keys(channel.messages)
      return [operation.action, channel.address, ...messages]
    })
    expect(rows).toEqual([
      ['receive', 'orders/{orderId}', 'orderPlaced'],
      ['send', 'orders/{orderId}/status', 'orderShipped'],
      ['receive', 'payments/settled', 'paymentSettled'],
      ['send', 'inventory/reserved', 'stockReserved'],
    ])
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
