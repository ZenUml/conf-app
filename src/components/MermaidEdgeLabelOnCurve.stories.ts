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

// Mermaid 12.1.0 to 12.4.1 leave a flowchart edge label on the dagre route
// vertex while the `basis` curve cuts the bend, so at a sharp bend the label
// floats beside its line: unpatched 12.4.1 draws the "No" label of n1 --> n3
// about 28 units from it. patches/mermaid@12.4.1.patch carries the upstream
// fix (mermaid-js/mermaid#9076). The diagram is the upstream repro; synthetic.
const BENT_EDGES = `flowchart TB
  n0 --> n1
  n0 -->|No| n2
  n0 --> n3
  n0 -->|Yes| n5
  n1 -->|No| n3
  n1 -->|Yes| n4
  n3 -->|Yes| n4
  n5 -->|Yes| n4`

/** For each edge label: how far its own line passes from the label box, in diagram units. */
function labelGaps(svg: SVGSVGElement): Record<string, number> {
  const toDiagram = svg.getScreenCTM()!.inverse()
  const gaps: Record<string, number> = {}
  for (const label of svg.querySelectorAll<SVGGElement>('g.edgeLabel g.label[data-id]')) {
    const id = label.dataset.id!
    const path = svg.querySelector<SVGPathElement>(`path[data-id="${id}"]`)
    const box = label.getBoundingClientRect()
    if (!path || box.width === 0) continue
    const topLeft = new DOMPoint(box.left, box.top).matrixTransform(toDiagram)
    const bottomRight = new DOMPoint(box.right, box.bottom).matrixTransform(toDiagram)
    const pathToDiagram = toDiagram.multiply(path.getScreenCTM()!)
    const total = path.getTotalLength()
    let nearest = Infinity
    for (let d = 0; d <= total; d += 0.5) {
      const p = path.getPointAtLength(d)
      const q = new DOMPoint(p.x, p.y).matrixTransform(pathToDiagram)
      const dx = Math.max(topLeft.x - q.x, 0, q.x - bottomRight.x)
      const dy = Math.max(topLeft.y - q.y, 0, q.y - bottomRight.y)
      nearest = Math.min(nearest, Math.hypot(dx, dy))
    }
    gaps[id] = Math.round(nearest)
  }
  return gaps
}

const meta: Meta<typeof Mermaid> = {
  title: 'Viewer/MermaidEdgeLabelOnCurve',
  component: Mermaid,
  // Storybook does not serve `vendor/mermaid/`, so hand the loader the bundled copy.
  loaders: [
    async () => {
      __resetMermaidLoaderForTests()
      const bundledMermaid = await import('mermaid')
      await loadMermaid({ importer: async () => bundledMermaid, retries: 0 })
      return {}
    },
  ],
  parameters: {
    layout: 'fullscreen',
    docs: {
      description: {
        component:
          'A flowchart whose labelled edges bend sharply. Every edge label must sit on the line it names. ' +
          'Unpatched Mermaid 12.4.1 leaves the "No" label of n1 → n3 beside its line.',
      },
    },
  },
}

export default meta

export const BentEdgesKeepTheirLabels: Story = {
  decorators: [
    () => {
      store.commit('updateDiagramType', DiagramType.Mermaid)
      store.commit('updateMermaidCode', BENT_EDGES)
      return { template: '<div style="width:562px;margin:0 auto"><story /></div>' }
    },
  ],
  play: async () => {
    let svg: SVGSVGElement | null = null
    for (let attempt = 0; attempt < 60 && !svg; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250))
      svg = document.querySelector<SVGSVGElement>('svg[id^="mermaid-"]')
    }
    await expect(svg).not.toBeNull()
    const gaps = labelGaps(svg!)
    // Exposed for the screenshot evidence in the PR.
    document.body.dataset.edgeLabelGaps = JSON.stringify(gaps)
    await expect(Object.keys(gaps)).toHaveLength(6)
    for (const [id, gap] of Object.entries(gaps)) {
      await expect(gap, `label of ${id} is ${gap} units from its line`).toBeLessThanOrEqual(2)
    }
  },
}
