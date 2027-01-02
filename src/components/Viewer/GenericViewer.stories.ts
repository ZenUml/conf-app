// Root tsc uses legacy Node resolution; Storybook 10 exposes these through
// package exports. The Storybook/Vite build resolves them.
// @ts-expect-error -- resolved by Storybook's Vite pipeline
import { setup, type Args, type Meta, type StoryObj } from '@storybook/vue3-vite'
// @ts-expect-error -- resolved by Storybook's Vite pipeline
import { expect, userEvent, waitFor, within } from 'storybook/test'
import mixpanel from '@/utils/analytics/mixpanelClient'
import GenericViewer from './GenericViewer.vue'
import GraphPageNav from './GraphPageNav.vue'
import DiagramViewportToolbar from './DiagramViewportToolbar.vue'
import DiagramPortal from '@/components/DiagramPortal.vue'
import Sequence from '@/components/Sequence.vue'
import Mermaid from '@/components/Mermaid.vue'
import PlantUml from '@/components/PlantUml.vue'
import OpenApiViewer from './OpenApiViewer.vue'
import store from '@/model/store2'
import globals from '@/model/globals'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { DataSource, DiagramType } from '@/model/Diagram/Diagram'
import { classifyViewerLoadOutcome, mapCustomContentLoadError, setViewerLoadState } from '@/utils/viewerLoadOutcome'
import { resetStubResponses, stubResponses } from '@/stubs/forge-bridge'
import { startHeaderComments } from '@/features/diagramComments/headerCommentsStoryFixture'
import { __resetMermaidLoaderForTests, loadMermaid } from '@/utils/mermaid/loadMermaid'
import { __resetEditGateCache } from '@/utils/guardEditClick'
import { useCustomerSuccessService } from '@/composables/useCustomerSuccessService'
import { PI_MAGIC_SYNTHETIC_ARTIFACT, PI_MAGIC_SYNTHETIC_SOURCE } from './fixtures/piMagicSynthetic'

// Header.stories.ts's `{ template: '<story/>', app: (app) => app.use(store) }`
// decorator idiom does NOT install the plugin on @storybook/vue3-vite 10.4's
// actual root Vue app (verified live: mapState/mapGetters throw "Cannot read
// properties of undefined (reading 'state'/'getters')" — Header.stories.ts
// has the same bug). The framework's real extension point is `setup()`
// (@storybook/vue3's src/render.ts): it registers a callback Storybook runs
// against the real root app right before `vueApp.mount()`. Called once at
// module load (ES modules only evaluate once).
setup((app: { use(plugin: typeof store): unknown }) => {
  app.use(store)
})

/**
 * Stories for the macro viewer HEADER (.viewer-edge-top in GenericViewer.vue):
 * the title area (title, EMBED chip, recovered icon) and the
 * top-right action row (Edit, View Source, Connect MCP, More, Fullscreen).
 *
 * GenericViewer is mounted for real (not a structural facsimile) — same
 * approach as Header.stories.ts — because the header's interactive bits
 * (the More menu, the View Source sheet, the Connect MCP dialog) are
 * exactly what these stories exist to showcase. The runtime dependency
 * that would otherwise hit the network (globals.apWrapper.getCurrentPage)
 * are shadowed directly on the singleton instance, mirroring
 * GenericViewer.spec.ts's vi.mock('@/model/globals', …) — Storybook has no
 * vi.mock, so the instance methods are reassigned instead (same technique
 * UpgradePrompt.stories.ts / GetStarted.stories.ts use for forgeGlobal
 * fields).
 *
 * All per-story environment setup goes through ONE decorator that calls
 * configureStory() below — deliberately NOT split across a shared
 * meta-level decorator plus a per-story one. @storybook/vue3-vite 10.4 runs
 * story-level decorators BEFORE the component (meta) ones (verified live:
 * with the setup split that way, a story's own installClipboardMock(false)
 * was silently overwritten back to `true` by the meta decorator running
 * after it). Consolidating into one decorator per story removes the ordering
 * dependency entirely.
 */

type Story = StoryObj<typeof GenericViewer>

// ---------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------

const SAMPLE_MERMAID =
  'sequenceDiagram\n  participant Client\n  participant Server\n  Client->>Server: POST /login\n  Server-->>Client: 200 OK'
const SAMPLE_MERMAID_WIDE = `flowchart LR
  Idea[Idea] --> Refine[Refine requirements]
  Refine --> Design[Design]
  Design --> Build[Build]
  Build --> Review[Review]
  Review --> Test[Test]
  Test --> Ship[Ship]
  Review -->|Changes requested| Build
  Test -->|Failed| Build`
const SAMPLE_MERMAID_EDITOR_SEQUENCE = `sequenceDiagram
  Alice->>John: Hello John, how are you?
  John-->>Alice: Great!
  Alice-)John: See you later!`
const SAMPLE_PLANTUML = '@startuml\nAlice -> Bob: Hello\nBob --> Alice: Hi there!\n@enduml'
/**
 * What www.plantuml.com/plantuml/svg/ actually returns: a fixed pixel size plus
 * `preserveAspectRatio="none"`. normalizeSvg rewrites that shape, so a story that
 * canned the already-normalised SVG would not exercise the code under test.
 */
const PLANTUML_SERVER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="322px" height="243px" preserveAspectRatio="none" style="width:322px;height:243px;background:#FFFFFF;" viewBox="0 0 322 243" version="1.1">
  <rect x="10" y="10" width="90" height="30" fill="#E3F2FD" stroke="#1E88E5"/>
  <text x="24" y="30" font-size="13">Alice</text>
  <rect x="210" y="10" width="90" height="30" fill="#E3F2FD" stroke="#1E88E5"/>
  <text x="226" y="30" font-size="13">Bob</text>
  <line x1="55" y1="40" x2="55" y2="233" stroke="#333"/>
  <line x1="255" y1="40" x2="255" y2="233" stroke="#333"/>
  <line x1="55" y1="90" x2="250" y2="90" stroke="#333"/>
  <text x="95" y="84" font-size="12">Hello</text>
  <line x1="255" y1="150" x2="60" y2="150" stroke="#333" stroke-dasharray="4"/>
  <text x="95" y="144" font-size="12">Hi there!</text>
