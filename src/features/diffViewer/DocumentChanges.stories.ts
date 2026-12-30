import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import type { App } from 'vue'
import Workspace from '@/components/Workspace.vue'
import { DiagramType } from '@/model/Diagram/Diagram'
import store from '@/model/store2'
import forgeGlobal from '@/model/globals/forgeGlobal'
import type { Snapshot } from './document'

setup((app: App) => { app.use(store) })

const saved = {
  title: 'Order processing',
  diagramType: DiagramType.Mermaid,
  code: 'User -> API: Place order',
  mermaidCode: `sequenceDiagram
    participant User
    participant API
    participant Database

    User->>API: Place order
    API->>Database: Save order
    Database-->>API: Order saved
    API-->>User: Order confirmed
    Note over User,Database: Order processing`,
  plantUmlCode: '@startuml\nUser -> API: Place order\n@enduml',
  markdownCode: '# Orders\n\nPlace an order.',
} satisfies Snapshot
const edits = {
  code: 'User -> API: Submit order',
  mermaidCode: `sequenceDiagram
    participant User
    participant API
    participant Database

    User->>API: Submit order
    API->>Database: Save order
    API->>Database: Record audit
    Database-->>API: Order saved
    API-->>User: Order confirmed`,
  plantUmlCode: '@startuml\nUser -> API: Submit order\n@enduml',
  markdownCode: '# Orders\n\nSubmit an order.',
}

const meta: Meta<typeof Workspace> = {
  title: 'Editor/Diagram/DocumentChanges',
  component: Workspace,
  parameters: { layout: 'fullscreen' },
}
export default meta

function editor(id: string, current: Partial<Snapshot>, baseline: Snapshot = saved): StoryObj<typeof Workspace> {
  return {
    args: { savedDiagram: baseline },
    decorators: [() => {
      forgeGlobal.isForge = false
      forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.example.com'
      Object.assign(store.state.diagram, baseline, current, { id: 'review-story-' + id, isNew: false })
      store.commit('setPublishBlock', null)
      return { template: '<story />' }
    }],
  }
}

export const FourTabs = editor('four', edits)
export const RevertLastInTab = editor('zero-tab', {
  code: edits.code,
  mermaidCode: saved.mermaidCode.replace('Place order', 'Submit order'),
  plantUmlCode: edits.plantUmlCode,
})
export const MultiLineChange = editor('block', {
  ...edits,
  mermaidCode: edits.mermaidCode.replace('    API->>Database: Save order\n    API->>Database: Record audit',
    '    API->>API: Validate order\n    API->>Database: Begin transaction\n    API->>Database: Insert order')
    .replace('Order confirmed', 'Send receipt\n\n'),
}, { ...saved, mermaidCode: saved.mermaidCode.replace('    Note over', '\n    Note over') })
export const OneTab = editor('one', { mermaidCode: edits.mermaidCode })
export const NoChanges = editor('none', {})
export const TypeOnly = editor('type-only', { diagramType: DiagramType.Sequence })
export const TitleOnly = editor('title-only', { title: 'Order history' })
export const LongTitle = editor('long-title', edits, {
  ...saved, title: 'Order processing and fulfilment across stores, warehouses and payment services',
})
export const TwoTabs = editor('two', { code: edits.code, plantUmlCode: edits.plantUmlCode })
export const DocumentProperties = editor('properties', { ...edits, title: 'Order history', diagramType: DiagramType.Sequence })
const lines = Array.from({ length: 120 }, (_, i) => 'Step ' + i)
export const LongSource = editor('long', {
  markdownCode: lines.map((line, i) => [0, 54, 116].includes(i) ? line + ' updated' : line).join('\n'),
}, { ...saved, diagramType: DiagramType.Markdown, markdownCode: lines.join('\n') })

