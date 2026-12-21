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
export const MultiLineChange = editor('block', {
  ...edits,
  mermaidCode: edits.mermaidCode.replace('    API->>Database: Save order\n    API->>Database: Record audit',
    '    API->>API: Validate order\n    API->>Database: Begin transaction\n    API->>Database: Insert order')
    .replace('Order confirmed', 'Send receipt\n\n'),
}, { ...saved, mermaidCode: saved.mermaidCode.replace('    Note over', '\n    Note over') })
export const OneTab = editor('one', { mermaidCode: edits.mermaidCode })
export const NoChanges = editor('none', {})
export const DocumentProperties = editor('properties', { ...edits, title: 'Order history', diagramType: DiagramType.Sequence })
const lines = Array.from({ length: 120 }, (_, i) => 'Step ' + i)
export const LongSource = editor('long', {
  markdownCode: lines.map((line, i) => [0, 54, 116].includes(i) ? line + ' updated' : line).join('\n'),
}, { ...saved, diagramType: DiagramType.Markdown, markdownCode: lines.join('\n') })
