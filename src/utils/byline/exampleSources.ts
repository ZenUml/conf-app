// The diagrams shown large in the byline panel's empty state, as editor source.
// "Draw one like this" opens the editor with the matching body, so each one must
// draw what its preview image (public/image/byline-example-*.png) shows.
import { DiagramType } from '@/model/Diagram/Diagram'

export const BYLINE_EXAMPLE_SOURCES = {
  [DiagramType.Mermaid]: `flowchart LR
    Request[Request received] --> Limited{Rate limited?}
    Limited -->|Yes| Backoff[Backoff 2^n]
    Limited -->|No| Call[Call service]
    Call --> Ok{2xx?}
    Ok -->|No| Backoff
    Ok -->|Yes| Return[Return payload]
    Backoff --> Retry[Retry]
`,
  [DiagramType.Sequence]: `@Lambda <<Service>> BookService
Library1 Library2 Library3
BookService.GetBook() {
  par {
    Library1.search()
    Library2.search()
    opt {
      Library3.search()
    }
  }
}
`,
  [DiagramType.Graph]: `<mxfile>
  <diagram name="Page-1">
    <mxGraphModel grid="1" gridSize="10" page="1" pageScale="1" pageWidth="827" pageHeight="1169">
      <root>
        <mxCell id="0"/>
        <mxCell id="1" parent="0"/>
        <mxCell id="web" value="Web app" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;fontSize=14;" vertex="1" parent="1"><mxGeometry x="230" y="40" width="140" height="56" as="geometry"/></mxCell>
        <mxCell id="gw" value="API gateway" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#ffe6cc;strokeColor=#d79b00;fontSize=14;" vertex="1" parent="1"><mxGeometry x="230" y="140" width="140" height="56" as="geometry"/></mxCell>
        <mxCell id="auth" value="Auth service" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;fontSize=14;" vertex="1" parent="1"><mxGeometry x="60" y="270" width="140" height="56" as="geometry"/></mxCell>
        <mxCell id="order" value="Order service" style="rounded=1;whiteSpace=wrap;html=1;fillColor=#d5e8d4;strokeColor=#82b366;fontSize=14;" vertex="1" parent="1"><mxGeometry x="400" y="270" width="140" height="56" as="geometry"/></mxCell>
        <mxCell id="e1" value="" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;" edge="1" parent="1" source="web" target="gw"><mxGeometry relative="1" as="geometry"/></mxCell>
        <mxCell id="e2" value="" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;exitX=0;exitY=0.9;entryX=0.5;entryY=0;" edge="1" parent="1" source="gw" target="auth"><mxGeometry relative="1" as="geometry"/></mxCell>
        <mxCell id="e3" value="" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;exitX=1;exitY=0.9;entryX=0.5;entryY=0;" edge="1" parent="1" source="gw" target="order"><mxGeometry relative="1" as="geometry"/></mxCell>
        <mxCell id="e4" value="verify token" style="edgeStyle=orthogonalEdgeStyle;rounded=0;html=1;endArrow=block;endFill=1;dashed=1;exitX=0.5;exitY=1;entryX=0.5;entryY=1;" edge="1" parent="1" source="order" target="auth"><mxGeometry relative="1" as="geometry"/></mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`,
  [DiagramType.OpenApi]: `openapi: 3.0.3
info:
  title: Orders API
  version: 1.2.0
  description: Create, inspect and cancel customer orders.
paths:
  /orders:
    get:
      summary: List orders
      responses:
        "200":
          description: The orders
    post:
      summary: Place an order
      responses:
        "201":
          description: Order placed
  /orders/{id}:
    parameters:
      - name: id
        in: path
        required: true
        schema:
          type: string
    get:
      summary: Fetch one order
      responses:
        "200":
          description: The order
    delete:
      summary: Cancel an order
      responses:
        "204":
          description: Order cancelled
`,
  [DiagramType.AsyncApi]: `asyncapi: 3.0.0
info:
  title: Orders API
  version: 1.4.0
servers:
  production:
    host: kafka.example.com:9092
    protocol: kafka
channels:
  orderEvents:
    address: 'orders/{orderId}'
    parameters:
      orderId: {}
    messages:
      orderPlaced:
        payload:
          type: object
  orderStatus:
    address: 'orders/{orderId}/status'
    parameters:
      orderId: {}
    messages:
      orderShipped:
        payload:
          type: object
  paymentEvents:
    address: payments/settled
    messages:
      paymentSettled:
        payload:
          type: object
      paymentFailed:
        payload:
          type: object
  inventoryEvents:
    address: inventory/reserved
    messages:
      stockReserved:
        payload:
          type: object
operations:
  receiveOrder:
    action: receive
    channel:
      $ref: '#/channels/orderEvents'
  sendStatus:
    action: send
    channel:
      $ref: '#/channels/orderStatus'
  receivePayment:
    action: receive
    channel:
      $ref: '#/channels/paymentEvents'
    messages:
      - $ref: '#/channels/paymentEvents/messages/paymentSettled'
  reserveStock:
    action: send
    channel:
      $ref: '#/channels/inventoryEvents'
`,
} as const

/** A blank body is one newline: the editors and AsyncAPI Studio read '' as "no
 *  document" and put their own sample back. */
export const BLANK_BODY = '\n'

type BylineStart = 'example' | 'blank'

/** What the byline asked the editor it opened to start from, if it asked. */
export function bylineStart(context: unknown): BylineStart | undefined {
  const modal = (context as any)?.extension?.modal
  if (modal?.origin !== 'byline') return undefined
  if (modal.useExample === true) return 'example'
  if (modal.startBlank === true) return 'blank'
  return undefined
}

const BODY_FIELD: Partial<Record<DiagramType, 'code' | 'mermaidCode' | 'graphXml'>> = {
  [DiagramType.Mermaid]: 'mermaidCode',
  [DiagramType.Sequence]: 'code',
  [DiagramType.Graph]: 'graphXml',
  [DiagramType.OpenApi]: 'code',
  [DiagramType.AsyncApi]: 'code',
}

/** The bodies to empty for a start from scratch. The DSL editor has one tab per
 *  language, so all of them; a new graph canvas is already empty. */
const BLANK_FIELDS: Partial<Record<DiagramType, readonly string[]>> = {
  [DiagramType.Mermaid]: ['code', 'mermaidCode', 'plantUmlCode'],
  [DiagramType.Sequence]: ['code', 'mermaidCode', 'plantUmlCode'],
  [DiagramType.OpenApi]: ['code'],
  [DiagramType.AsyncApi]: ['code'],
}

/**
 * Put the example, or nothing, into a new diagram's body as the byline asked.
 * Stored content and a diagram that failed to load are left as they are.
 */
export function applyBylineStart<T extends { diagramType?: string; loadError?: unknown; legacyLoadBlocked?: boolean }>(
  doc: T,
  diagramType: DiagramType,
  context: unknown,
  hasStoredContent: boolean,
): T {
  const start = bylineStart(context)
  if (!start || hasStoredContent || doc.loadError || doc.legacyLoadBlocked) return doc
  if (start === 'blank') {
    const fields = BLANK_FIELDS[diagramType]
    return fields ? { ...doc, ...Object.fromEntries(fields.map((f) => [f, BLANK_BODY])) } : doc
  }
  const field = BODY_FIELD[diagramType]
  const source = BYLINE_EXAMPLE_SOURCES[diagramType as keyof typeof BYLINE_EXAMPLE_SOURCES]
  return field && source ? { ...doc, [field]: source } : doc
}