</svg>`

/** The renderer and the linter both fetch plantuml.com; neither may in a story. */
function stubPlantUmlServer() {
  const realFetch = window.fetch.bind(window)
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.includes('plantuml.com')) {
      return Promise.resolve(new Response(PLANTUML_SERVER_SVG, {
        status: 200,
        headers: { 'Content-Type': 'image/svg+xml' },
      }))
    }
    return realFetch(input as RequestInfo, init)
  }) as typeof window.fetch
}

const SAMPLE_SEQUENCE = 'Client->Server: POST /login\nServer-->Client: 200 OK'
const SAMPLE_PAGE = {
  title: 'Login flow — architecture notes',
  body: { export_view: { value: '<p>Context for the AI: this page documents the login handshake.</p>' } },
  _links: { base: 'https://example-tenant.atlassian.net/wiki', webui: '/spaces/DOCS/pages/123456' },
}
// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** No real Forge bridge — same shape Header.stories.ts / GetStarted.stories.ts use. */
function stubForge(moduleKey?: string, customContentId?: string, accountId = 'storybook-user') {
  forgeGlobal.isForge = false
  forgeGlobal.isLite = true
  forgeGlobal.zenumlRemoteBaseUrl = 'https://storybook.invalid'
  forgeGlobal.forgeContext = {
    accountId,
    cloudId: 'storybook-cloud',
    // isEmbedded (GenericViewer.vue) reads forgeContext.moduleKey directly —
    // set only by the Embedded story below.
    moduleKey,
    extension: {
      content: { id: 'storybook-page' },
      space: { key: 'DOCS' },
      config: { customContentId },
    },
  }
}

/**
 * Storybook has no vi.mock, so shadow the globals.apWrapper instance methods
 * GenericViewer.spec.ts mocks via vi.mock('@/model/globals', …) on the
 * singleton instead.
 */
function stubApWrapper({ displayMode = true }: { displayMode?: boolean } = {}) {
  globals.apWrapper.isDisplayMode = () => displayMode
  globals.apWrapper.initializeContext = async () => undefined
  globals.apWrapper.getCurrentPage = async () => SAMPLE_PAGE
}

/**
 * The viewer fires trackAnalyticsEvent(…) on real interactions — production
 * behavior these stories don't want to fake away. But .storybook/main.ts defines VITE_MIXPANEL_TOKEN as '' (no real project),
 * and mixpanel-browser's init()/register() throw internally against an empty
 * token (verified live: "Cannot read properties of undefined (reading
 * 'before_register')"). trackAnalyticsEvent already catches that (analytics
 * failures must never break the UI — see its outer try/catch), so the UI
 * behaves correctly either way; this just keeps the
 * story's console clean by no-op'ing the calls instead of letting them throw
 * into a caught-and-logged error every time.
 */
function stubMixpanel() {
  const noop = () => {}
  ;(mixpanel as any).init = noop
  ;(mixpanel as any).register = noop
  ;(mixpanel as any).track = noop
}

/**
 * copyToClipboard() (GenericViewer.vue) falls through to the legacy
 * document.execCommand('copy') textarea trick whenever the modern
 * clipboard.writeText() throws — and a real browser's execCommand('copy')
 * from a genuine click event normally SUCCEEDS, silently masking the
 * intended failure (verified live: rejecting only writeText still landed on
 * 'copied'). GenericViewer.spec.ts's own failure test stubs both for the
 * same reason — mirrored here.
 */
function installClipboardMock(shouldCopy: boolean) {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: shouldCopy
      ? { writeText: async () => undefined }
      : {
          writeText: async () => {
            throw new Error('Storybook clipboard failure')
          },
        },
  })
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
  ;(document as any).execCommand = shouldCopy
    ? () => true
    : () => {
        throw new Error('Storybook execCommand unavailable')
      }
}

function setupStore({
  diagramType = DiagramType.Mermaid,
  title = 'Login flow',
  code = '',
  mermaidCode = SAMPLE_MERMAID,
  plantUmlCode = '',
  source = DataSource.CustomContent,
  id = 'cc-778899',
  isCopy = false,
  recoveredFromOrphan = false,
  snapshotFallback = false,
}: {
  diagramType?: DiagramType
  title?: string
  code?: string
  mermaidCode?: string
  plantUmlCode?: string
  source?: DataSource
  id?: string
  isCopy?: boolean
  recoveredFromOrphan?: boolean
  snapshotFallback?: boolean
} = {}) {
  store.commit('updateDiagramType', diagramType)
  store.commit('updateCode2', code)
  store.commit('updateMermaidCode', mermaidCode)
  store.commit('updatePlantUmlCode', plantUmlCode)
  store.commit('updateTitle', title)
  const diagram = (store.state as any).diagram
  diagram.source = source
  diagram.id = id
  diagram.isCopy = isCopy
  diagram.recoveredFromOrphan = recoveredFromOrphan
  diagram.snapshotFallback = snapshotFallback
  diagram.snapshotAt = undefined
  diagram.magic = undefined
}

/**
 * Single entry point every story's decorator calls — resets every global
 * this file touches, then applies the diagram fixture. Keeping this as one
 * function (rather than a shared meta-decorator + per-story decorator) means
 * there is only ever one order of operations to reason about; see the
 * file-header comment for why that matters here.
 */
function configureStory(options: {
  diagramType?: DiagramType
  title?: string
  code?: string
  mermaidCode?: string
  plantUmlCode?: string
  source?: DataSource
  id?: string
  isCopy?: boolean
  recoveredFromOrphan?: boolean
  snapshotFallback?: boolean
  moduleKey?: string
  clipboardWrites?: boolean
  fullscreenMode?: boolean
  exportEntryMode?: boolean
  customContentId?: string
  displayMode?: boolean
  accountId?: string
} = {}) {
  resetStubResponses()
  stubForge(options.moduleKey, options.customContentId, options.accountId)
  if (options.fullscreenMode) {
    // isFullscreenMode reads window.forgeGlobal.forgeContext.extension.modal
    // (same object as the imported forgeGlobal — forgeGlobal.ts:229).
    ;(forgeGlobal.forgeContext as any).extension.modal = {
      macroMode: 'fullscreen',
      ...(options.exportEntryMode ? { openExport: true } : {}),
    }
  }
  stubApWrapper({ displayMode: options.displayMode })
  stubMixpanel()
  installClipboardMock(options.clipboardWrites ?? true)
  setupStore(options)
  store.commit('setDiagramAttribution', null)
}

/**
 * The top-right action row (Edit/Source/Connect MCP/More/Fullscreen) is
 * revealed per control: each one sits at opacity 0 until the surface gets
 * `.viewer-surface--revealed` (hover, keyboard focus inside, or an open
 * menu — GenericViewer.vue's `headerRevealed`). Every story below hovers
 * first so the row is actually visible for both the play-function
 * assertions and anyone browsing the story in Storybook.
 */
async function revealHeader() {
  const surface = document.querySelector<HTMLElement>('.viewer-surface')
  if (!surface) return
  await userEvent.hover(surface)
  // userEvent.hover() resolves once the pointer events are dispatched, but
  // Vue's isHovering->class reactivity (and the 200ms opacity transition)
  // hasn't necessarily flushed yet — wait for the actual computed style so
  // later toBeVisible() assertions don't race it (verified live: without
  // this, `view-source-btn` intermittently read opacity 0 right after hover).
  await waitFor(() => {
    const actions = document.querySelector<HTMLElement>('.viewer-top-actions .viewer-act-more')
    if (!actions || getComputedStyle(actions).opacity !== '1') {
      throw new Error('header actions not yet revealed')
    }
  })
}

/**
 * Renders GenericViewer with a lightweight placeholder in the diagram slot.
 * `minHeight` exists because the frame is only as tall as its content: the
 * More menu and the View Source sheet are each ~300px and would
 * otherwise be clipped by a frame sized to a one-line placeholder.
 */
function renderViewer(args: Args, placeholderLabel = 'Diagram preview', minHeight = 0) {
  return {
    components: { GenericViewer },
    setup() {
      return { args, placeholderLabel, minHeight }
    },
    template: `
      <GenericViewer v-bind="args">
        <div :style="{ padding: '64px 24px', minHeight: minHeight + 'px', textAlign: 'center', color: '#6B7280', fontSize: '13px' }">
          {{ placeholderLabel }}
        </div>
      </GenericViewer>
    `,
  }
}

/** Production integration: GenericViewer with the real Mermaid renderer in its slot. */
function renderMermaidViewer(args: Args) {
  return {
    components: { GenericViewer, Mermaid },
    setup() {
      return { args }
    },
    template: `
      <GenericViewer v-bind="args">
        <Mermaid />
      </GenericViewer>
    `,
  }
}

/** Production Mermaid renderer in an editor-preview-sized pane. */
function renderMermaidEditorPreview() {
  return {
    components: { Mermaid },
    template: `
      <div style="width: 100%; height: 440px; padding: 24px; box-sizing: border-box; background: #F8F7F4;">
        <Mermaid />
      </div>
    `,
  }
}

/**
 * The fullscreen surface as the Forge modal actually mounts it: DiagramPortal
 * with autoResize=false, not GenericViewer directly (forgeIndex.ts).
 */
function renderZenUmlFullscreenViewer() {
  return {
    components: { DiagramPortal },
    template: `<DiagramPortal :autoResize="false" />`,
  }
}

/**
 * The page viewer as forgeIndex.ts mounts it: DiagramPortal with autoResize=true,
 * the surface where the box has to take the scaled diagram's height because the
 * Forge macro iframe is sized by its content.
 */
function renderZenUmlInlineViewer() {
  return {
    components: { DiagramPortal },
    template: `<DiagramPortal :autoResize="true" />`,
  }
}

/** PlantUML's editor preview surface, without the read-only viewer chrome. */
function renderPlantUmlEditorPreview() {
  return {
    components: { PlantUml },
    template: `
      <div style="width: 100%; height: 440px; padding: 24px; box-sizing: border-box; background: #F8F7F4;">
        <PlantUml />
      </div>
    `,
  }
}

/** Production integration: GenericViewer with the real PlantUML renderer in its slot. */
function renderPlantUmlViewer(args: Args) {
  return {
    components: { GenericViewer, PlantUml },
    setup() {
      return { args }
    },
    template: `
      <GenericViewer v-bind="args">
        <PlantUml />
      </GenericViewer>
    `,
  }
}


/** The page viewer: PlantUML shares Mermaid's pan/zoom viewport. */
export const PlantUmlInlinePanZoom: Story = {
  name: 'Normal view — PlantUML pan and zoom',
  decorators: [
    () => {
      stubPlantUmlServer()
      configureStory({
        diagramType: DiagramType.PlantUml,
        title: 'Alice Greets Bob',
        plantUmlCode: SAMPLE_PLANTUML,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderPlantUmlViewer(args),
  play: async () => {
    const canvas = within(document.body)
    const toolbar = await canvas.findByRole('toolbar', { name: 'PlantUML zoom controls' })
    await expect(toolbar).toBeVisible()
    await expect(toolbar.closest('.viewer-header-zoom')).not.toBeNull()
    // The regression #650 left in mermaid: with the viewBox gone, a box with no
    // height of its own collapses to the browser's 150px default.
    await waitFor(() => {
      const viewport = document.querySelector<HTMLElement>('.diagram-viewport')
      expect(viewport?.getBoundingClientRect().height).toBeGreaterThan(200)
    })
  },
}

/** Fullscreen PlantUML: pan/zoom replaces the 1:1 horizontal scroll of #626. */
export const PlantUmlFullscreenPanZoom: Story = {
  name: 'Fullscreen — PlantUML pan and zoom',
  parameters: { layout: 'fullscreen' },
  decorators: [
    () => {
      stubPlantUmlServer()
      configureStory({
        diagramType: DiagramType.PlantUml,
        title: 'Alice Greets Bob',
        plantUmlCode: SAMPLE_PLANTUML,
        fullscreenMode: true,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderPlantUmlViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('button', { name: 'Zoom in' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Zoom out' })).toBeVisible()
  },
}

/** The editor preview: a small diagram must not be blown up to fill the pane. */
export const PlantUmlEditorPanZoom: Story = {
  name: 'Editor preview — PlantUML pan and zoom',
  parameters: { layout: 'fullscreen' },
  decorators: [
    () => {
      stubPlantUmlServer()
      configureStory({
        diagramType: DiagramType.PlantUml,
        title: 'Alice Greets Bob',
        plantUmlCode: SAMPLE_PLANTUML,
        displayMode: false,
      })
      return { template: '<story />' }
    },
  ],
  render: () => renderPlantUmlEditorPreview(),
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('button', { name: 'Zoom in' })).toBeVisible()
  },
}

/** Production integration: GenericViewer with the real ZenUML renderer. */
function renderSequenceViewer(args: Args) {
  return {
    components: { GenericViewer, Sequence },
    setup() {
      return { args }
    },
    template: `
      <GenericViewer v-bind="args">
        <Sequence />
      </GenericViewer>
    `,
  }
}

// ---------------------------------------------------------------------------
// Meta
// ---------------------------------------------------------------------------

const meta: Meta<typeof GenericViewer> = {
  title: 'Viewer/GenericViewer',
  component: GenericViewer,
  parameters: {
    layout: 'padded',
    docs: {
      description: {
        component:
          'The macro viewer as a reader meets it on a Confluence page. The header row ' +
          '(.viewer-edge-top): title, EMBED chip and recovered icon, and the hover-revealed actions — ' +
          'Edit, View Source, Connect MCP (which opens the MCP setup dialog), More and ' +
          'Fullscreen. Then the surfaces below it: the View Source sheet inline and fullscreen, ' +
          'Mermaid pan and zoom across all three surfaces, the load-failed recovery panel, ' +
          'the export entry point, ' +
          'and the fullscreen viewer mounted the way the Forge modal mounts it.',
      },
    },
  },
}

export default meta

// ---------------------------------------------------------------------------
// 1. Default — idle header (mermaid diagram)
// ---------------------------------------------------------------------------

/**
 * A text-DSL diagram (Mermaid) with an ordinary edit permission and no
 * recovery/embed state: Edit, Source, Connect MCP, and Fullscreen
 * are all visible in the top-right action row.
 */
export const Default: Story = {
  name: 'Default — idle header',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Mermaid, title: 'Login flow', mermaidCode: SAMPLE_MERMAID })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Mermaid diagram preview'),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await expect(canvas.getByRole('button', { name: 'Edit' })).toBeEnabled()
    await expect(await canvas.findByTestId('view-source-btn')).toBeVisible()
    await expect(await canvas.findByTestId('connect-mcp-btn')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Fullscreen' })).toBeVisible()
  },
}

/**
 * A title saved before PR #1053 can be model refusal text. The header shows
 * "Untitled diagram" instead; the stored title is not changed.
 */
export const SavedRefusalTitle: Story = {
  name: 'Saved refusal title — shows Untitled diagram',
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Please provide the DSL that describes your flowchart and I will suggest a tit',
        mermaidCode: SAMPLE_MERMAID,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Mermaid diagram preview'),
  play: async () => {
    // The title is visible without hover, so no revealHeader().
    const canvas = within(document.body)
    await waitFor(() => expect(document.querySelector('.viewer-title')?.textContent?.trim()).toBe('Untitled diagram'))
    await expect(canvas.queryByText(/Please provide the DSL/)).toBeNull()
  },
}

// ---------------------------------------------------------------------------
// 1b. TitleRename — click-to-rename title (no editor modal)
// ---------------------------------------------------------------------------

/**
 * renameDiagramTitle (utils/renameDiagramTitle.ts) runs the real click-time
 * duplicate guard, then a fresh GET + title-only PUT through
 * globals.apWrapper. Storybook has no Confluence, so the three instance
 * methods it reaches are shadowed here the same way stubApWrapper() shadows
 * getCurrentPage: the GET hands back the store's current doc, the PUT waits
 * long enough for the saving state to be visible, then "lands".
 */
function stubRenamePersistence({ failWith }: { failWith?: Error } = {}) {
  __resetEditGateCache()
  // The post-write D1 mirror sync (services/CustomContent.ts) POSTs to the
  // backend; answer it so the story's console stays clean.
  stubResponses.remote = [{ match: '/forge-custom-content', body: { ok: true } }]
  ;(globals.apWrapper as any).countMacrosReferencing = async () => 1
  ;(globals.apWrapper as any).getCustomContentByIdV2 = async (id: string) => ({
    id,
    type: 'zenuml-content-sequence',
    status: 'current',
    pageId: 'storybook-page',
    title: (store.state as any).diagram.title,
    version: { number: 1 },
    body: { raw: { value: '' } },
    value: { ...(store.state as any).diagram },
  })
  ;(globals.apWrapper as any).updateCustomContentV2 = async (existing: any) => {
    await new Promise((resolve) => setTimeout(resolve, 700))
    if (failWith) throw failWith
    return { ...existing, version: { number: 2 } }
  }
}

/**
 * The title is the rename affordance: hovering the surface hints a pencil,
 * clicking swaps the title for an input, Enter/blur commits, Esc cancels,
 * a blank title is refused inline. The play function renames the diagram end
 * to end through the stubbed persistence above.
 */
export const TitleRename: Story = {
  name: 'Title rename — click the title',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Sequence, title: 'Login flow', code: SAMPLE_SEQUENCE })
      stubRenamePersistence()
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Sequence diagram preview'),
  play: async () => {
    const canvas = within(document.body)
    const title = await canvas.findByTestId('viewer-title-rename')
    await expect(title).toHaveTextContent('Login flow')
    await userEvent.click(title)
    const input = await canvas.findByTestId('viewer-title-input')
    await expect(input).toHaveValue('Login flow')
    await userEvent.clear(input)
    await userEvent.type(input, 'Checkout flow{Enter}')
    // The saving flag flips on Vue's next tick, not synchronously with Enter.
    await waitFor(() => expect(input).toBeDisabled())
    await waitFor(async () => {
      await expect(canvas.getByTestId('viewer-title-rename')).toHaveTextContent('Checkout flow')
    })
  },
}

/** The write fails (e.g. 403): the previous title comes back and a toast explains. */
export const TitleRenameFailed: Story = {
  name: 'Title rename — write fails',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Sequence, title: 'Login flow', code: SAMPLE_SEQUENCE })
      stubRenamePersistence({ failWith: Object.assign(new Error('Forbidden'), { status: 403 }) })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Sequence diagram preview'),
  play: async () => {
    const canvas = within(document.body)
    await userEvent.click(await canvas.findByTestId('viewer-title-rename'))
    const input = await canvas.findByTestId('viewer-title-input')
    await userEvent.clear(input)
    await userEvent.type(input, 'Checkout flow{Enter}')
    await waitFor(async () => {
      await expect(canvas.getByTestId('viewer-title-rename')).toHaveTextContent('Login flow')
    })
  },
}

/** Fullscreen Mermaid with the production svg-pan-zoom viewport and toolbar. */
export const MermaidFullscreenPanZoom: Story = {
  name: 'Fullscreen — Mermaid pan and zoom',
  parameters: { layout: 'fullscreen' },
  loaders: [
    async () => {
      __resetMermaidLoaderForTests()
      const bundledMermaid = await import('mermaid')
      await loadMermaid({ importer: async () => bundledMermaid, retries: 0 })
      return {}
    },
  ],
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Idea to Ship',
        mermaidCode: SAMPLE_MERMAID_WIDE,
        fullscreenMode: true,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderMermaidViewer(args),
  play: async () => {
    const canvas = within(document.body)
    const toolbar = await canvas.findByRole('toolbar', { name: 'Mermaid zoom controls' })
    await expect(toolbar).toBeVisible()
    await expect(toolbar.closest('.viewer-header-zoom')).not.toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Reset view' })).toBeNull()
    await expect(canvas.getByRole('button', { name: 'Zoom out' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Zoom in' })).toBeVisible()
  },
}

/** Scale of the svg-pan-zoom viewport group, read from its transform attribute. */
function panZoomScale(): number | null {
  const group = document.querySelector('.diagram-viewport .svg-pan-zoom_viewport')
  const match = /matrix\(\s*([-\d.e]+)/.exec(group?.getAttribute('transform') ?? '')
  return match ? Number(match[1]) : null
}

/**
 * The Fullscreen dialog can lose its width for a moment while Confluence resizes
 * it. svg-pan-zoom then fits the diagram at scale 0, and every later zoom inverts
 * that singular matrix: "Failed to execute 'inverse' on 'SVGMatrix'", and the
 * canvas stays blank after the width comes back. The diagram must come back.
 */
export const MermaidFullscreenZeroWidthResize: Story = {
  name: 'Fullscreen — Mermaid survives a zero-width resize',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: MermaidFullscreenPanZoom.decorators,
  render: (args: Args) => renderMermaidViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await canvas.findByRole('toolbar', { name: 'Mermaid zoom controls' })
    await waitFor(() => expect(panZoomScale()).toBeGreaterThan(0))

    const errors: string[] = []
    const onError = (event: ErrorEvent) => {
      errors.push(event.message)
      event.preventDefault()
    }
    window.addEventListener('error', onError)
    const nextFrames = () => new Promise((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    })
    try {
      const viewport = document.querySelector<HTMLElement>('.diagram-viewport')
      if (!viewport) throw new Error('diagram viewport not rendered')
      viewport.style.width = '0px'
      await nextFrames()
      await nextFrames()
      // A zoom while the box has no width (wheel, toolbar) must not throw either.
      await userEvent.click(canvas.getByRole('button', { name: 'Zoom in' }))
      viewport.style.removeProperty('width')
      await nextFrames()
      await nextFrames()
      await expect(errors).toEqual([])
      await waitFor(() => expect(panZoomScale()).toBeGreaterThan(0))
    } finally {
      window.removeEventListener('error', onError)
    }
  },
}

/**
 * Fullscreen while the Lite site-policy notice applies (the server said the
 * watermark applies). Fullscreen shows the watermark only: the notice strip
 * stays on the inline macro, where the reader saw it before opening Fullscreen.
 * Counts are invented.
 */
export const MermaidFullscreenLicenseNotice: Story = {
  name: 'Fullscreen — Mermaid under the Lite license notice (watermark only)',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Idea to Ship',
        mermaidCode: SAMPLE_MERMAID_WIDE,
        fullscreenMode: true,
      })
      ;(useCustomerSuccessService as any).__resetForTests()
      stubResponses.remote.push({
        match: '/api/space-status',
        body: {
          isPaid: false,
          decisionKnown: true,
          enforcement: {
            stage: 'watermark', count: 59228, limit: 100,
            effects: { datedBanner: true, watermark: true, blockCreate: false, requestEdit: false },
          },
        },
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderMermaidViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await canvas.findByTestId('license-watermark', {}, { timeout: 15000 })
    await expect(canvas.queryByTestId('license-notice-strip')).toBeNull()
  },
}

/** Synthetic prepared artifact using the same stored Mermaid source as Original. */
export const MermaidFullscreenMagic: Story = {
  name: 'Fullscreen — Refined layout',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Input to Result',
        mermaidCode: 'graph LR\n  A[Input]-->B[Result]',
        fullscreenMode: true,
      })
      ;(store.state as any).diagram.magic = {
        sourceHash: 'e61cfef2fd3c5a53982b84c8dc2e615f6fb6c0286fb1a4b68748c1719837c8b5',
        rulesVersion: 'magic-v1',
        outcome: 'validated',
        svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 160" role="img" aria-label="Input leads to result">
          <style>.node { fill: #e0f2fe; stroke: #0369a1; stroke-width: 1; } .edge { stroke: #0369a1; stroke-width: 1.5; } .label { fill: #0f172a; font-family: Arial; font-size: 16px; font-weight: 400; text-anchor: middle; }</style>
          <defs><marker id="magic-arrow" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="8" refX="8" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z" fill="#0369a1"/></marker></defs>
          <rect class="node" x="40" y="48" rx="4" width="120" height="64"/><text class="label" x="100" y="85">Input</text>
          <path class="edge" d="M160 80L240 80" marker-end="url(#magic-arrow)"/>
          <rect class="node" x="240" y="48" rx="4" width="120" height="64"/><text class="label" x="300" y="85">Result</text>
        </svg>`,
      }
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderMermaidViewer(args),
  play: async () => {
    const canvas = within(document.body)
    const magic = await canvas.findByTestId('magic-toggle')
    if (magic.getAttribute('aria-pressed') !== 'true') await userEvent.click(magic)
    await waitFor(() => expect(magic).toHaveAttribute('aria-pressed', 'true'))
    await waitFor(() => expect(magic).toHaveAttribute('aria-busy', 'false'))
    await expect(canvas.getByRole('img', { name: 'Input leads to result' })).toBeVisible()
    await userEvent.click(canvas.getByTestId('original-toggle'))
    await expect(magic).toHaveAttribute('aria-pressed', 'false')
    await expect(magic).toHaveAttribute('title', 'Layout refined with AI.')
  },
}

