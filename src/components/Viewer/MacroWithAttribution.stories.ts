import { setup, type Meta, type StoryObj } from '@storybook/vue3-vite'
import { defineComponent, type App } from 'vue'
import mixpanel from '@/utils/analytics/mixpanelClient'
import GenericViewer from './GenericViewer.vue'
import AsyncApiMacroViewer from './AsyncApiViewer/AsyncApiMacroViewer.vue'
import store from '@/model/store2'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { DataSource, DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram'
import type { DiagramAttribution } from '@/model/DiagramAttribution'
import { reportDiagramReady } from '@/utils/fullscreenReady'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'

// Same reason as GenericViewer.stories.ts: on @storybook/vue3-vite 10.4 the
// `app: (app) => app.use(store)` decorator idiom does NOT install the plugin on
// the real root app. setup() is the framework's actual extension point.
setup((app: App) => {
  app.use(store)
})

/**
 * The macro viewer with the line under the diagram that says who created it,
 * who last updated it and when. One story per state of the Figma design
 * (Conf App file, "A · Footer line with names"), in the same order.
 *
 * GenericViewer renders the line from Vuex state (`setDiagramAttribution`), and
 * names and view counts reach `@forge/bridge`, which Storybook aliases to
 * `src/stubs/forge-bridge.ts`. Open these stories in the Storybook UI, not as a
 * bare `iframe.html`: `forgeRequest` uses its MockAp path in a top-level window.
 */
const SAM = 'acct-sam'
const MAYA = 'acct-maya'
const ALEX = 'acct-alex-n'
const USERS = {
  [SAM]: { displayName: 'Sam Rivera' },
  [MAYA]: { displayName: 'Maya Chen' },
  [ALEX]: { displayName: 'Alex Morgan' },
}
const created: DiagramAttribution = {
  customContentId: '93093905', createdByAccountId: SAM, lastUpdatedByAccountId: SAM, createdAt: '2026-12-10T09:08:00',
}
const edited: DiagramAttribution = {
  ...created, lastUpdatedByAccountId: MAYA, updatedAt: '2026-12-12T10:24:00',
}
/** What Confluence answers when the list is opened: three people, five versions. */
const VERSIONS = [
  { number: 5, authorId: MAYA, createdAt: '2026-12-12T10:24:00' },
  { number: 4, authorId: MAYA, createdAt: '2026-12-12T10:20:00' },
  { number: 3, authorId: ALEX, createdAt: '2026-12-11T16:32:00' },
  { number: 2, authorId: MAYA, createdAt: '2026-12-11T09:00:00' },
  { number: 1, authorId: SAM, createdAt: '2026-12-10T09:08:00' },
]

const SAMPLE_MERMAID =
  'sequenceDiagram\n  participant Client\n  participant Server\n  Client->>Server: POST /token\n  Server-->>Client: 200 OK'

type Story = StoryObj<typeof GenericViewer>

interface Options {
  attribution: DiagramAttribution
  users?: Record<string, { displayName: string }>
  /** HTTP status of the name lookup. */
  namesStatus?: number
  /** The answer to the list's request for versions. Three people by default. */
  versions?: { status?: number; body: unknown; delayMs?: number }
  /** False leaves the diagram unpainted, so names are not asked for. */
  drawn?: boolean
  /** Diagram size; the frame follows it, as inline macros do. */
  widths?: number[]
  height?: number
}

function configureStory(options: Options) {
  forgeGlobal.isForge = false
  forgeGlobal.isLite = true
  forgeGlobal.forgeContext = {
    accountId: 'storybook-user',
    extension: { content: { id: 'storybook-page' }, space: { key: 'DOCS' } },
  }
  globals.apWrapper.getCurrentPage = async () => ({
    title: 'Login flow — architecture notes',
    body: { export_view: { value: '<p>Context.</p>' } },
    _links: { base: 'https://example-tenant.atlassian.net/wiki', webui: '/spaces/DOCS/pages/123456' },
  })
  // VITE_MIXPANEL_TOKEN is '' in Storybook and mixpanel-browser throws on an
  // empty token; trackAnalyticsEvent swallows it, so this only keeps the
  // console clean. Same treatment as GenericViewer.stories.ts.
  const noop = () => {}
  ;(mixpanel as any).init = noop
  ;(mixpanel as any).register = noop
  ;(mixpanel as any).track = noop

  resetStubResponses()
  sessionStorage.removeItem('zenuml:author-names')
  stubResponses.users = options.users ?? USERS
  stubResponses.confluence = [{ match: '/versions?', body: { results: VERSIONS }, ...options.versions }]
  if (options.namesStatus) stubResponses.confluence.push({ match: '/users-bulk', status: options.namesStatus, body: {} })
  stubResponses.remote = [{ match: '/api/diagram-impact', body: { audienceCount: 7, viewerRelation: 'viewer' } }]

  store.commit('updateDiagramType', DiagramType.Mermaid)
  store.commit('updateMermaidCode', SAMPLE_MERMAID)
  store.commit('updateCode2', '')
  store.commit('updatePlantUmlCode', '')
  store.commit('updateTitle', 'Auth token refresh')
  const diagram = (store.state as any).diagram
  diagram.source = DataSource.CustomContent
  diagram.id = '93093905'
  diagram.isCopy = false
  diagram.recoveredFromOrphan = false
  diagram.snapshotFallback = false
  // Not 'ready': that would also register a view after three seconds.
  store.commit('setViewerLoadState', { viewerLoadState: 'loading' })
  store.state.diagramLoadComplete = true
  store.commit('setDiagramAttribution', options.attribution)
}

/** Stands in for the renderer: these stories are about the line under it. */
const Diagram = defineComponent({
  props: { width: { type: Number, required: true }, height: { type: Number, required: true }, drawn: Boolean },
  mounted() { if (this.drawn) reportDiagramReady(this.$el, 'mermaid') },
  template: `
    <div :style="{ width: width + 'px' }">
      <svg :width="width" :height="height" font-size="12" text-anchor="middle" style="display:block">
        <g fill="#e2e1f1" stroke="#5b5790"><rect x="16" y="10" width="80" height="28" rx="2"/><rect :x="width - 96" y="10" width="80" height="28" rx="2"/></g>
        <text x="56" y="28">Client</text><text :x="width - 56" y="28">Server</text>
        <g stroke="#6b7280" stroke-dasharray="4 4"><line x1="56" y1="38" x2="56" :y2="height - 8"/><line :x1="width - 56" y1="38" :x2="width - 56" :y2="height - 8"/></g>
        <g stroke="#172b4d"><line x1="56" y1="72" :x2="width - 56" y2="72"/><line x1="56" y1="128" :x2="width - 56" y2="128" stroke-dasharray="4 3"/></g>
        <text :x="width / 2" y="66">POST /token</text><text :x="width / 2" y="122">200 OK</text>
      </svg>
    </div>`,
})

function state(options: Options, play?: Story['play']): Story {
  const { widths = [760], height = 150, drawn = true } = options
  return {
    decorators: [() => {
      configureStory(options)
      return { template: '<story/>' }
    }],
    render: () => ({
      components: { GenericViewer, Diagram },
      setup: () => ({ widths, height, drawn }),
      template: `
        <div style="display: flex; flex-wrap: wrap; gap: 24px; padding: 24px; background: #fafbfc">
          <div v-for="width in widths" :key="width"><GenericViewer><Diagram :width="width" :height="height" :drawn="drawn" /></GenericViewer></div>
        </div>`,
    }),
    ...(play && { play }),
  }
}

const meta: Meta<typeof GenericViewer> = {
  title: 'Viewer/MacroWithAttribution',
  component: GenericViewer,
  parameters: { layout: 'fullscreen' },
}
export default meta

/** 1. The creator comes first, then the latest editor and date. */
export const Default = state({ attribution: edited })

/** 2. The row is there before the names, so nothing moves when they arrive. */
export const Loading = state({ attribution: edited, drawn: false })

/** 3. The usual case: one name, one date. */
export const CreatorOnly = state({ attribution: created })

const openList: Story['play'] = async ({ canvasElement }) => {
  const button = () => canvasElement.querySelector<HTMLButtonElement>('.diagram-attribution button')
  for (let i = 0; i < 100 && !button(); i++) await new Promise(resolve => setTimeout(resolve, 50))
  button()?.click()
}

/** 4. Everyone is known once the list is open: at most three circles, then a count. */
export const SeveralEditors = state({
  attribution: edited,
  users: { ...USERS, p4: { displayName: 'Priya Nair' }, p5: { displayName: 'Tom Berg' } },
  versions: { body: { results: [
    ...VERSIONS.slice(0, 4).map(version => ({ ...version, number: version.number + 2 })),
    { number: 3, authorId: 'p4', createdAt: '2026-12-10T12:00:00' },
    { number: 2, authorId: 'p5', createdAt: '2026-12-10T11:00:00' },
    VERSIONS[4],
  ] } },
}, openList)

/** 5. Opens upward over the diagram; a short frame grows. */
export const ListOpen = state({ attribution: edited }, openList)

/** 5a. The creator and latest editor are there while the others load. */
export const ListLoading = state({ attribution: edited, versions: { body: {}, delayMs: 3_600_000 } }, openList)

/** 5b. The versions were refused (429 here): the list says that it is not complete. */
export const ListIncomplete = state({ attribution: edited, versions: { status: 429, body: {} } }, openList)

/** 6. Below 480 px only the latest person is named; below 260 px only the circles stay. */
export const Narrow = state({ attribution: edited, widths: [360, 220] })

/** 7. The lookup was refused (429 here), or the visitor is anonymous. The dates came with the diagram. */
export const NamesNotAvailable = state({ attribution: edited, namesStatus: 429, widths: [760, 360, 220] })

/** 8. The name Confluence returns, with its suffix. */
export const DeactivatedOrDeleted = state({
  attribution: edited, users: { [SAM]: { displayName: 'Former user' }, [MAYA]: { displayName: 'Maya Chen (Deactivated)' } },
})

/** Not in the design: Confluence answered without a profile for the creator. */
export const MissingProfile = state({ attribution: edited, users: { [MAYA]: USERS[MAYA] } })

/** Only the creator edited later. */
export const EditedByCreator = state({
  attribution: { ...created, updatedAt: '2026-12-12T10:24:00' },
})

const ASYNCAPI_SPEC = `asyncapi: 2.6.0
info:
  title: Orders API
  version: 1.0.0
channels:
  order/created:
    subscribe:
      message:
        name: OrderCreated
        payload: { type: object, properties: { id: { type: string } } }
`

const asyncApi = (code: string): Story => ({
  decorators: [() => {
    configureStory({ attribution: edited })
    store.commit('updateDiagramType', DiagramType.AsyncApi)
    return { template: '<story/>' }
  }],
  render: () => ({
    components: { AsyncApiMacroViewer },
    setup: () => ({ doc: { ...NULL_DIAGRAM, diagramType: DiagramType.AsyncApi, code } }),
    template: '<div style="padding: 24px; background: #fafbfc"><AsyncApiMacroViewer :doc="doc" /></div>',
  }),
})

/** The real AsyncAPI viewer: the names come once the library has drawn the spec. */
export const AsyncApi = asyncApi(ASYNCAPI_SPEC)

/** A spec that cannot be read still says who made it. */
export const AsyncApiUnreadable = asyncApi('asyncapi: [2.6.0')
