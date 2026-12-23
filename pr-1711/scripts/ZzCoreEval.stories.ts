// TEMPORARY evidence harness, never committed: one story per surface, DSL supplied by the driver through localStorage.
import { setup } from '@storybook/vue3-vite'
import mixpanel from '@/utils/analytics/mixpanelClient'
import DiagramPortal from '@/components/DiagramPortal.vue'
import Workspace from '@/components/Workspace.vue'
import VersionHistory from '@/components/Viewer/VersionHistory.vue'
import store from '@/model/store2'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { DataSource, DiagramType } from '@/model/Diagram/Diagram'
import { resetStubResponses } from '@/stubs/forge-bridge'

setup((app: any) => app.use(store))
const input = () => JSON.parse(localStorage.getItem('core-eval') || '{}')
function configure(modal?: object) {
  const { type = 'sequence', code = 'A->B: hi', title = 'Core check' } = input()
  resetStubResponses()
  forgeGlobal.isForge = false; (forgeGlobal as any).isLite = true
  forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.invalid'
  forgeGlobal.forgeContext = { accountId: 'storybook-user', cloudId: 'storybook-cloud', extension: { content: { id: 'p' }, space: { key: 'DOCS' }, config: {}, ...(modal ? { modal } : {}) } } as any
  globals.apWrapper.isDisplayMode = () => modal !== EDITOR
  globals.apWrapper.initializeContext = async () => undefined as any
  globals.apWrapper.getCurrentPage = async () => ({ title: 'Page', body: { export_view: { value: '' } }, _links: { base: '', webui: '' } }) as any
  const noop = () => {}; Object.assign(mixpanel as any, { init: noop, register: noop, track: noop })
  for (const t of Object.values(DiagramType)) localStorage.setItem(`zenuml.starterGalleryAutoOpened.unknown-cloud.${t}`, '1')
  store.commit('updateDiagramType', type)
  store.commit('updateCode2', type === 'sequence' ? code : '')
  store.commit('updateMermaidCode', type === 'mermaid' ? code : '')
  store.commit('updateTitle', title)
  Object.assign((store.state as any).diagram, { source: DataSource.CustomContent, id: 'cc-1', isCopy: false, isNew: false })
  store.commit('setDiagramAttribution', null)
}
const EDITOR = { macroMode: 'editor' }
export default { title: 'Viewer/ZzCoreEval', parameters: { layout: 'fullscreen' } }
const story = (modal: object | undefined, components: any, template: string) => ({ render: () => ({ components, setup() { configure(modal) }, template }) })
export const Page = story(undefined, { DiagramPortal }, '<DiagramPortal :autoResize="true" />')
export const Fullscreen = story({ macroMode: 'fullscreen' }, { DiagramPortal }, '<div style="height:100vh"><DiagramPortal :autoResize="false" /></div>')
export const Editor = story(EDITOR, { Workspace }, '<div style="height:100vh"><Workspace /></div>')
export const Version = {
  render: () => ({
    components: { VersionHistory },
    setup() {
      configure()
      const { type = 'sequence', code, before = 'A->B: first' } = input()
      const docs = [before, code].map((c) => ({ title: 'Core check', diagramType: type, [type === 'mermaid' ? 'mermaidCode' : 'code']: c }))
      const info = (number: number) => ({ number, authorId: 'a', createdAt: '2026-12-1' + number + 'T09:08' })
      const client = {
        async read(n = 2) { const value = docs[n - 1]; return { id: '1', pageId: '1', spaceId: '2', title: value.title, status: 'current', type: 'diagram', authorId: 'a', createdAt: info(n).createdAt, version: info(n), value, body: { raw: { value: JSON.stringify(value) } } } },
        async list() { return { versions: docs.map((_, i) => info(i + 1)) } },
        async authors() { return { a: 'Maya Chen' } }, async canRestore() { return false },
      }
      return { client }
    },
    template: '<div style="height:100vh;display:flex;flex-direction:column"><VersionHistory surface="viewer" :client="client" link-base="https://example.com/?a=1" /></div>',
  }),
}
