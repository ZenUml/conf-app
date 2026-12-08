import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import type { App } from 'vue'

import ForgeGraphEditor from '@/components/DrawIoExtension/ForgeGraphEditor.vue'
import Workspace from '@/components/Workspace.vue'
import store from '@/model/store2'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { DiagramType } from '@/model/Diagram/Diagram'
import FeedbackHost from './FeedbackHost.vue'
import { storyFeedbackContext } from './feedbackStoryFixtures'

// Where the feedback trigger sits inside each editor. The trigger is fixed to the
// iframe viewport, so it lands on whatever the editor draws there: in the graph
// editor that is the DrawIO Format panel on the right.
setup((app: App) => { app.use(store) })

const GRAPH = `<mxfile>
  <diagram name="Page-1">
    <mxGraphModel dx="1434" dy="540" grid="1" gridSize="10" guides="1" tooltips="1" connect="1" arrows="1" fold="1" page="1" pageScale="1" pageWidth="827" pageHeight="1169" math="0" shadow="0">
      <root>
        <mxCell id="0" />
        <mxCell id="1" parent="0" />
        <mxCell id="2" value="Login" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="80" y="80" width="120" height="60" as="geometry" /></mxCell>
        <mxCell id="3" value="Dashboard" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" parent="1"><mxGeometry x="280" y="80" width="120" height="60" as="geometry" /></mxCell>
        <mxCell id="4" edge="1" parent="1" source="2" target="3"><mxGeometry relative="1" as="geometry" /></mxCell>
      </root>
    </mxGraphModel>
  </diagram>
</mxfile>`

function configure(type: DiagramType, moduleKey: string) {
  forgeGlobal.isForge = false
  forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.example.com'
  forgeGlobal.forgeContext = {
    moduleKey,
    extension: { modal: { macroMode: 'editor' }, macro: { isConfiguring: true } },
  }
  globals.apWrapper.canUserEdit = async () => true
  store.commit('updateDiagramType', type)
  store.commit('updateTitle', 'Example diagram')
}

type Story = StoryObj<typeof FeedbackHost>
const meta: Meta<typeof FeedbackHost> = {
  title: 'Editor/Diagram/FeedbackOverEditors',
  component: FeedbackHost,
  parameters: { layout: 'fullscreen' },
  args: { context: storyFeedbackContext('editor') },
}
export default meta

export const Graph: Story = {
  render: (args) => ({
    components: { ForgeGraphEditor, FeedbackHost },
    setup() {
      configure(DiagramType.Graph, 'zenuml-graph-macro')
      ;(store.state as any).diagram.isNew = false
      ;(store.state as any).diagram.graphXml = GRAPH
      return { args, graphXml: GRAPH, saveGraphAndExit: async () => true, doc: {} }
    },
    template: '<div style="height:100vh"><ForgeGraphEditor :graph-xml="graphXml" :save-graph-and-exit="saveGraphAndExit" :doc="doc" /></div><FeedbackHost v-bind="args" />',
  }),
}

export const Sequence: Story = {
  render: (args) => ({
    components: { Workspace, FeedbackHost },
    setup() {
      configure(DiagramType.Sequence, 'zenuml-sequence-macro-lite')
      store.commit('updateCode2', 'Client->Service: Request\nService->Database: Query\nService-->Client: Response')
      return { args }
    },
    template: '<Workspace /><FeedbackHost v-bind="args" />',
  }),
}

export const Mermaid: Story = {
  render: (args) => ({
    components: { Workspace, FeedbackHost },
    setup() {
      configure(DiagramType.Mermaid, 'zenuml-sequence-macro-lite')
      store.commit('updateMermaidCode', 'flowchart LR\n  Client --> Service --> Database')
      return { args }
    },
    template: '<Workspace /><FeedbackHost v-bind="args" />',
  }),
}
