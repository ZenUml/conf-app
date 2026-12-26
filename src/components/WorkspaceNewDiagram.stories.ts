import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import type { App } from 'vue'
import Workspace from './Workspace.vue'
import store from '@/model/store2'
import { DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import forgeGlobal from '@/model/globals/forgeGlobal'
import Example from '@/utils/sequence/Example'

setup((app: App) => {
  app.use(store)
})

const examples = { code: Example.Sequence, mermaidCode: Example.Mermaid, plantUmlCode: Example.PlantUml }

// Browser storage is left alone on purpose: what it holds decides the type.
const open = (diagram: Partial<Diagram>) => () => {
  forgeGlobal.isForge = false
  store.state.diagram = diagram as Diagram
  return { template: '<div style="height: 100vh;"><story /></div>' }
}

const meta: Meta<typeof Workspace> = {
  title: 'Editor/Diagram/WorkspaceNewDiagram',
  component: Workspace,
  parameters: { layout: 'fullscreen' },
}
export default meta

type Story = StoryObj<typeof Workspace>

/**
 * The document forgeIndex mounts for a new macro. It opens in the remembered
 * tab, else in Mermaid. Reload the story to open "another" new diagram.
 */
export const NewDiagram: Story = {
  decorators: [open({ diagramType: DiagramType.Sequence, ...examples, isNew: true })],
}

/** A saved diagram keeps its own type, whatever tab is remembered. */
export const ExistingDiagram: Story = {
  decorators: [open({ id: '12345', diagramType: DiagramType.Sequence, ...examples, code: 'Customer->Shop.checkout()', title: 'Saved checkout', isNew: false })],
}