/** The literal validated SVG from the local Pi producer, paired with its exact source bytes. */
export const MermaidFullscreenPiProducedMagic: Story = {
  name: 'Fullscreen — Pi-produced refined layout',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Start to Finish',
        mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE,
        fullscreenMode: true,
      })
      ;(store.state as any).diagram.magic = PI_MAGIC_SYNTHETIC_ARTIFACT
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderMermaidViewer(args),
  play: async () => {
    const canvas = within(document.body)
    const magic = await canvas.findByTestId('magic-toggle')
    await expect(magic).toBeEnabled()
    if (magic.getAttribute('aria-pressed') !== 'true') await userEvent.click(magic)
    await waitFor(() => {
      const svg = document.querySelector('.screen-capture-content .diagram-viewport svg')
      if (!svg?.querySelector('marker#arrow') || !svg.textContent?.includes('Start') || !svg.textContent?.includes('Finish')) {
        throw new Error('Pi-produced SVG is not visible in the Magic viewport')
      }
    })
    await expect(magic).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(magic).toHaveAttribute('aria-busy', 'false'))
    await userEvent.click(canvas.getByTestId('original-toggle'))
    await expect(magic).toHaveAttribute('aria-pressed', 'false')
    await expect(magic).toHaveAttribute('title', 'Layout refined with AI.')
    await expect(document.querySelector('.screen-capture-content .diagram-viewport marker#arrow')).toBeNull()
    await expect((store.state as any).diagram.mermaidCode).toBe(PI_MAGIC_SYNTHETIC_SOURCE)

    // The artifact stays attached as a saved body would, but source edits make it stale.
    store.commit('updateMermaidCode', PI_MAGIC_SYNTHETIC_SOURCE + ' ')
    await waitFor(() => expect(canvas.queryByTestId('magic-toggle')).toBeNull())
    await expect(canvas.queryByTestId('original-toggle')).toBeNull()
    await expect(document.querySelector('.screen-capture-content .diagram-viewport marker#arrow')).toBeNull()
  },
}

/** Browser-visible producer artifact without an automated transition, for manual visual review. */
export const MermaidFullscreenPiProducedMagicDisplay: Story = {
  name: 'Fullscreen — Pi-produced refined layout display',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Start to Finish',
        mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE,
        fullscreenMode: true,
        accountId: 'storybook-layout-demo-user',
      })
      ;(store.state as any).diagram.magic = PI_MAGIC_SYNTHETIC_ARTIFACT
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderMermaidViewer(args),
}

