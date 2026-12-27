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
  reserveStock:
    action: send
    channel:
      $ref: '#/channels/inventoryEvents'
`,
} as const

/** Did the byline ask the editor it opened to start from the shown example? */
export function wantsBylineExample(context: unknown): boolean {
  const modal = (context as any)?.extension?.modal
  return modal?.origin === 'byline' && modal?.useExample === true
}

const BODY_FIELD: Partial<Record<DiagramType, 'code' | 'mermaidCode' | 'graphXml'>> = {
  [DiagramType.Mermaid]: 'mermaidCode',
  [DiagramType.Sequence]: 'code',
  [DiagramType.Graph]: 'graphXml',
  [DiagramType.OpenApi]: 'code',
  [DiagramType.AsyncApi]: 'code',
}

/**
 * Put the example into a new diagram's body when the byline asked for it. Stored
 * content and a diagram that failed to load are left as they are.
 */
export function applyBylineExample<T extends { diagramType?: string; loadError?: unknown; legacyLoadBlocked?: boolean }>(
  doc: T,
  diagramType: DiagramType,
  context: unknown,
  hasStoredContent: boolean,
): T {
  if (hasStoredContent || doc.loadError || doc.legacyLoadBlocked || !wantsBylineExample(context)) return doc
  const field = BODY_FIELD[diagramType]
  const source = BYLINE_EXAMPLE_SOURCES[diagramType as keyof typeof BYLINE_EXAMPLE_SOURCES]
  return field && source ? { ...doc, [field]: source } : doc
}
