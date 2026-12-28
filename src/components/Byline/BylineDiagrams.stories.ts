import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { userEvent, waitFor, within } from 'storybook/test'
import { openedModals } from '@/stubs/forge-bridge'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import BylineDiagrams from './BylineDiagrams.vue'

type Story = StoryObj<typeof BylineDiagrams>

/** The listing the panel reads: empty until `saveFromEditor` adds a diagram. */
let saved: unknown[] = []

function fakePage() {
  saved = []
  Object.assign(globals, {
    apWrapper: {
      _getCurrentPageId: async () => 'page-1',
      listPageDiagramContents: async () => [{ results: saved }],
      getAttachmentsV2: async () => [],
      referencedCustomContentIds: async () => undefined,
    },
  })
  ;(forgeGlobal as any).forgeContext = { cloudId: 'cloud-1', extension: {} }
}

/** Request override: both clipboard paths refuse, or both accept. */
function setClipboard(works: boolean) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: works ? async () => {} : async () => { throw new Error('denied') } },
  })
  document.execCommand = () => works
}

async function saveFromEditor(canvasElement: HTMLElement) {
  const canvas = within(canvasElement)
  await userEvent.click(await canvas.findByTestId('byline-type-flowchart'))
  const draw = canvas.queryByTestId('byline-draw-example')
  if (draw) await userEvent.click(draw)
  await waitFor(() => { if (!openedModals.length) throw new Error('editor not opened') })
  saved = [{
    id: '1001',
    title: 'Checkout flow',
    body: { raw: { value: JSON.stringify({ diagramType: 'mermaid', mermaidCode: 'flowchart TD\n A-->B' }) } },
  }]
  await openedModals.at(-1).onClose()
  await canvas.findByTestId('byline-created')
}

const meta: Meta<typeof BylineDiagrams> = {
  title: 'Modal/BylineDiagrams',
  component: BylineDiagrams,
  parameters: { layout: 'fullscreen' },
  beforeEach: () => {
    openedModals.length = 0
    fakePage()
    setClipboard(true)
  },
}

export default meta

export const EmptyPage: Story = {}

export const SavedAndCopied: Story = {
  play: async ({ canvasElement }) => saveFromEditor(canvasElement),
}

export const SavedCopyFailed: Story = {
  play: async ({ canvasElement }) => {
    setClipboard(false)
    await saveFromEditor(canvasElement)
  },
}

export const PreviewSequence: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByTestId('byline-type-sequence'))
  },
}

export const PreviewGraph: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByTestId('byline-type-graph'))
  },
}