/** Same saved diagram under another Forge account; only the local choice differs. */
export const MermaidFullscreenPiProducedMagicOtherUser: Story = {
  name: 'Fullscreen — Refined layout for another user',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Mermaid, title: 'Start to Finish',
      mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE, fullscreenMode: true, accountId: 'storybook-user-b' })
    ;(store.state as any).diagram.magic = PI_MAGIC_SYNTHETIC_ARTIFACT
    return { template: '<story />' }
  }],
  render: (args: Args) => renderMermaidViewer(args),
}

/** A newer producer generation for the same exact Mermaid source. */
export const MermaidFullscreenPiProducedMagicNewGeneration: Story = {
  name: 'Fullscreen — regenerated refined layout',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Mermaid, title: 'Start to Finish',
      mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE, fullscreenMode: true })
    ;(store.state as any).diagram.magic = {
      ...PI_MAGIC_SYNTHETIC_ARTIFACT,
      generatedAt: '2026-10-02T00:00:00.000Z',
    }
    return { template: '<story />' }
  }],
  render: (args: Args) => renderMermaidViewer(args),
}

/** An edited source leaves the prepared artifact stale and opens Original. */
export const MermaidFullscreenPiProducedMagicStale: Story = {
  name: 'Fullscreen — stale refined layout opens Original',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Mermaid, title: 'Start to Finish',
      mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE + ' ', fullscreenMode: true })
    ;(store.state as any).diagram.magic = PI_MAGIC_SYNTHETIC_ARTIFACT
    return { template: '<story />' }
  }],
  render: (args: Args) => renderMermaidViewer(args),
}

/** Normal Confluence page viewer with the same two-button viewport controls. */
export const MermaidInlinePanZoom: Story = {
  name: 'Normal view — Mermaid pan and zoom',
  loaders: [
    async () => {
      __resetMermaidLoaderForTests()
      const bundledMermaid = await import('mermaid')
      await loadMermaid({ importer: async () => bundledMermaid, retries: 0 })
      return {}
    },
  ],
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Alice Greets John',
        mermaidCode: SAMPLE_MERMAID_EDITOR_SEQUENCE,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderMermaidViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('button', { name: 'Zoom out' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Zoom in' })).toBeVisible()
    const viewport = document.querySelector<HTMLElement>('.diagram-viewport')
    await waitFor(() => expect(viewport?.getBoundingClientRect().height).toBeGreaterThan(300))
  },
}

/** Mermaid's editor preview surface, without the read-only viewer chrome. */
export const MermaidEditorPanZoom: Story = {
  name: 'Editor preview — Mermaid pan and zoom',
  parameters: { layout: 'fullscreen' },
  loaders: [
    async () => {
      __resetMermaidLoaderForTests()
      const bundledMermaid = await import('mermaid')
      await loadMermaid({ importer: async () => bundledMermaid, retries: 0 })
      return {}
    },
  ],
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Alice Greets John',
        mermaidCode: SAMPLE_MERMAID_EDITOR_SEQUENCE,
        displayMode: false,
      })
      return { template: '<story />' }
    },
  ],
  render: () => renderMermaidEditorPreview(),
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('button', { name: 'Zoom out' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Zoom in' })).toBeVisible()
    const viewport = document.querySelector<HTMLElement>('.diagram-viewport')
    await waitFor(() => expect(viewport?.getBoundingClientRect().height).toBeGreaterThan(300))
  },
}

// ---------------------------------------------------------------------------
// 4. GraphType — non-text-DSL diagram: no Source
// ---------------------------------------------------------------------------

/**
 * A Graph (DrawIO) diagram. View Source is text-DSL-only (showViewSource) so
 * it is absent; Edit, Connect MCP and Fullscreen stay present.
 */
export const GraphType: Story = {
  name: 'Graph diagram — no View Source',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Graph, title: 'Deployment topology' })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Graph (DrawIO) preview'),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await expect(canvas.getByRole('button', { name: 'Edit' })).toBeEnabled()
    await expect(canvas.queryByTestId('view-source-btn')).toBeNull()
    await expect(await canvas.findByTestId('connect-mcp-btn')).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Fullscreen' })).toBeVisible()
  },
}

/**
 * Connect MCP on every diagram type. The headless MCP tools read and update
 * every stored type, so the button is not limited to the text DSLs: a Graph,
 * OpenAPI, AsyncAPI or Markdown macro shows it too.
 */
function connectMcpStory(diagramType: DiagramType, title: string, label: string): Story {
  return {
    name: `Connect MCP — ${label}`,
    decorators: [
      () => {
        configureStory({ diagramType, title })
        return { template: '<story />' }
      },
    ],
    render: (args: Args) => renderViewer(args, `${label} preview`),
    play: async () => {
      await revealHeader()
      const canvas = within(document.body)
      await expect(await canvas.findByTestId('connect-mcp-btn')).toBeVisible()
      await expect(canvas.getByRole('button', { name: 'Connect MCP' })).toBeEnabled()
    },
  }
}

export const ConnectMcpGraph = connectMcpStory(DiagramType.Graph, 'Deployment topology', 'Graph diagram')
export const ConnectMcpOpenApi = connectMcpStory(DiagramType.OpenApi, 'Payments API', 'OpenAPI spec')
export const ConnectMcpAsyncApi = connectMcpStory(DiagramType.AsyncApi, 'Order events', 'AsyncAPI spec')
export const ConnectMcpMarkdown = connectMcpStory(DiagramType.Markdown, 'Release notes', 'Markdown document')

/**
 * The Connect MCP button at rest — no hover. Labelled "Use with AI" for
 * everyone since the 2026-11 button test ended (2026-12-12); visible at rest
 * for someone who can edit the page, hidden until hover for a reader.
 */
function connectMcpAtRestStory(canEdit: boolean, name: string): Story {
  return {
    name,
    decorators: [
      () => {
        configureStory({ diagramType: DiagramType.Mermaid, title: 'Login flow', mermaidCode: SAMPLE_MERMAID })
        try {
          // The pin's permission answer is cached per page and account; start fresh.
          for (const key of Object.keys(localStorage)) if (key.startsWith('zenuml.canEditPage')) localStorage.removeItem(key)
        } catch { /* storage blocked */ }
        // The pin asks Confluence whether this person can edit the page.
        stubResponses.confluence.push({ match: '/permission/check', body: { hasPermission: canEdit } })
        return { template: '<story />' }
      },
    ],
    render: (args: Args) => renderViewer(args, 'Mermaid diagram preview'),
    play: async () => {
      const canvas = within(document.body)
      const btn = await canvas.findByTestId('connect-mcp-btn')
      await expect(btn).not.toHaveAttribute('data-mcp-variant')
      await expect(btn).toHaveTextContent('Use with AI')
      await waitFor(() => expect(getComputedStyle(btn).opacity).toBe(canEdit ? '1' : '0'))
    },
  }
}

export const ConnectMcpEditorAtRest = connectMcpAtRestStory(true, 'Connect MCP — "Use with AI", editor at rest')
export const ConnectMcpReaderAtRest = connectMcpAtRestStory(false, 'Connect MCP — "Use with AI", reader at rest')

// ---------------------------------------------------------------------------
// Page edit permission — Edit follows Confluence's answer for the page
// ---------------------------------------------------------------------------

/**
 * Edit is offered only to someone who can edit the page (canEdit.ts). A "no"
 * removes it from the row and from More; a failed check keeps it, so a real
 * editor never loses Edit to a network error. Each story uses its own
 * account, because the answer is cached per page and account.
 */
function pageEditPermissionStory(name: string, accountId: string, answer: { status?: number; body: any }, editShown: boolean): Story {
  return {
    name,
    decorators: [
      () => {
        configureStory({ diagramType: DiagramType.Sequence, title: 'Login flow', code: SAMPLE_SEQUENCE, accountId })
        try {
          for (const key of Object.keys(localStorage)) if (key.startsWith('zenuml.canEditPage')) localStorage.removeItem(key)
        } catch { /* storage blocked */ }
        stubResponses.confluence.push({ match: '/permission/check', ...answer })
        return { template: '<story />' }
      },
    ],
    render: (args: Args) => renderViewer(args, 'Sequence diagram preview'),
    play: async () => {
      await revealHeader()
      const canvas = within(document.body)
      await canvas.findByRole('button', { name: 'Fullscreen' })
      // Give the permission answer time to land before asserting either way.
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (editShown) await expect(canvas.getByRole('button', { name: 'Edit' })).toBeInTheDocument()
      else await expect(canvas.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
    },
  }
}

export const PageEditPermissionEditor = pageEditPermissionStory(
  'Page edit permission — can edit the page: Edit shown', 'storybook-page-editor', { body: { hasPermission: true } }, true)
export const PageEditPermissionReader = pageEditPermissionStory(
  'Page edit permission — cannot edit the page: no Edit', 'storybook-page-reader', { body: { hasPermission: false } }, false)
export const PageEditPermissionCheckFailed = pageEditPermissionStory(
  'Page edit permission — check failed: Edit shown', 'storybook-page-check-failed', { status: 503, body: {} }, true)

/**
 * Every page load asks once, also with a "yes" cached from an earlier load:
 * the cached "yes" shows Edit at once, then this load's "no" removes it.
 */
export const PageEditPermissionCachedYesThenNo: Story = {
  name: 'Page edit permission — cached "yes", fresh "no": Edit shown, then removed',
  decorators: [
    () => {
      const accountId = 'storybook-page-revoked'
      configureStory({ diagramType: DiagramType.Sequence, title: 'Login flow', code: SAMPLE_SEQUENCE, accountId })
      try {
        for (const key of Object.keys(localStorage)) if (key.startsWith('zenuml.canEditPage')) localStorage.removeItem(key)
        // A "yes" cached by an earlier page load (load: 0 is not this load).
        localStorage.setItem(`zenuml.canEditPage:storybook-page:${accountId}`, JSON.stringify({ v: 'yes', at: Date.now() - 60_000, load: 0 }))
      } catch { /* storage blocked */ }
      stubResponses.confluence.push({ match: '/permission/check', body: { hasPermission: false }, delayMs: 1_200 })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Sequence diagram preview'),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await expect(await canvas.findByRole('button', { name: 'Edit' })).toBeInTheDocument()
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument(), { timeout: 4_000 })
  },
}

/**
 * A slow check and nothing cached: after the 1.5 s hold Edit is shown, but a
 * click while the answer is pending waits for it. Here the answer is "no", so
 * the editor does not open and Edit is removed.
 */
export const PageEditPermissionPendingClickReader: Story = {
  name: 'Page edit permission — slow check, click waits: "no" removes Edit',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Sequence, title: 'Login flow', code: SAMPLE_SEQUENCE, accountId: 'storybook-page-slow-reader' })
      try {
        for (const key of Object.keys(localStorage)) if (key.startsWith('zenuml.canEditPage')) localStorage.removeItem(key)
      } catch { /* storage blocked */ }
      stubResponses.confluence.push({ match: '/permission/check', body: { hasPermission: false }, delayMs: 4_000 })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Sequence diagram preview'),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    const edit = await canvas.findByRole('button', { name: 'Edit' }, { timeout: 3_000 })
    await userEvent.click(edit)
    await waitFor(() => expect(canvas.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument(), { timeout: 6_000 })
  },
}

