import { DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import { getTemplatesForType } from '@/model/Diagram/EditorTemplates'

// V1 is a minimal save. V2 adds a second interaction. V3 exercises branching,
// embedded content or multiple operations with the real preview renderer.
function template(type: DiagramType, id: string) {
  return getTemplatesForType(type).find(item => item.id === id)!.dsl
}

function catalog(...resources: string[]): Diagram {
  const operation = (summary: string) => ({ summary, responses: { 200: { description: 'OK' } } })
  const paths = Object.fromEntries(resources.map(resource => [`/${resource}`, {
    get: operation('List ' + resource),
    ...(resources.length > 1 && { post: operation('Add to ' + resource) }),
  }]))
  const title = 'Library catalog'
  return { title, diagramType: DiagramType.OpenApi,
    code: JSON.stringify({ openapi: '3.0.3', info: { title, version: '1.0.0' }, paths }, null, 2) }
}

function events(...topics: string[]): Diagram {
  const title = 'Order fulfillment'
  const channels = Object.fromEntries(topics.map((address, index) => [address, {
    [index % 2 ? 'subscribe' : 'publish']: { message: { name: address, payload: { type: 'object' } } },
  }]))
  return { title, diagramType: DiagramType.AsyncApi,
    code: JSON.stringify({ asyncapi: '2.6.0', info: { title, version: '1.0.0' }, channels }, null, 2) }
}

export const previewSamples = {
  sequence: [
    'Customer->Checkout: submit()',
    'Customer.checkout(cartId) {\n  cart = CartService.getCart(cartId)\n  Inventory.reserve(cart)\n}',
    template(DiagramType.Sequence, 'seq-checkout-flow'),
  ].map(code => ({ title: 'Checkout', diagramType: DiagramType.Sequence, code })),
  mermaid: [
    'flowchart LR\n  Start --> Login',
    'flowchart LR\n  Login --> Valid{Valid?}\n  Valid -->|Yes| Dashboard\n  Valid -->|No| Retry\n  Retry --> Login',
    template(DiagramType.Mermaid, 'mmd-auth-flow'),
  ].map(mermaidCode => ({ title: 'Sign in', diagramType: DiagramType.Mermaid, mermaidCode })),
  plantuml: [
    '@startuml\nUser -> Portal: Sign in\n@enduml',
    '@startuml\nUser -> Portal: Sign in\nPortal -> Auth: Verify\nAuth --> Portal: Token\nPortal --> User: Welcome\n@enduml',
    template(DiagramType.PlantUml, 'puml-auth-flow'),
  ].map(plantUmlCode => ({ title: 'Authentication', diagramType: DiagramType.PlantUml, plantUmlCode })),
  markdown: [
    '# Support handoff\n\nRecord the customer request.',
    '# Support handoff\n\n## Intake\n- Record the request\n- Confirm the affected service\n\n## Ownership\nAssign an owner.',
    '# Incident response\n\n## Intake\nRecord symptoms and start time.\n\n### Customer impact\nIdentify workarounds.\n\n'
      + '## Mitigation\n```mermaid\nflowchart LR\n  Detect --> Triage --> Mitigate --> Verify\n```\n\n## Follow-up\nAssign recovery tasks.',
  ].map(markdownCode => ({ title: 'Handoff', diagramType: DiagramType.Markdown, markdownCode })),
  openapi: [catalog('books'), catalog('books', 'holds'), catalog('books', 'holds', 'loans', 'renewals', 'returns')],
  asyncapi: [events('placed'), events('placed', 'shipped'), events('placed', 'paid', 'reserved', 'shipped', 'delivered', 'returned')],
} satisfies Record<string, Diagram[]>
