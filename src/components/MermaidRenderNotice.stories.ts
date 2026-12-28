import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { setup } from '@storybook/vue3-vite'
import { expect } from 'storybook/test'
import Mermaid from './Mermaid.vue'
import store from '@/model/store2'
import { DiagramType } from '@/model/Diagram/Diagram'
import { __resetMermaidLoaderForTests, loadMermaid } from '@/utils/mermaid/loadMermaid'

type Story = StoryObj<typeof Mermaid>

setup((app) => {
  app.use(store)
})

const meta: Meta<typeof Mermaid> = {
  title: 'Viewer/MermaidRenderNotice',
  component: Mermaid,
  loaders: [
    async () => {
      __resetMermaidLoaderForTests()
      const bundledMermaid = await import('mermaid')
      await loadMermaid({ importer: async () => bundledMermaid, retries: 0 })
      return {}
    },
  ],
}

export default meta

function story(code: string, expected: string, macroMode?: 'fullscreen'): Story {
  return {
    decorators: [
      () => {
        window.forgeGlobal = (macroMode ? { forgeContext: { extension: { modal: { macroMode } } } } : undefined) as any
        store.commit('updateDiagramType', DiagramType.Mermaid)
        store.commit('updateMermaidCode', code)
        return { template: '<div style="width:760px;margin:0 auto"><story /></div>' }
      },
    ],
    play: async ({ canvasElement }) => {
      let notice: Element | null = null
      for (let attempt = 0; attempt < 40 && !notice; attempt += 1) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        notice = canvasElement.querySelector('[data-testid="diagram-render-error"]')
      }
      await expect(notice?.textContent).toContain(expected)
    },
  }
}

export const SyntaxError = story('flowchart TD\n  A --> B\n  B --[', 'error on line 3.')

export const TooLarge = story(
  'flowchart TD\n' + Array.from({ length: 501 }, (_, i) => `n${i} --> n${i + 1}`).join('\n'),
  'too large for Mermaid to draw.',
)

export const FullscreenSyntaxError = story(
  'flowchart TD\n  A --> B\n  B --[',
  'Close this view and select Edit on the page to fix it',
  'fullscreen',
)