// ---------------------------------------------------------------------------
// 5. RecoveredReadOnly — orphan-recovered diagram
// ---------------------------------------------------------------------------

/**
 * diagram.recoveredFromOrphan = true (ZEN-1170 Defect 2b): an icon-only
 * recovered chip (tooltip, IMPACT-MAP F41) appears next to the title, the recovery banner explains how to save
 * changes, and Edit is disabled (title carries the steer-to-page-editor copy).
 */
export const RecoveredReadOnly: Story = {
  name: 'Recovered from backup — recovered icon and banner',
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Sequence,
        title: 'Login flow',
        code: SAMPLE_SEQUENCE,
        recoveredFromOrphan: true,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await expect(canvas.getByRole('status', { name: 'Recovered copy. Save it from the page editor.' })).toBeVisible()
    await expect(await canvas.findByTestId('recovered-banner')).toHaveTextContent('Recovered from backup.')
    const editBtn = canvas.getByRole('button', { name: 'Edit' })
    await expect(editBtn).toBeDisabled()
    await expect(editBtn).toHaveAttribute(
      'title',
      'Recovered copy. Save it from the page editor.',
    )
  },
}

// ---------------------------------------------------------------------------
// 6. Embedded — EMBED chip
// ---------------------------------------------------------------------------

/**
 * Rendered from an embed macro (isEmbedded, driven by forgeContext.moduleKey
 * matching /embed-macro/): the EMBED chip appears in the title area.
 */
export const Embedded: Story = {
  name: 'Embedded — EMBED chip',
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Login flow (embedded)',
        mermaidCode: SAMPLE_MERMAID,
        moduleKey: 'zenuml-embed-macro',
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await expect(canvas.getByText('EMBED')).toBeVisible()
  },
}

// ---------------------------------------------------------------------------
// 7. View Source panel — inline vs fullscreen (fix/viewsource-fullscreen-fit)
// ---------------------------------------------------------------------------

/**
 * Inline surface: the panel opens as a ~300px right-hand sheet inside the macro
 * frame (no --fullscreen class). The slot is given a matching height so the
 * sheet's last lines are not clipped by a frame sized to the placeholder.
 */
export const SourcePanelInline: Story = {
  name: 'Source panel — inline',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Mermaid, title: 'Login flow', mermaidCode: SAMPLE_MERMAID })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Mermaid diagram preview', 300),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await userEvent.click(await canvas.findByTestId('view-source-btn'))
    await waitFor(() => {
      const panel = document.querySelector('.view-source-panel')
      if (!panel) throw new Error('panel not open')
      if (panel.classList.contains('view-source-panel--fullscreen')) {
        throw new Error('inline surface must not get the fullscreen class')
      }
    })
  },
}

/** Fullscreen surface: the panel is viewport-anchored and widened to min(560px, 45vw). */
export const SourcePanelFullscreen: Story = {
  name: 'Source panel — fullscreen',
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Login flow',
        mermaidCode: SAMPLE_MERMAID,
        fullscreenMode: true,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args, 'Mermaid diagram preview', 300),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await userEvent.click(await canvas.findByTestId('view-source-btn'))
    await waitFor(() => {
      const panel = document.querySelector('.view-source-panel')
      if (!panel || !panel.classList.contains('view-source-panel--fullscreen')) {
        throw new Error('fullscreen surface must get the fullscreen class')
      }
    })
  },
}

// P4 — OpenAPI View Source. The panel shows the stored spec text unchanged
// (YAML stays YAML). The real OpenApiViewer renders Swagger UI under it.
const SAMPLE_OPENAPI = `openapi: 3.0.0
info:
  title: Payments API
  version: 1.0.0
paths:
  /payments:
    get:
      summary: List payments
      responses:
        '200':
          description: OK
    post:
      summary: Create a payment
      responses:
        '201':
          description: Created
`

// About 13,000 lines: the largest spec size the P4 design calls out. No
// truncation; the panel scrolls and Copy takes the full text.
function largeOpenApiSpec(pathCount: number): string {
  const lines = ['openapi: 3.0.0', 'info:', '  title: Large API', '  version: 1.0.0', 'paths:']
  for (let i = 0; i < pathCount; i++) {
    lines.push(
      `  /resource-${i}:`,
      '    get:',
      `      summary: Read resource ${i}`,
      '      responses:',
      "        '200':",
      '          description: OK',
    )
  }
  return lines.join('\n') + '\n'
}

function renderOpenApiViewer() {
  return {
    components: { OpenApiViewer },
    template: '<OpenApiViewer />',
  }
}

function openApiSourceStory(name: string, code: string, fullscreenMode: boolean, expectedLines: number): Story {
  return {
    name,
    decorators: [
      () => {
        configureStory({ diagramType: DiagramType.OpenApi, title: 'Payments API', code, fullscreenMode })
        return { template: '<story />' }
      },
    ],
    render: () => renderOpenApiViewer(),
    play: async () => {
      // Swagger UI loads and lays out after mount, and the header re-stages
      // when the frame width settles. Revealing the header before that races it.
      await waitFor(() => {
        if (!document.querySelector('#swagger-ui .info')) throw new Error('Swagger UI not rendered yet')
      }, { timeout: 15000 })
      await revealHeader()
      const canvas = within(document.body)
      await userEvent.click(await canvas.findByTestId('view-source-btn'))
      const panel = await canvas.findByTestId('view-source-panel')
      await expect(within(panel).getByText('Diagram source · OpenAPI')).toBeVisible()
      await expect(within(panel).getByTestId('view-source-code').textContent).toBe(code)
      await expect(within(panel).getByTestId('view-source-meta')).toHaveTextContent(`${expectedLines} lines`)
    },
  }
}

export const SourcePanelOpenApi = openApiSourceStory(
  'Source panel — OpenAPI (inline)', SAMPLE_OPENAPI, false, SAMPLE_OPENAPI.trimEnd().split('\n').length,
)
export const SourcePanelOpenApiFullscreen = openApiSourceStory(
  'Source panel — OpenAPI (fullscreen)', SAMPLE_OPENAPI, true, SAMPLE_OPENAPI.trimEnd().split('\n').length,
)
const LARGE_OPENAPI = largeOpenApiSpec(2166)

// Inline, Swagger UI makes the macro as tall as its endpoint list. The panel
// must stay a bounded sheet at the top, so its header, Close and Copy stay
// in reach instead of sitting at the bottom of a page-long macro.
export const SourcePanelOpenApiLargeInline: Story = {
  ...openApiSourceStory('Source panel — OpenAPI, 13,001-line spec (inline)', LARGE_OPENAPI, false,
    LARGE_OPENAPI.trimEnd().split('\n').length),
  play: async (context) => {
    await openApiSourceStory('', LARGE_OPENAPI, false, LARGE_OPENAPI.trimEnd().split('\n').length).play!(context)
    const panel = document.querySelector<HTMLElement>('[data-testid="view-source-panel"]')!
    const frame = document.querySelector<HTMLElement>('.viewer-frame')!
    const panelHeight = panel.getBoundingClientRect().height
    if (frame.getBoundingClientRect().height < 2000) throw new Error('fixture must make the macro taller than the panel cap')
    if (panelHeight > 560) throw new Error(`inline panel is ${Math.round(panelHeight)}px tall; expected at most 560px`)
  },
}
export const SourcePanelOpenApiLarge = openApiSourceStory(
  'Source panel — OpenAPI, 13,001-line spec (fullscreen)', LARGE_OPENAPI, true, LARGE_OPENAPI.trimEnd().split('\n').length,
)

/** Export entry keeps the natural inline Sequence card in its fullscreen host. */
export const ExportEntrySequenceFraming: Story = {
  name: 'Export entry — Sequence keeps inline card width',
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Sequence,
        title: 'Login flow',
        code: SAMPLE_SEQUENCE,
        fullscreenMode: true,
        exportEntryMode: true,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderSequenceViewer(args),
  play: async () => {
    const capture = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('.viewer-frame--export-entry .screen-capture-content')
      if (!node) throw new Error('export-entry capture node not mounted')
      return node
    })
    await expect(capture).toBeVisible()
    const frame = document.querySelector<HTMLElement>('.viewer-frame--export-entry')
    if (!frame) throw new Error('export-entry frame not mounted')
    // Real browser layout assertion: export-entry must not stretch the card to
    // the fullscreen column. Keep a generous ratio for font/viewport variance.
    if (capture.getBoundingClientRect().width >= frame.getBoundingClientRect().width * 0.9) {
      throw new Error('Sequence export-entry capture unexpectedly fills the fullscreen frame')
    }
  },
}

// ---------------------------------------------------------------------------
// 9. Load-failed recovery panel — retryable vs terminal
// ---------------------------------------------------------------------------
// store.state.viewerLoadState isn't part of the `diagram` object setupStore()
// configures, so it's set directly here after configureStory() runs.

export const LoadFailedWithSource: Story = {
  name: 'Load failed — 404 with a source id',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Mermaid, title: 'Login flow' })
      store.state.viewerLoadState = 'failed_with_source'
      store.state.loadError = { httpStatus: 404, directFetchStatus: 'not_found' }
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByText("This diagram isn't available")).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Try again' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Contact support' })).toBeVisible()
  },
}

export const LoadFailedWithoutSource: Story = {
  name: 'Load failed — terminal (no source id)',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Mermaid, title: 'Login flow' })
      store.state.viewerLoadState = 'failed_without_source'
      store.state.loadError = null
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByText(/may be stored on another page or site/)).toBeVisible()
    await expect(canvas.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: 'Contact support' })).toBeVisible()
  },
}

/**
 * The request is overridden and the real loader and classifier run on the
 * answer, so each story shows what that Confluence response produces.
 */
function loadFailedStory(name: string, accountId: string, respond: () => unknown, expected: string, retry: boolean): Story {
  return {
    name,
    loaders: [
      async () => {
        configureStory({ diagramType: DiagramType.Mermaid, title: 'Login flow', accountId })
        const apWrapper = globals.apWrapper as any
        const request = apWrapper.request
        apWrapper.request = async () => respond()
        try {
          const loaded = await apWrapper.loadCustomContentWithOrphanRecovery(undefined, '425987')
          const outcome = classifyViewerLoadOutcome({
            customContentId: '425987',
            loadError: mapCustomContentLoadError(loaded),
            macroKind: 'mermaid',
          })
          setViewerLoadState(outcome.state, outcome.loadError)
        } finally {
          apWrapper.request = request
        }
        return {}
      },
    ],
    render: (args: Args) => renderViewer(args),
    play: async () => {
      const canvas = within(document.body)
      await waitFor(() => expect(document.querySelector('.viewer-lf-body')?.textContent).toContain(expected))
      await expect(canvas.queryByRole('button', { name: 'Try again' }) !== null).toBe(retry)
    },
  }
}

const notFound = () => ({ errors: [{ status: 404, code: 'NOT_FOUND' }] })

export const LoadFailedNotFound = loadFailedStory(
  'Load failed — 404, signed in', 'storybook-user', notFound,
  'Ask the author of this page to check it.', true)
export const LoadFailedNotFoundAnonymous = loadFailedStory(
  'Load failed — 404, not logged in', '', notFound,
  'Log in to Confluence, then open this page again.', true)