const orderLifecycle = `sequenceDiagram
    participant User
    participant API
    participant Database

    User->>API: Place order
    API->>Database: Find customer
    Database-->>API: Customer found
    API->>Database: Read shipping address
    Database-->>API: Address
    API->>Database: Check stock
    Database-->>API: Stock available
    API->>Database: Reserve items
    Database-->>API: Items reserved
    API->>Database: Calculate tax
    Database-->>API: Tax amount
    API->>Database: Save order
    Database-->>API: Order ID

    Note over User,Database: Payment
    API-->>User: Request payment
    User->>API: Confirm payment details
    API->>Database: Read order total
    Database-->>API: Amount due
    API->>Database: Record authorisation
    Database-->>API: Payment authorised
    API->>Database: Update payment status
    Database-->>API: Status updated
    API-->>User: Payment received

    Note over User,Database: Fulfilment
    API->>Database: Create pick list
    Database-->>API: Pick list created
    API->>Database: Claim reserved items
    Database-->>API: Items claimed
    API->>Database: Assign package
    Database-->>API: Package assigned
    API->>Database: Create shipping label
    Database-->>API: Shipping label
    API->>Database: Request pickup
    Database-->>API: Pickup scheduled
    API->>Database: Store tracking number
    Database-->>API: Tracking number stored
    API-->>User: Shipping details

    Note over User,Database: Tracking
    User->>API: Request tracking status
    API->>Database: Read shipping events
    Database-->>API: Latest shipping event
    API-->>User: Package in transit
    User->>API: Update delivery instructions
    API->>Database: Store delivery instructions
    Database-->>API: Instructions stored
    API-->>User: Delivery instructions updated
    API->>Database: Record delivery
    Database-->>API: Delivered
    API-->>User: Package delivered

    Note over User,Database: Close order
    User->>API: Confirm receipt
    API->>Database: Match delivery receipt
    Database-->>API: Receipt matched
    API->>Database: Reconcile payment
    Database-->>API: Payment reconciled
    API->>Database: Release unused stock
    Database-->>API: Stock released
    API->>Database: Archive legacy packing slip
    API->>Database: Close order
    Database-->>API: Order closed
    API-->>User: Order complete
    Note over User,Database: Order history remains available
    User->>API: Open order history
    API-->>User: Show completed order`

const plantUmlLifecycle = orderLifecycle
  .replace('sequenceDiagram\n', '@startuml\n')
  .replaceAll('->>', '->')
  .replaceAll('Note over', 'note over') + '\n@enduml'

export const ScrollbarMarkers = editor('scrollbar-markers', {
  code: edits.code,
  markdownCode: edits.markdownCode,
  mermaidCode: orderLifecycle
    .replace('User->>API: Place order', 'User->>API: Submit order')
    .replace('    API->>Database: Assign package', '    API->>Database: Record audit\n    API->>Database: Assign package')
    .replace('    API->>Database: Archive legacy packing slip\n', ''),
  plantUmlCode: plantUmlLifecycle
    .replace('Database-->API: Customer found', 'Database-->API: Customer verified')
    .replace('    API-->User: Package in transit', '    API-->User: Package in transit\n    API-->User: Estimated delivery tomorrow')
    .replace('    note over User,Database: Order history remains available\n', ''),
}, { ...saved, mermaidCode: orderLifecycle, plantUmlCode: plantUmlLifecycle })

const auditSteps = [
  'API->>Database: Record audit',
  'Database-->>API: Audit recorded',
  'API->>Database: Create receipt',
  'Database-->>API: Receipt ID',
  'API-->>User: Send receipt',
  'API-->>User: Payment confirmed',
].map(step => '    ' + step).join('\n')

export const BlockRevert = editor('block-revert', {
  mermaidCode: orderLifecycle.replace('    API->>Database: Assign package', auditSteps + '\n    API->>Database: Assign package')
    .replace('Package assigned', 'Package allocated')
    .replace('    API->>Database: Archive legacy packing slip\n', ''),
}, { ...saved, mermaidCode: orderLifecycle })
