import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import type { App } from 'vue'
import { expect, waitFor, within } from 'storybook/test'
import Workspace from '@/components/Workspace.vue'
import ForgeGraphEditor from '@/components/DrawIoExtension/ForgeGraphEditor.vue'
import store from '@/model/store2'
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { dismissSaveFailureNotice } from '@/utils/saveFailureNotice'

// Owner decision 2026-12-10, Figma Conf App 01.05 (node 854-1190): the editor
// opened an existing macro whose saved diagram could not be loaded (404, 403,
// 5xx or network). It shows one warning and Publish is off.
setup((app: App) => {
  app.use(store)
})

const LOAD_ERROR = { directFetchStatus: 'other_error', httpStatus: 403, errorClass: 'structured' } as const

const EMPTY_GRAPH = `<mxfile><diagram name="Page-1"><mxGraphModel><root><mxCell id="0" /><mxCell id="1" parent="0" /></root></mxGraphModel></diagram></mxfile>`

function prepare(diagramType: DiagramType) {
  forgeGlobal.isForge = false
  forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.example.com'
  dismissSaveFailureNotice()
  store.state.diagram = { ...NULL_DIAGRAM, diagramType, loadError: { ...LOAD_ERROR } } as any
}

async function expectNotice() {
  const canvas = within(document.body)
  await waitFor(() => expect(canvas.getByText("Couldn't open the saved diagram")).toBeInTheDocument())
  await expect(canvas.getByText(/If the diagram was deleted, remove this macro from the page and insert a new one\.$/)).toBeInTheDocument()
  for (const name of ['Close editor', 'Try again']) await expect(canvas.getByRole('button', { name })).toBeInTheDocument()
  // Review F5/F6: focus starts on Close editor; the editor behind is inert.
  await expect(document.activeElement?.textContent).toBe('Close editor')
  await expect(document.getElementById('storybook-root')?.hasAttribute('inert')).toBe(true)
}

const meta: Meta = {
  title: 'Editor/Diagram/EditorLoadFailed',
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'Figma 01.05: one warning for any load failure. Publish is off. The warning explains how to replace the macro if the diagram was deleted.',
      },
    },
  },
}
export default meta

type Story = StoryObj

/** Text editors (ZenUML, Mermaid, PlantUML, Markdown): Publish disabled. */
export const CodeEditor: Story = {
  render: () => ({
    components: { Workspace },
    setup() {
      prepare(DiagramType.Sequence)
      return {}
    },
    template: '<div style="height: 760px;"><Workspace /></div>',
  }),
  play: async () => {
    await expectNotice()
    // Inert content is hidden from the accessibility tree; query it directly.
    const publish = document.querySelector<HTMLButtonElement>('#storybook-root button[aria-label="Publish"]')!
    await expect(publish).toBeDisabled()
    await expect(within(document.body).queryByText('Start from your code')).toBeNull()
  },
}

/** Graph editor: DrawIO is opened without its Publish button. */
export const GraphEditor: Story = {
  render: () => ({
    components: { ForgeGraphEditor },
    setup() {
      prepare(DiagramType.Graph)
      return {
        graphXml: EMPTY_GRAPH,
        saveGraphAndExit: async () => true,
        doc: { ...NULL_DIAGRAM, diagramType: DiagramType.Graph, loadError: { ...LOAD_ERROR } },
      }
    },
    template:
      '<div style="height: 760px;"><ForgeGraphEditor :graph-xml="graphXml" :save-graph-and-exit="saveGraphAndExit" :doc="doc" /></div>',
  }),
  play: async () => {
    await expectNotice()
    const src = document.querySelector('iframe')?.getAttribute('src') ?? ''
    await expect(src).toContain('saveAndExit=0')
    await expect(src).toContain('publishClose=0')
  },
}