export const LoadFailedRateLimited = loadFailedStory(
  'Load failed — 429 rate limited', 'storybook-user', () => ({ errors: [{ status: 429, code: 'TOO_MANY_REQUESTS' }] }),
  'just now', true)
export const LoadFailedNetworkError = loadFailedStory(
  'Load failed — network error', 'storybook-user', () => { throw new TypeError('Failed to fetch') },
  'just now', true)

/**
 * A macro placed by pasting a typed deeplink (byline paste-to-place) has no
 * `extension.config.customContentId`; its id lives only in the autoConvert
 * link. The state here is NOT forced — it comes from the real
 * classifyViewerLoadOutcome, so this story shows "Try again" only when the
 * classifier resolves the pasted link's id. Before the fix it classified as
 * `failed_without_source` and the retry button was hidden.
 */
const PASTED_CLOUD_ID = '0f1e2d3c-4b5a-6978-8a9b-0c1d2e3f4a5b'
export const LoadFailedPastedDeeplink: Story = {
  name: 'Load failed — pasted deeplink macro (no config id) is retryable',
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Mermaid, title: 'Login flow' })
      const ctx = forgeGlobal.forgeContext as any
      ctx.cloudId = PASTED_CLOUD_ID
      ctx.extension.config = {}
      ctx.extension.autoConvertLink = `https://confluence.zenuml.com/d/mermaid/${PASTED_CLOUD_ID}/425987`
      const outcome = classifyViewerLoadOutcome({
        doc: undefined,
        loadError: { httpStatus: 404, directFetchStatus: 'not_found' },
        macroKind: 'mermaid',
      })
      setViewerLoadState(outcome.state, outcome.loadError)
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await expect(store.state.viewerLoadState).toBe('failed_with_source')
    await expect(await canvas.findByText("This diagram isn't available")).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

// ---------------------------------------------------------------------------
// Fullscreen surface — mounted through DiagramPortal, as the Forge modal does
// ---------------------------------------------------------------------------

/**
 * The fullscreen viewer for a ZenUML sequence diagram, entered the production
 * way: forgeIndex.ts mounts DiagramPortal with autoResize=false inside a modal
 * whose macroMode is 'fullscreen'. The chrome differs from the inline surface —
 * a diagram-type chip replaces the hover-revealed row's Edit and Fullscreen
 * buttons — so mounting GenericViewer directly would not show it.
 */
/** The page viewer: Sequence fits to width and zooms, like the other types. */
export const ZenUmlInlinePanZoom: Story = {
  name: 'Normal view — ZenUML sequence pan and zoom',
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Sequence,
        title: 'Login flow',
        code: SAMPLE_SEQUENCE,
      })
      return { template: '<story />' }
    },
  ],
  render: () => renderZenUmlInlineViewer(),
  play: async () => {
    const canvas = within(document.body)
    const toolbar = await canvas.findByRole('toolbar', { name: 'Sequence zoom controls' }, { timeout: 15000 })
    await expect(toolbar).toBeVisible()
    await expect(toolbar.closest('.viewer-header-zoom')).not.toBeNull()
  },
}

export const ZenUmlFullscreen: Story = {
  name: 'Fullscreen — ZenUML sequence via DiagramPortal',
  parameters: { layout: 'fullscreen' },
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Sequence,
        title: 'Login flow',
        code: SAMPLE_SEQUENCE,
        fullscreenMode: true,
      })
      return { template: '<story />' }
    },
  ],
  render: () => renderZenUmlFullscreenViewer(),
  play: async () => {
    await waitFor(
      () => {
        if (!document.querySelector('.zenuml')) {
          throw new Error('ZenUML sequence diagram not rendered')
        }
      },
      { timeout: 15000 },
    )
    const canvas = within(document.body)
    await expect(canvas.queryByTestId('viewer-type-chip')).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Fullscreen' })).not.toBeInTheDocument()
    await expect(canvas.queryByRole('button', { name: 'Edit' })).not.toBeInTheDocument()
  },
}


/** Starts without body.magic: the authenticated delivery seam returns persisted work. */
export const MermaidFullscreenMagicWriteback: Story = {
  name: 'Fullscreen — reviewed Magic delivered automatically',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Mermaid, title: 'Start to Finish',
      mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE, fullscreenMode: true, id: '123456',
      accountId: 'storybook-writeback-user' })
    stubResponses.remote.push({ match: '/magic-writeback', body: { outcome: 'written', artifact: PI_MAGIC_SYNTHETIC_ARTIFACT } })
    return { template: '<story />' }
  }],
  render: (args: Args) => renderMermaidViewer(args),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement)
    const magic = await canvas.findByTestId('magic-toggle')
    await waitFor(() => expect(magic).toHaveAttribute('aria-pressed', 'true'))
    await expect(canvas.getByTestId('magic-disclosure')).toBeVisible()
  },
}

export const MermaidFullscreenMagicWritebackMiss: Story = {
  name: 'Fullscreen — empty Magic queue keeps Original',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Mermaid, title: 'Start to Finish',
      mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE, fullscreenMode: true, id: '123456' })
    stubResponses.remote.push({ match: '/magic-writeback', body: { outcome: 'miss' } })
    return { template: '<story />' }
  }],
  render: (args: Args) => renderMermaidViewer(args),
  play: async ({ canvasElement }: { canvasElement: HTMLElement }) => {
    const canvas = within(canvasElement)
    await waitFor(() => expect(canvasElement.querySelector('.mermaid-diagram svg')).not.toBeNull())
    await expect(canvas.queryByTestId('magic-toggle')).toBeNull()
  },
}

// ---------------------------------------------------------------------------
// Staged header (Claude Design prototype "viewer-header-prototype", 2026-10)
// ---------------------------------------------------------------------------
// The prototype's three macros at the four column widths it was designed
// for. Pick `columnWidth` in Controls (or ?args=columnWidth:560) to watch the
// header collapse: S0 all labels, S1 Edit + Refined (+ Connect MCP) icon-only, S2 Fullscreen
// icon-only, S3 Source + Connect MCP into More. data-stage on .viewer-frame
// shows the stage picked. The Graph fixture has no source, so stops at S2.

const STAGED_COLUMN_ARG_TYPES = {
  columnWidth: { control: 'select', options: [199, 210, 221, 240, 260, 280, 300, 315, 323, 340, 355, 380, 414, 440, 474, 508, 560, 680, 760, 1000] },
}

/** GenericViewer inside a fixed-width page column, the way Confluence lays out a macro. */
function renderStagedColumn(args: Args, slot: string, components: Record<string, unknown> = {}, extraSetup: Record<string, unknown> = {}) {
  const { columnWidth = 760, ...viewerArgs } = args
  return {
    components: { GenericViewer, Mermaid, GraphPageNav, ...components },
    setup() {
      const width = typeof columnWidth === 'number' ? `${columnWidth}px` : String(columnWidth)
      return { viewerArgs, width, ...extraSetup }
    },
    data: () => ({ page: 0 }),
    template: `
      <div :style="{ width }">
        <GenericViewer v-bind="viewerArgs">${slot}</GenericViewer>
      </div>
    `,
  }
}

const STAGED_PLACEHOLDER = (label: string) =>
  `<div style="padding: 64px 24px; text-align: center; color: #6B7280; font-size: 13px;">${label}</div>`

/** Long Mermaid title, source, and a valid refined layout (shown by default). */
export const StagedHeaderMermaidLongTitle: Story = {
  name: 'Staged header — Mermaid, long title, Refined',
  args: { columnWidth: 760, wide: true },
  argTypes: STAGED_COLUMN_ARG_TYPES,
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Checkout service: order placement with payment retry and inventory compensation',
        mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE,
      })
      ;(store.state as any).diagram.magic = PI_MAGIC_SYNTHETIC_ARTIFACT
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderStagedColumn(args, '<Mermaid />'),
  play: async () => {
    const canvas = within(document.body)
    const refined = await canvas.findByTestId('magic-toggle')
    await waitFor(() => expect(refined).toHaveAttribute('aria-pressed', 'true'))
    await expect(await canvas.findByTestId('magic-layout-feedback')).toBeVisible()
  },
}

/** Short PlantUML title: every label fits at every column width. */
export const StagedHeaderPlantUmlShortTitle: Story = {
  name: 'Staged header — PlantUML, short title',
  args: { columnWidth: 760, wide: true },
  argTypes: STAGED_COLUMN_ARG_TYPES,
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.PlantUml, title: 'Auth token refresh', plantUmlCode: '@startuml\nA -> B\n@enduml' })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderStagedColumn(args, STAGED_PLACEHOLDER('PlantUML diagram preview')),
  play: async () => {
    await revealHeader()
    await waitFor(() => expect(document.querySelector('.viewer-frame')).toHaveAttribute('data-stage', '0'))
  },
}

/** 3-page Graph, long title, no source: page navigation in the header, max stage 2. */
export const StagedHeaderGraphPages: Story = {
  name: 'Staged header — Graph, 3 pages, long title',
  args: { columnWidth: 760, wide: true },
  argTypes: STAGED_COLUMN_ARG_TYPES,
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Graph, title: 'Payments platform regional deployment topology (EU-West, US-East, failover)' })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderStagedColumn(args, `
    ${STAGED_PLACEHOLDER('Graph (DrawIO) preview — page {{ page + 1 }}')}
    <template #header-nav><GraphPageNav :current-page="page" :page-count="3" @go="page = $event" /></template>
  `),
  play: async () => {
    const canvas = within(document.body)
    // Visible without hover.
    await expect(await canvas.findByText('1 of 3')).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'Next page' }))
    await expect(await canvas.findByText('2 of 3')).toBeVisible()
  },
}

/**
 * The rows the Round 4 user test measured on Lite staging (#1600, PR #1601):
 * zoom in the header, Connect MCP pinned at the right end ("Use with AI",
 * someone who can edit), no Refined. Used by the width sweep that compares
 * this branch with main.
 */
function stagingRowDecorator(options: Parameters<typeof configureStory>[0]) {
  return (_story: unknown, context: { args: Args }) => {
    configureStory(options)
    // Diagram comments (#1575): a commenter may comment but not edit the page,
    // so the page edit check (#1607) answers no and Edit is hidden.
    const canEdit = context.args.comments !== 'commenter'
    try {
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith('zenuml.mcpCanEditPage:') || key.startsWith('zenuml.canEditPage')) localStorage.removeItem(key)
      }
    } catch { /* storage blocked */ }
    stubResponses.confluence.push({ match: '/permission/check', body: { hasPermission: canEdit } })
    return { template: '<story />' }
  }
}

/** Diagram comments in the header (#1575, Figma 07.10): off (flag off, as main), editor or commenter. */
const COMMENTS_ARG_TYPES = { comments: { control: 'inline-radio', options: ['off', 'editor', 'commenter'] } }
const COMMENTS_COLUMN_ARG_TYPES = { columnWidth: { control: 'select', options: [99, 197, 261, 400, 760] }, ...COMMENTS_ARG_TYPES }
const commentsLoader = (macroType: Parameters<typeof startHeaderComments>[1]) =>
  async ({ args }: { args: Args }) => { await startHeaderComments(args.comments ?? 'off', macroType); return {} }

