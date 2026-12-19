import type { MacroTypeValue } from '@/utils/analytics/catalog'

export type CreateExampleKey = 'sequence' | 'mermaid' | 'graph' | 'openapi' | 'embed'

export interface CreateExample {
  key: CreateExampleKey
  label: string
  macroType: MacroTypeValue
  title: string
  /** Text to paste into the editor; null for types with no text form. */
  source: string | null
  /** Relative on purpose: Vite builds with base './' for the Forge CDN. */
  image: string | null
  note?: string
}

// The images are the ones the Home card and the byline type picker show.
export const CREATE_EXAMPLES: CreateExample[] = [
  {
    key: 'sequence',
    label: 'Sequence',
    macroType: 'sequence',
    title: 'Checkout flow',
    source: [
      'Client->OrderService.place(order) {',
      '  PaymentService.charge(card)',
      '  return receipt',
      '}',
    ].join('\n'),
    image: './image/byline-example-sequence.png',
  },
  {
    key: 'mermaid',
    label: 'Mermaid',
    macroType: 'mermaid',
    title: 'Release flowchart',
    source: [
      'flowchart LR',
      '  A[Merge] --> B{Tests pass?}',
      '  B -- yes --> C[Deploy]',
      '  B -- no --> D[Fix]',
      '  D --> A',
    ].join('\n'),
    image: './image/byline-example-flowchart.png',
  },
  {
    key: 'graph',
    label: 'Graph',
    macroType: 'graph',
    title: 'Deployment pipeline',
    source: null,
    image: './image/byline-example-graph.png',
    note: 'Graph diagrams are drawn in the DrawIO editor, so there is no text to copy.',
  },
  {
    key: 'openapi',
    label: 'OpenAPI',
    macroType: 'openapi',
    title: 'Pet store API',
    source: [
      'openapi: 3.0.0',
      'info:',
      '  title: Pet store',
      '  version: 1.0.0',
      'paths:',
      '  /pets:',
      '    get:',
      '      summary: List pets',
      '      responses:',
      "        '200':",
      '          description: OK',
    ].join('\n'),
    image: './image/byline-example-openapi.png',
  },
  {
    key: 'embed',
    label: 'Embed',
    macroType: 'embed',
    title: 'Show a diagram from another page',
    source: null,
    image: null,
    note: 'Embed shows a diagram that lives on another page. Choose Embed in the + menu, then pick the diagram. Edits to it show everywhere it is embedded.',
  },
]

export const QUICK_START_VIDEO_URL = 'https://www.youtube.com/watch?v=cqQLyOwAZ0A'
export const DOCS_URL = 'https://zenuml.atlassian.net/wiki/spaces/Doc/overview'
export const COMMUNITY_URL = 'https://community.atlassian.com'
export const REPORT_ISSUE_URL = 'https://zenuml.atlassian.net/servicedesk'
