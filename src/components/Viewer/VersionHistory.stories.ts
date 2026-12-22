import { ref, shallowRef } from 'vue'
import type { Meta, StoryObj } from '@storybook/vue3-vite'
import { DiagramType, type Diagram } from '@/model/Diagram/Diagram'
import type { ICustomContentV2 } from '@/model/ICustomContent'
import type { HistoryClient } from '@/utils/versionHistory'
import VersionActions from './VersionActions.vue'
import VersionHistory from './VersionHistory.vue'
import VersionDiagram from './VersionDiagram.vue'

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
  return {
    title: 'Service boundary', diagramType: DiagramType.Graph, graphEditorMode: 'diagram',
    graphXml: '<mxfile><diagram id="1"><mxGraphModel><root><mxCell id="0"/><mxCell id="1" parent="0"/>'
      + '<mxCell id="2" parent="1" vertex="1" value="Service ' + number + '" style="rounded=1;">'
      + '<mxGeometry x="40" y="40" width="120" height="60" as="geometry"/>'
      + '</mxCell></root></mxGraphModel></diagram></mxfile>',
  } as Diagram
}

function story(kind: 'editor' | 'reader' | 'empty' | 'error' | 'graph', pageEntry = false): StoryObj {
  return {
    render: () => ({
      components: { VersionActions, VersionDiagram, VersionHistory },
      setup() {
        const active = ref(1)
        const docs = Array.from({ length: kind === 'empty' ? 1 : 4 }, (_, i) => kind === 'graph' ? graph(i + 1) : diagram(i + 1))
        const doc = shallowRef(docs.at(-1)!)
        const comments = new Map<number, string>()
        const authors: Record<string, string> = { a: 'Maya Chen', b: 'Alex Morgan', c: 'Sam Rivera' }
        function info(number: number) {
          const dates = ['10T09:08', '11T14:15', '11T16:32', '12T10:24']
          return { number, message: comments.get(number), authorId: ['c', 'a', 'b', 'a'][number - 1] ?? 'a',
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
          async canRestore() { return kind === 'editor' || kind === 'graph' },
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
          <VersionDiagram :key="doc.plantUmlCode" :diagram="doc" :zoom="100" />
          <VersionHistory v-if="active && pageEntry" surface="viewer" :client="client" link-base="https://example.com/wiki/pages/viewpage.action?pageId=1&amp;zenumlLocal=macro&amp;zenumlDiagram=456" @close="active = 0" />
          <VersionActions v-else-if="active" :key="active" link-base="https://example.com/wiki/pages/viewpage.action?pageId=1&amp;zenumlLocal=macro&amp;zenumlDiagram=456" :client="client" content-id="456" in-place :read-only="false" @done="active = 0" />
        </div>`,
    }),
  }
}

export const Editor = story('editor')
export const FromPage = story('editor', true)
export const Graph = story('graph')
export const ViewOnly = story('reader')
export const FirstSave = story('empty')
export const Unavailable = story('error')