// The column width is a story arg, not a GenericViewer prop.
// Inline macros mount with :wide="true" (DiagramPortal autoResize, the Graph
// and OpenAPI viewers): a 100% frame that clips the row at the column.
const STAGING_ROW_ARGS = { args: { columnWidth: 760, wide: true }, argTypes: STAGED_COLUMN_ARG_TYPES } as unknown as Pick<Story, 'args' | 'argTypes'>

const STAGED_GRAPH_ZOOM = `<DiagramViewportToolbar macro-type="graph" label="Graph" />`

/** Sequence-like row: Mermaid with source and zoom, no Refined, a mid-length title. */
export const StagedHeaderSourceZoom: Story = {
  name: 'Staged header — source + zoom (staging row)',
  ...STAGING_ROW_ARGS,
  decorators: [stagingRowDecorator({ diagramType: DiagramType.Mermaid, title: 'Order service flow', mermaidCode: SAMPLE_MERMAID })],
  render: (args: Args) => renderStagedColumn(args, '<Mermaid />'),
}

/** Single-page Graph with zoom: no source, Connect MCP. */
export const StagedHeaderGraphZoom: Story = {
  name: 'Staged header — Graph, one page, zoom (staging row)',
  ...STAGING_ROW_ARGS,
  decorators: [stagingRowDecorator({ diagramType: DiagramType.Graph, title: 'Graph (edited copy)' })],
  render: (args: Args) => renderStagedColumn(args, `${STAGED_PLACEHOLDER('Graph (DrawIO) preview')}${STAGED_GRAPH_ZOOM}`, { DiagramViewportToolbar }),
}

/** Two-page Graph with zoom and no title: page navigation, zoom, Connect MCP. */
export const StagedHeaderGraphPagesZoom: Story = {
  name: 'Staged header — Graph, 2 pages, zoom (staging row)',
  ...STAGING_ROW_ARGS,
  decorators: [stagingRowDecorator({ diagramType: DiagramType.Graph, title: '' })],
  render: (args: Args) => renderStagedColumn(args, `
    ${STAGED_PLACEHOLDER('Graph (DrawIO) preview — page {{ page + 1 }}')}${STAGED_GRAPH_ZOOM}
    <template #header-nav><GraphPageNav :current-page="page" :page-count="2" @go="page = $event" /></template>
  `, { DiagramViewportToolbar }),
}

/**
 * Embed macro whose diagram is wider than the page column (#1600 redo): the
 * fit-content frame grows past the column, as the Lite staging embed page
 * "Order Service (Demonstration only)" does. The header fits the column, so
 * no control may leave the row.
 */
export const StagedHeaderEmbedWideContent: Story = {
  name: 'Staged header — embed, diagram wider than the column',
  ...STAGING_ROW_ARGS,
  args: { columnWidth: 760, wide: false } as Story['args'],
  decorators: [stagingRowDecorator({ diagramType: DiagramType.Sequence, title: 'Order Service (Demonstration only)', code: SAMPLE_SEQUENCE, moduleKey: 'zenuml-embed-macro' })],
  render: (args: Args) => renderStagedColumn(args, `<div style="width: 1100px; height: 160px; background: repeating-linear-gradient(90deg, #F9FAFB 0 40px, #F3F4F6 40px 80px);"></div>${STAGED_GRAPH_ZOOM}`, { DiagramViewportToolbar }),
}

/**
 * Embed macros in 2- and 3-column page layouts, one per diagram type (#1608
 * F1). The embed viewer mounts text diagrams (Sequence, Mermaid, PlantUML)
 * through DiagramPortal without autoResize: a fit-content frame that grows
 * with its diagram and its header row while the page scrolls sideways, so
 * every control main shows is reachable. Graph, OpenAPI and Markdown mount
 * wide: a 100% frame that clips the row at the column, as inline macros do.
 */
const EMBED_COLUMN_ARG_TYPES = {
  columnWidth: { control: 'select', options: [195, 221, 300, 355, 760] },
}
const EMBED_DIAGRAM = (width: number) =>
  `<div style="width: ${width}px; height: 160px; background: repeating-linear-gradient(90deg, #F9FAFB 0 40px, #F3F4F6 40px 80px);"></div>`
const EMBED_ZOOM = (type: string, label: string) => `<DiagramViewportToolbar macro-type="${type}" label="${label}" />`
function embedStory(name: string, options: Parameters<typeof configureStory>[0], wide: boolean, slot: string): Story {
  return {
    name,
    args: { columnWidth: 195, wide },
    argTypes: EMBED_COLUMN_ARG_TYPES,
    decorators: [stagingRowDecorator({ ...options, moduleKey: 'zenuml-embed-macro' })],
    render: (args: Args) => renderStagedColumn(args, slot, { DiagramViewportToolbar }),
  } as unknown as Story
}
export const StagedHeaderEmbedSequence = embedStory('Staged header — embed, Sequence (fit-content frame)',
  { diagramType: DiagramType.Sequence, title: 'Order Service (Demonstration only)', code: SAMPLE_SEQUENCE }, false,
  `${EMBED_DIAGRAM(464)}${EMBED_ZOOM('sequence', 'Sequence')}`)
export const StagedHeaderEmbedMermaid = embedStory('Staged header — embed, Mermaid (fit-content frame)',
  { diagramType: DiagramType.Mermaid, title: 'Order service flow', mermaidCode: SAMPLE_MERMAID }, false,
  `${EMBED_DIAGRAM(300)}${EMBED_ZOOM('mermaid', 'Mermaid')}`)
export const StagedHeaderEmbedPlantUml = embedStory('Staged header — embed, PlantUML (fit-content frame)',
  { diagramType: DiagramType.PlantUml, title: 'Auth token refresh', plantUmlCode: '@startuml\nA -> B\n@enduml' }, false,
  `${EMBED_DIAGRAM(420)}${EMBED_ZOOM('plantuml', 'PlantUML')}`)
export const StagedHeaderEmbedGraphPages = embedStory('Staged header — embed, Graph, 2 pages (100% frame)',
  { diagramType: DiagramType.Graph, title: '' }, true, `
    ${EMBED_DIAGRAM(160)}${EMBED_ZOOM('graph', 'Graph')}
    <template #header-nav><GraphPageNav :current-page="page" :page-count="2" @go="page = $event" /></template>
  `)
export const StagedHeaderEmbedOpenApi = embedStory('Staged header — embed, OpenAPI (100% frame)',
  { diagramType: DiagramType.OpenApi, title: 'Sample API', code: SAMPLE_OPENAPI }, true, EMBED_DIAGRAM(160))
export const StagedHeaderEmbedMarkdown = embedStory('Staged header — embed, Markdown (100% frame)',
  { diagramType: DiagramType.Markdown, title: 'Release notes', code: '# Release notes' }, true, EMBED_DIAGRAM(160))

/** Comment in the header (#1575): inline Graph with 2 pages, zoom and Connect MCP.
 *  On a narrow column Comment is the first control to move into More ("Comment (2)"). */
export const StagedHeaderCommentsInline: Story = {
  name: 'Staged header — comments, inline Graph, 2 pages',
  args: { columnWidth: 261, wide: true, comments: 'editor' },
  argTypes: COMMENTS_COLUMN_ARG_TYPES,
  loaders: [commentsLoader('graph')],
  decorators: [stagingRowDecorator({ diagramType: DiagramType.Graph, title: 'Checkout flow' })],
  render: (args: Args) => {
    const { comments: _comments, ...rest } = args
    return renderStagedColumn(rest, `
      ${STAGED_PLACEHOLDER('Graph (DrawIO) preview')}${STAGED_GRAPH_ZOOM}
      <template #header-nav><GraphPageNav :current-page="page" :page-count="2" @go="page = $event" /></template>
    `, { DiagramViewportToolbar })
  },
} as unknown as Story

/** Comment in the header (#1575): Embed of a Sequence diagram in a fit-content frame. */
export const StagedHeaderCommentsEmbed: Story = {
  name: 'Staged header — comments, embed, Sequence',
  args: { columnWidth: 261, wide: false, comments: 'editor' },
  argTypes: COMMENTS_COLUMN_ARG_TYPES,
  loaders: [commentsLoader('sequence')],
  decorators: [stagingRowDecorator({ diagramType: DiagramType.Sequence, title: 'Order Service (Demonstration only)', code: SAMPLE_SEQUENCE, moduleKey: 'zenuml-embed-macro' })],
  render: (args: Args) => {
    const { comments: _comments, ...rest } = args
    return renderStagedColumn(rest, `${EMBED_DIAGRAM(464)}${EMBED_ZOOM('sequence', 'Sequence')}`, { DiagramViewportToolbar })
  },
} as unknown as Story

/** The More (⋯) menu open: the former bottom-pill actions, then debug info. */
export const StagedHeaderMoreMenuOpen: Story = {
  name: 'Staged header — More menu open',
  args: { columnWidth: 760 },
  argTypes: STAGED_COLUMN_ARG_TYPES,
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.PlantUml, title: 'Auth token refresh', plantUmlCode: '@startuml\nA -> B\n@enduml' })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderStagedColumn(args, STAGED_PLACEHOLDER('PlantUML diagram preview').replace('64px 24px', '64px 24px 220px')),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await userEvent.click(canvas.getByRole('button', { name: 'More' }))
    const menu = await canvas.findByRole('menu', { name: 'More actions' })
    await expect(within(menu).getAllByRole('menuitem').map((item: HTMLElement) => item.textContent?.trim())).toEqual([
      'Copy diagram link', 'Export PNG', 'Version history', 'Download debug info',
    ])
    await expect(within(menu).queryByText('Copy page link')).toBeNull()
  },
}

/** Fullscreen header: Refined/Original switch, zoom, two actions and More. */
export const StagedHeaderFullscreen: Story = {
  name: 'Staged header — Fullscreen',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Mermaid,
        title: 'Checkout service: order placement with payment retry and inventory compensation',
        mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE,
        fullscreenMode: true,
      })
      ;(store.state as any).diagram.magic = PI_MAGIC_SYNTHETIC_ARTIFACT
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderMermaidViewer(args),
  play: async () => {
    const canvas = within(document.body)
    await expect(canvas.queryByTestId('fullscreen-exit')).toBeNull()
    await expect(canvas.queryByTestId('viewer-type-chip')).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Page link' })).toBeNull()
    await expect(canvas.queryByRole('button', { name: 'Version history' })).toBeNull()
    await expect(canvas.getByRole('button', { name: 'Diagram link' })).toBeVisible()
    await expect(canvas.getByRole('button', { name: 'Export PNG' })).toBeVisible()
    await userEvent.click(canvas.getByRole('button', { name: 'More' }))
    const menu = await canvas.findByRole('menu', { name: 'More actions' })
    await expect(within(menu).getAllByRole('menuitem').map((item: HTMLElement) => item.textContent?.trim())).toEqual([
      'Version history', 'Download debug info',
    ])
    await expect(within(menu).getByRole('separator')).toBeVisible()
  },
}

