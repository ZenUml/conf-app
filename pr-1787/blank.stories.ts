import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import type { App } from 'vue'
import Workspace from './Workspace.vue'
import store from '@/model/store2'
import { DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import forgeGlobal from '@/model/globals/forgeGlobal'
import Example from '@/utils/sequence/Example'
import { applyBylineStart } from '@/utils/byline/exampleSources'

setup((app: App) => { app.use(store) })

// The document a new Flowchart gets from the panel's "Start from scratch".
const blank = () => applyBylineStart(
  { diagramType: DiagramType.Mermaid, code: Example.Sequence, mermaidCode: Example.Mermaid, plantUmlCode: Example.PlantUml, isNew: true } as Diagram,
  DiagramType.Mermaid,
  { extension: { modal: { origin: 'byline', startBlank: true } } },
  false,
)

const meta: Meta<typeof Workspace> = { title: 'Evidence/BlankPlantUml', component: Workspace, parameters: { layout: 'fullscreen' } }
export default meta

export const Blank: StoryObj<typeof Workspace> = {
  decorators: [() => {
    forgeGlobal.isForge = false
    store.state.diagram = blank()
    return { template: '<div style="height: 100vh;"><story /></div>' }
  }],
}
