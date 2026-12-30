import { ref, shallowRef } from 'vue'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { expect, waitFor } from 'storybook/test'
import { DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import type { ICustomContentV2 } from '@/model/ICustomContent'
import type { HistoryClient, VersionAuthor } from '@/utils/versionHistory'
import VersionActions from './VersionActions.vue'
import VersionHistory from './VersionHistory.vue'
import VersionDiagram from './VersionDiagram.vue'
import { previewSamples } from './versionPreviewSamples'

const meta = {
  title: 'Viewer/VersionHistory',
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta

const messages = [
  'Alice -> Bob: Request access', 'Bob --> Alice: Challenge', 'Alice -> Bob: Signed challenge',
  'Bob --> Alice: Access granted', 'Alice -> Bob: Request session token', 'Bob --> Alice: Session token',
]
function diagram(number: number): Diagram {
  const lines = number === 1 ? [messages[0], messages[3]]
    : messages.slice(0, number === 4 ? 6 : number + 1)
  return {
    title: 'Alice and Bob Authentication Handshake', diagramType: DiagramType.PlantUml,
    plantUmlCode: ['@startuml', 'participant Alice', 'participant Bob', '', ...lines, '', '@enduml'].join('\n'),
  } as Diagram
}

function graph(number: number): Diagram {
  const heading = '&lt;h1 style=&quot;margin-top: 0px;&quot;&gt;Heading&lt;/h1&gt;'
  const notes = '&lt;div&gt;Order &amp;amp; fulfillment&lt;br&gt;&lt;b&gt;Ready for review&lt;/b&gt;&lt;/div&gt;'
  const node = (id: number, value: string, style: string, x: number, y: number, width: number, height: number) =>
    `<mxCell id="${id}" parent="1" vertex="1" value="${value}" style="${style}">`
    + `<mxGeometry x="${x}" y="${y}" width="${width}" height="${height}" as="geometry"/></mxCell>`
  return {
    title: 'Service boundary', diagramType: DiagramType.Graph, graphEditorMode: 'diagram',
    graphXml: '<mxfile><diagram id="1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
      + node(2, 'Service ' + number, 'rounded=1;', 40, 120, 120, 60)
      + (number > 1 ? node(3, heading + (number > 2 ? notes : ''), 'text;html=1;whiteSpace=wrap;align=left;verticalAlign=top;', 40, 0, 250, 100) : '')
      + (number > 2 ? node(4, '&lt;i&gt;Dispatch&lt;/i&gt;', 'html=1;whiteSpace=wrap;fillColor=#dae8fc;', 300, 120, 120, 60) : '')
      + (number > 3 ? '<UserObject id="5" label="&lt;b&gt;Approved&lt;/b&gt;"><mxCell edge="1" source="2" target="4" parent="1" style="html=1;">'
        + '<mxGeometry relative="1" as="geometry"/></mxCell></UserObject>' : '')
      + '</root></mxGraphModel></diagram></mxfile>',
  } as Diagram
}

function story(kind: 'editor' | 'reader' | 'empty' | 'error' | 'graph' | 'converted', pageEntry = false, samples?: Diagram[]): StoryObj {
  return {
    render: () => ({
      components: { VersionActions, VersionDiagram, VersionHistory },
      setup() {
        const active = ref(1)
        const docs = samples?.slice() ?? Array.from({ length: kind === 'empty' ? 1 : 4 }, (_, i) => kind === 'graph' ? graph(i + 1)
          : kind === 'converted' ? { ...diagram(i + 1), liteSource: { contentId: '123', version: 2, authorId: 'c' } } : diagram(i + 1))
        const doc = shallowRef(docs.at(-1)!)
        const comments = new Map<number, string>()
        const authors: Record<string, VersionAuthor> = {
          a: { name: 'Maya Chen', isApp: false }, b: { name: 'Alex Morgan', isApp: false }, c: { name: 'Sam Rivera', isApp: false },
          app: { name: 'ZenUML for Confluence', isApp: true },
        }
        function info(number: number) {
          const dates = ['10T09:08', '11T14:15', '11T16:32', '12T10:24']
          return { number, message: comments.get(number), authorId: [kind === 'converted' ? 'app' : 'c', 'a', 'b', 'a'][number - 1] ?? 'a',
            createdAt: dates[number - 1] ? '2026-12-' + dates[number - 1] : new Date().toISOString() }
        }
        const client: HistoryClient = {
          async read(number = docs.length) {
            const value = docs[number - 1]
            const version = info(number)
            return {
              id: '456', pageId: '1', spaceId: '2', title: value.title ?? '', status: 'current', type: 'diagram',
              authorId: version.authorId, createdAt: version.createdAt, version, value,
              body: { raw: { value: JSON.stringify(value) } },
            } satisfies ICustomContentV2
          },
          async list() {
            if (kind === 'error') throw new Error('Unavailable')
            return { versions: docs.map((_, i) => info(i + 1)) }
          },
          async authors() { return authors },
          async canRestore() { return kind === 'editor' || kind === 'graph' || kind === 'converted' },
          async restore(restored, previous, comment) {
            if (comment) comments.set(previous + 1, comment)
            doc.value = docs[restored - 1]
            docs.push(doc.value)
            return { contentId: '456', restored, previous, version: docs.length }
          },
        }
        return { doc, client, active, pageEntry }
      },
      template: `
        <div style="display:flex;flex-direction:column;height:100vh">
          <button type="button" style="align-self:center;margin:16px" @click="active++">Version history</button>
          <VersionDiagram v-if="!active" :diagram="doc" :zoom="100" />
          <VersionHistory v-if="active && pageEntry" surface="viewer" :client="client" link-base="https://example.com/wiki/pages/viewpage.action?pageId=1&amp;zenumlLocal=macro&amp;zenumlDiagram=456" @close="active = 0" />
          <VersionActions v-else-if="active" :key="active" link-base="https://example.com/wiki/pages/viewpage.action?pageId=1&amp;zenumlLocal=macro&amp;zenumlDiagram=456" :client="client" content-id="456" in-place :read-only="false" @done="active = 0" />
        </div>`,
    }),
  }
}

export const Editor = story('editor')
export const FromPage = story('editor', true)
export const Graph: StoryObj = {
  ...story('graph'),
  async play({ canvasElement }) {
    // A valid, non-empty SVG can still show the literal HTML as clipped text.
    await waitFor(() => {
      const image = canvasElement.querySelector<HTMLImageElement>('.history .drawing img')
      expect(image?.naturalWidth).toBeGreaterThan(0)
      const svg = decodeURIComponent(image!.src.split(',')[1])
      const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
      expect(doc.querySelector('foreignObject h1')?.textContent).toBe('Heading')
      expect(doc.querySelector('foreignObject b')?.textContent).toBe('Ready for review')
      expect(doc.documentElement.textContent).toContain('Approved')
    }, { timeout: 15000 })
  },
}
export const Sequence = story('editor', true, previewSamples.sequence)
export const Mermaid = story('editor', true, previewSamples.mermaid)
export const PlantUml = story('editor', true, previewSamples.plantuml)
export const Markdown = story('editor', true, previewSamples.markdown)
export const OpenApi = story('editor', true, previewSamples.openapi)
export const AsyncApi = story('editor', true, previewSamples.asyncapi)
export const ConvertedFromLite: StoryObj = {
  ...story('converted', true),
  async play({ canvasElement }) {
    const row = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('[data-testid=version-row-1]')
      expect(found?.textContent).toContain('Converted from ZenUML Lite. Created by Sam Rivera.')
      return found!
    })
    // Buttons do not wrap by default, which cut the note off at the panel edge.
    expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
  },
}
export const ViewOnly = story('reader')
export const FirstSave = story('empty')
export const Unavailable = story('error')