/** Fullscreen Graph: page navigation beside the title. */
export const StagedHeaderFullscreenGraph: Story = {
  name: 'Staged header — Fullscreen Graph, 3 pages',
  parameters: { layout: 'fullscreen' },
  decorators: [
    () => {
      configureStory({ diagramType: DiagramType.Graph, title: 'Payments platform regional deployment topology (EU-West, US-East, failover)', fullscreenMode: true })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderStagedColumn({ ...args, columnWidth: '100%' as any }, `
    ${STAGED_PLACEHOLDER('Graph (DrawIO) preview — page {{ page + 1 }}')}
    <template #header-nav><GraphPageNav :current-page="page" :page-count="3" @go="page = $event" /></template>
  `),
}



/** Approved header, using the production wrapper so conditional highlights
 * are supplied by MermaidHighlightViewer rather than a synthetic menu slot. */
export const HeaderMermaidFullscreen: Story = {
  name: 'Header redesign — Mermaid fullscreen with relationship menu',
  parameters: { layout: 'fullscreen' },
  loaders: MermaidFullscreenPanZoom.loaders,
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Mermaid, title: 'Basic pipelines',
      mermaidCode: SAMPLE_MERMAID_WIDE, fullscreenMode: true })
    return { template: '<story />' }
  }],
  render: () => renderZenUmlFullscreenViewer(),
  play: async () => {
    const canvas = within(document.body)
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Fit width' })).toBeEnabled())
    await userEvent.click(canvas.getByRole('button', { name: 'More', exact: true }))
    await expect(await canvas.findByRole('menuitemcheckbox', { name: /Relationship highlights/ })).toBeVisible()
    const items = canvas.getAllByRole('menuitem')
    expect(items.map((item: HTMLElement) => item.textContent?.trim())).toEqual(['Download debug info'])
  },
}

export const HeaderMermaidInline: Story = {
  ...HeaderMermaidFullscreen,
  name: 'Header redesign — Mermaid inline with relationship menu',
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Mermaid, title: 'Basic pipelines', mermaidCode: SAMPLE_MERMAID_WIDE })
    return { template: '<story />' }
  }],
  render: () => renderZenUmlInlineViewer(),
  play: async () => {
    await revealHeader()
    const canvas = within(document.body)
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Zoom in' })).toBeEnabled())
    expect(canvas.queryByRole('button', { name: 'Fit width' })).toBeNull()
    expect(canvas.queryByRole('button', { name: 'Fit height' })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'More', exact: true }))
    await expect(await canvas.findByRole('menuitemcheckbox', { name: /Relationship highlights/ })).toBeVisible()
  },
}

export const HeaderSequenceEditorPreview: Story = {
  name: 'Header redesign — unchanged Sequence editor preview',
  parameters: { layout: 'fullscreen' },
  decorators: [() => {
    configureStory({ diagramType: DiagramType.Sequence, title: 'Login flow', code: SAMPLE_SEQUENCE, displayMode: false })
    return { template: '<story />' }
  }],
  render: () => ({
    components: { DiagramPortal },
    template: '<div style="height:640px"><DiagramPortal hide-header /></div>',
  }),
  play: async () => {
    const canvas = within(document.body)
    await expect(await canvas.findByRole('toolbar', { name: 'Sequence zoom controls' })).toBeVisible()
    expect(canvas.getAllByRole('button', { name: /Zoom in|Zoom out/ })).toHaveLength(2)
    expect(canvas.queryByRole('button', { name: 'Fit width' })).toBeNull()
  },
}

// ---------------------------------------------------------------------------
// MCP promo surfaces (2026-11, Figma "ZenUML – MCP promo mockups")
// ---------------------------------------------------------------------------

/** Forget any promo dismissal / NEW-seen state left by an earlier story. */
function resetMcpPromoStorage() {
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith('zenuml.mcpPromo') || key.startsWith('zenuml.mcpMenuNewSeen') || key.startsWith('zenuml.connectMcpShown')) {
      localStorage.removeItem(key)
    }
  }
  sessionStorage.removeItem('zenuml.mcpPromo.session')
}

/** Fullscreen: header button unchanged, plus the dismissible bottom-left promo card. */
export const McpPromoFullscreenCard: Story = {
  name: 'MCP promo — fullscreen corner card',
  parameters: { layout: 'fullscreen' },
  decorators: [() => {
    resetMcpPromoStorage()
    configureStory({ diagramType: DiagramType.Sequence, title: 'Login flow', code: SAMPLE_SEQUENCE, fullscreenMode: true })
    return { template: '<story />' }
  }],
  render: () => renderZenUmlFullscreenViewer(),
  play: async () => {
    const canvas = within(document.body)
    const card = await canvas.findByTestId('mcp-promo-card')
    await expect(card).toHaveTextContent('Draw diagrams from your AI tools')
    await expect(canvas.getByTestId('connect-mcp-btn')).toBeInTheDocument()
  },
}

// Eight participants and enough messages to open fitted by height, narrower
// than the Fullscreen pane: the shape of the diagram in the 2026-12-03 Clarity
// replay, written from scratch (the real one belongs to a customer).
const SAMPLE_SEQUENCE_WIDE_TALL = `@Actor Customer
Gateway
AuthService
OrderService
PaymentService
LedgerService
NotificationService
AuditLog
Customer->Gateway.placeOrder(request) {
  Gateway->AuthService.verifyToken(token)
  Gateway->OrderService.createOrder(request) {
    OrderService->PaymentService.authorise(amount) {
      PaymentService->LedgerService.reserve(amount)
      PaymentService->AuditLog.record("authorised")
    }
    if(authorised) {
      OrderService->LedgerService.commit(orderId)
      OrderService->NotificationService.sendConfirmation(orderId)
    } else {
      OrderService->NotificationService.sendFailure(orderId)
    }
    OrderService->AuditLog.record("order created")
  }
  loop(retry) {
    Gateway->NotificationService.poll(orderId)
  }
  Gateway->AuditLog.record("request done")
}`

function sequenceFullscreenDecorator(code: string, extras: { byline?: boolean; watermark?: boolean } = {}) {
  return () => {
    configureStory({ diagramType: DiagramType.Sequence, title: 'Order flow', code, fullscreenMode: true })
    if (extras.byline) store.commit('setDiagramAttribution', { customContentId: 'storybook-content-778899', createdByAccountId: 'sam', createdAt: '2026-12-10T09:08:00' })
    stubResponses.users.sam = { displayName: 'Sam Rivera' }
    if (extras.watermark) {
      ;(useCustomerSuccessService as any).__resetForTests()
      stubResponses.remote.push({
        match: '/api/space-status',
        body: {
          isPaid: false,
          decisionKnown: true,
          enforcement: {
            stage: 'watermark', count: 59228, limit: 100,
            effects: { datedBanner: true, watermark: true, blockCreate: false, requestEdit: false },
          },
        },
      })
    }
    return { template: '<div style="height: 560px; display: flex; flex-direction: column;"><story /></div>' }
  }
}

/** Fullscreen ZenUML at rest, two participants: the fitted layout zoom starts from. */
export const SequenceFullscreenSmallAtRest: Story = {
  name: 'Fullscreen — ZenUML small diagram at rest',
  parameters: { layout: 'fullscreen' },
  decorators: [sequenceFullscreenDecorator(SAMPLE_SEQUENCE)],
  render: () => renderZenUmlFullscreenViewer(),
}

const SAMPLE_SEQUENCE_CAPTURE = `title Order capture
Client
group Billing {
  OrderService
  InvoiceService
}
Client->OrderService.placeOrder() {
  validate()
  ref("Payment details", InvoiceService)
  InvoiceService.create()
}`

/**
 * The three elements a PNG once drew wrong: a self-call, a group outline and a
 * REF box. Use Export PNG here and compare the preview with the diagram.
 */
export const SequenceFullscreenExportFidelity: Story = {
  name: 'Fullscreen — ZenUML self-call, group and REF for Export PNG',
  parameters: { layout: 'fullscreen' },
  decorators: [sequenceFullscreenDecorator(SAMPLE_SEQUENCE_CAPTURE)],
  render: () => renderZenUmlFullscreenViewer(),
}

/** Fullscreen ZenUML at rest, a tall eight-participant diagram fitted by height. */
export const SequenceFullscreenWideTallAtRest: Story = {
  name: 'Fullscreen — ZenUML tall diagram at rest',
  parameters: { layout: 'fullscreen' },
  decorators: [sequenceFullscreenDecorator(SAMPLE_SEQUENCE_WIDE_TALL)],
  render: () => renderZenUmlFullscreenViewer(),
}

const SAMPLE_SEQUENCE_VERY_WIDE =
  Array.from({ length: 22 }, (_, i) => `Service${String(i + 1).padStart(2, '0')}`).join('\n') + '\n' +
  Array.from({ length: 21 }, (_, i) => `Service${String(i + 1).padStart(2, '0')}->Service${String(i + 2).padStart(2, '0')}: step ${i + 1}`).join('\n')

/** Fullscreen ZenUML at rest, about 2200px wide: both ends must stay reachable by panning. */
export const SequenceFullscreenVeryWideAtRest: Story = {
  name: 'Fullscreen — ZenUML very wide diagram at rest',
  parameters: { layout: 'fullscreen' },
  decorators: [sequenceFullscreenDecorator(SAMPLE_SEQUENCE_VERY_WIDE)],
  render: () => renderZenUmlFullscreenViewer(),
}

/**
 * Fullscreen ZenUML with the byline under it and the Lite license watermark:
 * a zoomed diagram that reaches past the column must stay under the watermark
 * and must not paint over the byline row.
 */
export const SequenceFullscreenBylineAndWatermark: Story = {
  name: 'Fullscreen — ZenUML with byline and license watermark',
  parameters: { layout: 'fullscreen' },
  decorators: [sequenceFullscreenDecorator(SAMPLE_SEQUENCE_WIDE_TALL, { byline: true, watermark: true })],
  render: () => renderZenUmlFullscreenViewer(),
}

const PLAYBACK_SEQUENCE = `Browser Gateway OrderService PaymentService
Browser->Gateway.placeOrder() {
  OrderService.create() {
    PaymentService.charge() {
      return receipt
    }
    return orderId
  }
  return 201
}
Gateway->Browser: order confirmed`

/**
 * Prototype: step-by-step playback in the Fullscreen viewer. "Play steps"
 * shows the diagram one message at a time; later messages are faded.
 */
export const FullscreenSequencePlayback: Story = {
  name: 'Fullscreen — Sequence step playback (prototype)',
  decorators: [
    () => {
      configureStory({
        diagramType: DiagramType.Sequence,
        title: 'Place an order',
        code: PLAYBACK_SEQUENCE,
        fullscreenMode: true,
      })
      return { template: '<story />' }
    },
  ],
  render: (args: Args) => renderSequenceViewer(args),
  play: async () => {
    const body = within(document.body)
    const start = await body.findByTestId('sequence-playback-start', {}, { timeout: 10000 })
    await waitFor(() => {
      if (!document.querySelector('.sequence-diagram .interaction')) throw new Error('diagram not rendered')
    }, { timeout: 10000 })
    await userEvent.click(start)
    await userEvent.click(await body.findByTestId('sequence-playback-toggle'))
    await expect(body.getByTestId('sequence-playback-count')).toHaveTextContent('1 /')
    await userEvent.click(body.getByTestId('sequence-playback-next'))
    await expect(body.getByTestId('sequence-playback-count')).toHaveTextContent('2 /')
    await expect(document.querySelectorAll('.sequence-diagram [data-playback="future"]').length).toBeGreaterThan(0)
  },
}
