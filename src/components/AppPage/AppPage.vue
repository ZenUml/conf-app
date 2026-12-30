<template>
  <div ref="root" class="app-page-shell">
    <div class="app-page" data-testid="app-page">
      <header class="app-page__header" data-app-page-section="header">
        <div>
          <h1>{{ isLite ? 'ZenUML Lite' : 'ZenUML' }}</h1>
          <p class="muted" data-testid="app-page-subtitle">{{ subtitle }}</p>
        </div>
        <div class="app-page__header-actions">
          <button type="button" class="btn btn--secondary" data-testid="app-page-header-ai" @click="openMcp($event, 'header')">Use with AI</button>
          <button type="button" class="btn btn--subtle" data-testid="app-page-header-docs" @click="openResource('docs', DOCS_URL, 'header')">Docs</button>
        </div>
      </header>

      <div class="app-page__grid" :class="{ 'app-page__grid--full': !isLite }">
        <AppPageUsage
          v-if="isLite"
          class="area-usage"
          :usage="usage"
          :error="usageError"
          :client-domain="clientDomain"
          @open-plan-usage="openPlanUsage('open_plan_usage', '')"
          @request-full="openPlanUsage('request_full', '?view=request_full&source=app_page')"
          @marketplace="openMarketplace"
          @unlock="tracker.actionClicked('unlock_space', 'usage')"
        />

        <AppPageRecent
          class="area-recent"
          :is-site-admin="isSiteAdmin"
          :show-locations="isLite"
          @open="openDiagram"
          @tab="(tab) => tracker.actionClicked('recent_tab', 'recent', { recent_tab: tab })"
          @view-locations="openPlanUsage('view_locations', '?view=locations&source=app_page', 'recent')"
          @example="(key) => openCreate(key, 'example', 'recent')"
          @ready="onRecentReady"
          @stats-shown="tracker.sectionShown('site_stats')"
        />

        <section class="card area-start" data-app-page-section="start" data-testid="app-page-start">
          <h2 class="card__title">Start a diagram</h2>
          <button type="button" class="btn btn--primary btn--block" data-testid="app-page-create" @click="openCreate('sequence', 'create', 'start', $event)">+ Create a diagram</button>
          <p class="muted small">Or start from a type</p>
          <div class="chips">
            <button
              v-for="e in CREATE_EXAMPLES"
              :key="e.key"
              type="button"
              class="chip"
              :data-testid="`app-page-create-type-${e.key}`"
              @click="openCreate(e.key, 'create_type', 'start', $event)"
            >{{ e.label }}</button>
          </div>
          <p class="tip">Tip: on any Confluence page, type <code>/zenuml</code> or choose + → ZenUML.</p>
        </section>

        <section class="card area-ai ai" data-app-page-section="use_with_ai" data-testid="app-page-ai">
          <span class="ai__icon" aria-hidden="true">AI</span>
          <div class="ai__body">
            <h2 class="card__title">Use with AI <span class="badge badge--new">New</span></h2>
            <p>Let Claude, ChatGPT, Cursor and other AI agents read and edit your diagrams through MCP. You sign in with Atlassian the first time.</p>
          </div>
          <button type="button" class="btn btn--secondary" data-testid="app-page-connect-ai" @click="openMcp($event, 'use_with_ai')">Connect an AI agent</button>
        </section>
      </div>

      <div class="disclosures">
        <section class="disclosure" data-app-page-section="getting_started">
          <button type="button" class="disclosure__toggle" :aria-expanded="gettingStartedOpen ? 'true' : 'false'" data-testid="app-page-getting-started" @click="toggleGettingStarted">
            <span class="disclosure__chev" :class="{ 'disclosure__chev--open': gettingStartedOpen }" aria-hidden="true">›</span>
            <span>
              <b>Getting started</b>
              <span class="muted small-block">Diagram types, a 3-step tutorial and a video</span>
            </span>
          </button>
          <div v-if="gettingStartedOpen" class="disclosure__body" data-testid="app-page-getting-started-body">
            <ul class="types">
              <li v-for="t in DIAGRAM_TYPES" :key="t.name"><b>{{ t.name }}</b> <span class="muted">{{ t.text }}</span></li>
            </ul>
            <ol class="steps">
              <li><b>Insert a macro.</b> On any page, click Edit, type <code>/zenuml</code> and choose a diagram type.</li>
              <li><b>Create your diagram.</b> Write it in the editor. Sequence diagrams take ZenUML or Mermaid syntax.</li>
              <li><b>Save and share.</b> Publish the page; your team sees the diagram there.</li>
            </ol>
            <button type="button" class="link" @click="openResource('video', QUICK_START_VIDEO_URL, 'getting_started')">Watch the 1-minute video →</button>
          </div>
        </section>
        <section class="disclosure" data-app-page-section="help">
          <button type="button" class="disclosure__toggle" :aria-expanded="helpOpen ? 'true' : 'false'" data-testid="app-page-help" @click="toggleHelp">
            <span class="disclosure__chev" :class="{ 'disclosure__chev--open': helpOpen }" aria-hidden="true">›</span>
            <span>
              <b>Help and resources</b>
              <span class="muted small-block">Docs · Video tutorials · Community · Report an issue</span>
            </span>
          </button>
          <div v-if="helpOpen" class="disclosure__body help" data-testid="app-page-help-body">
            <button type="button" class="link" @click="openResource('docs', DOCS_URL, 'help')">Documentation →</button>
            <button type="button" class="link" @click="openResource('video', QUICK_START_VIDEO_URL, 'help')">Video tutorials →</button>
            <button type="button" class="link" @click="openResource('community', COMMUNITY_URL, 'help')">Community →</button>
            <button type="button" class="link" @click="openResource('report_issue', REPORT_ISSUE_URL, 'help')">Report an issue →</button>
          </div>
        </section>
      </div>

      <SiteSettingsCard class="site-settings-slot" surface="apps_page" :product-type="productType" />
    </div>

    <AppPageCreateDialog
      v-if="createDialog"
      :initial-type="createDialog.type"
      :anchor-top="createDialog.top"
      @tab="(e) => tracker.actionClicked('create_dialog_tab', 'create_dialog', { macro_type: e.macroType })"
      @copy="(e, ok) => tracker.actionClicked('copy_example', 'create_dialog', { macro_type: e.macroType, outcome: ok ? 'copied' : 'clipboard_failed' })"
      @watch-video="openResource('watch_video', QUICK_START_VIDEO_URL, 'create_dialog')"
      @close="closeCreate"
    />

    <div v-if="mcpAnchor !== null" ref="mcpLayer" class="mcp-layer" :style="{ '--mcp-top': `${mcpTop}px` }">
      <ConnectMcpDialog
        :visible="true"
        :cloud-id="cloudId"
        :prompt="mcpPrompt"
        @close="closeMcp"
        @copy="onMcpCopied"
        @select-client="onMcpClientSelected"
        @install="(client) => trackAnalyticsEvent('agent_link_mcp_install_clicked', mcpProps({ mcp_client_choice: client }))"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import AppPageUsage from './AppPageUsage.vue'
import AppPageRecent, { type RecentTab } from './AppPageRecent.vue'
import AppPageCreateDialog, { type CreateDialogCloseSource } from './AppPageCreateDialog.vue'
import SiteSettingsCard from '@/components/SiteSettings/SiteSettingsCard.vue'
import ConnectMcpDialog from '@/components/AgentLink/ConnectMcpDialog.vue'
import { anchorTop, dialogTop, DIALOG_MARGIN } from './dialogPlacement'
import { CREATE_EXAMPLES, COMMUNITY_URL, DOCS_URL, QUICK_START_VIDEO_URL, REPORT_ISSUE_URL, type CreateExampleKey } from './appPageExamples'
import { getPlanUsage, type PlanUsage } from '@/apis/planUsage'
import { isViewerSiteAdmin } from '@/utils/siteAdmin'
import { getClientDomain } from '@/utils/ContextParameters/ContextParameters'
import forgeGlobal, { navigateToAppPage, navigateToPage, openUrl } from '@/model/globals/forgeGlobal'
import { buildHomepagePrompt } from '@/composables/agentLink/connectInstructions'
import type { DiagramSearchHit } from '@/model/ApWrapper2'
import { toMacroType } from '@/utils/byline/pageDiagrams'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import type { AgentLinkMcpCloseSource, AgentLinkMcpCopyTarget, MacroTypeValue } from '@/utils/analytics/catalog'
import type { McpClientChoice } from '@/composables/agentLink/connectInstructions'
import {
  createAppPageTracker,
  observeAppPageSections,
  trackAppPageViewed,
  usageFactsFrom,
  type AppPageAction,
  type AppPageSection,
} from '@/utils/analytics/appPage'

// The redesigned app page (Figma WLN0t4sCeezSFe1YtyFulv, frames 01-07),
// shown on the Apps-menu page of Lite and Full when the
// app-page-workspace-enabled flag is on. The first screen answers what the
// research found visitors came for: usage and how to lift the limit (Lite),
// and their diagrams. Onboarding content moves to the bottom, folded.
// Everything here reads as the viewer. Only the admin-only site settings card
// at the end changes something.

const props = withDefaults(defineProps<{ productType?: string }>(), {
  productType: () => import.meta.env.PRODUCT_TYPE,
})

const MARKETPLACE_URL = 'https://marketplace.atlassian.com/apps/1218380/zenuml-sequence-diagram'
const DIAGRAM_TYPES = [
  { name: 'Sequence', text: 'who calls what, in order, in ZenUML or Mermaid syntax' },
  { name: 'Mermaid', text: 'flowcharts and other Mermaid diagrams' },
  { name: 'Graph', text: 'free-form diagrams in the DrawIO editor' },
  { name: 'OpenAPI', text: 'render an OpenAPI or Swagger spec inline' },
  { name: 'Embed', text: 'show a diagram from another page' },
]

const isLite = computed(() => props.productType === 'lite')
const clientDomain = getClientDomain() || 'unknown_atlassian_domain'
const cloudId = forgeGlobal.forgeContext?.cloudId ?? ''
const root = ref<HTMLElement | null>(null)
const usage = ref<PlanUsage | null>(null)
const usageError = ref(false)
const isSiteAdmin = ref<boolean | null>(null)
const gettingStartedOpen = ref(false)
const helpOpen = ref(false)
const createDialog = ref<{ type: CreateExampleKey; top: number } | null>(null)
// Connect MCP: the backdrop is fixed over the whole app iframe; the dialog
// opens level with its button (dialogPlacement.ts).
const mcpAnchor = ref<number | null>(null)
const mcpTop = ref(0)
const mcpLayer = ref<HTMLElement | null>(null)
const mcpPrompt = buildHomepagePrompt({ cloudId })
let mcpOpenedAt = 0
let mcpClient: McpClientChoice | undefined

const tracker = createAppPageTracker('apps_page', 'workspace')

const subtitle = computed(() => (isLite.value ? 'Your diagrams and plan on this site' : 'Your diagrams on this site'))

let resolveRecentReady: (hasOwn: boolean | null) => void = () => {}
const recentReady = new Promise<boolean | null>((resolve) => { resolveRecentReady = resolve })

function onRecentReady(info: { tab: RecentTab; hasOwnDiagrams: boolean }) {
  resolveRecentReady(info.hasOwnDiagrams)
}

let stopObserving: () => void = () => {}

onMounted(() => {
  // Lite only: the endpoint refuses other products, whose counts are incomplete.
  const usageRead = isLite.value
    ? getPlanUsage().then(
      (u) => { usage.value = u; return u },
      () => { usageError.value = true; return null },
    )
    : null
  const adminRead = isViewerSiteAdmin().then((v) => { isSiteAdmin.value = v; return v })
  const facts = Promise.all([adminRead, usageRead, recentReady]).then(([admin, u, hasOwn]) => ({
    isSiteAdmin: admin,
    ...usageFactsFrom(u, props.productType),
    hasOwnDiagrams: hasOwn,
  }))
  void trackAppPageViewed(tracker, facts, props.productType)
  if (root.value) stopObserving = observeAppPageSections(root.value, (section) => tracker.sectionShown(section))
})

onBeforeUnmount(() => stopObserving())


function openCreate(type: CreateExampleKey, action: AppPageAction, section: AppPageSection, event?: Event) {
  const example = CREATE_EXAMPLES.find((e) => e.key === type)
  tracker.actionClicked(action, section, action === 'create' ? {} : { macro_type: example?.macroType })
  createDialog.value = { type, top: anchorTop(event?.currentTarget ?? event?.target) }
}

function closeCreate(source: CreateDialogCloseSource) {
  tracker.actionClicked('create_dialog_closed', 'create_dialog', { create_dialog_close_source: source })
  createDialog.value = null
}

async function openDiagram(hit: DiagramSearchHit, tab: RecentTab) {
  tracker.actionClicked('recent_diagram', 'recent', { recent_tab: tab, macro_type: toMacroType(hit.diagramType) as MacroTypeValue })
  await navigateToPage(hit.spaceKey, hit.pageId)
}

async function openPlanUsage(action: AppPageAction, query: string, section: AppPageSection = 'usage') {
  tracker.actionClicked(action, section)
  const navigated = await navigateToAppPage(`zenuml-plan-usage${query}`)
  if (!navigated) await openUrl(`${MARKETPLACE_URL}?domain=${clientDomain}`)
}

async function openMarketplace(action: 'marketplace' | 'compare_plans') {
  tracker.actionClicked(action, 'usage')
  await openUrl(`${MARKETPLACE_URL}?domain=${clientDomain}`)
}

async function openResource(action: AppPageAction, url: string, section: AppPageSection) {
  tracker.actionClicked(action, section)
  await openUrl(url)
}

function toggleGettingStarted() {
  gettingStartedOpen.value = !gettingStartedOpen.value
  tracker.actionClicked('getting_started_toggle', 'getting_started', { is_expanded: gettingStartedOpen.value })
}

function toggleHelp() {
  helpOpen.value = !helpOpen.value
  tracker.actionClicked('help_toggle', 'help', { is_expanded: helpOpen.value })
}

// The macro dialog's agent_link_mcp_dialog_* events, told apart by placement.
function mcpProps(extra: Partial<AnalyticsProperties> = {}): AnalyticsProperties {
  return {
    feature_area: 'agent_link',
    surface: 'dashboard',
    entry_point_surface: 'apps_page',
    mcp_mode: 'headless',
    mcp_button_placement: 'app_page',
    ...extra,
  }
}

function openMcp(event: Event, section: AppPageSection) {
  tracker.actionClicked('connect_ai', section)
  mcpAnchor.value = anchorTop(event.currentTarget)
  mcpOpenedAt = Date.now()
  void placeMcpDialog()
  trackAnalyticsEvent('agent_link_mcp_dialog_opened', mcpProps())
}

// Rendered at the top margin first: ConnectMcpDialog caps its height at the
// space below the overlay padding, so it is measured before it moves down to
// its button. Again on a client tab switch: "Other" is taller than "Claude Code".
async function placeMcpDialog() {
  mcpTop.value = DIALOG_MARGIN
  await nextTick()
  const dialog = mcpLayer.value?.querySelector<HTMLElement>('.connect-mcp-dialog')
  if (mcpAnchor.value !== null) mcpTop.value = dialogTop(mcpAnchor.value, dialog?.offsetHeight ?? 0)
}

function onMcpClientSelected(client: McpClientChoice) {
  void placeMcpDialog()
  trackAnalyticsEvent('agent_link_mcp_client_selected', mcpProps({ mcp_client_choice: client }))
}

function closeMcp(source: AgentLinkMcpCloseSource) {
  mcpAnchor.value = null
  trackAnalyticsEvent('agent_link_mcp_dialog_closed', mcpProps({
    dwell_ms: Date.now() - mcpOpenedAt,
    mcp_close_source: source,
    ...(mcpClient ? { mcp_client_choice: mcpClient } : {}),
  }))
}

function onMcpCopied(target: AgentLinkMcpCopyTarget, ok: boolean, client: McpClientChoice) {
  mcpClient = client
  trackAnalyticsEvent('agent_link_mcp_dialog_copied', mcpProps({
    mcp_copy_target: target,
    mcp_client_choice: client,
    outcome: ok ? 'copied' : 'clipboard_failed',
  }))
}
</script>

<style>
/* Shared by the app page and its child cards (not scoped: the children use
   these classes). Colour tokens: Radix slate/amber, Atlaskit blue for the
   primary action and links, the same set as PlanUsage.vue. */
.app-page-shell {
  position: relative;
  --ap-text-high: #1C2024; /* Radix slate12 */
  --ap-text-low: #60646C; /* Radix slate11 */
  --ap-hairline: #D9D9E0; /* Radix slate6 */
  --ap-bg-subtle: #F9F9FB; /* Radix slate2 */
  --ap-warning: #AB6400; /* Radix amber11 */
  --ap-primary: #0C66E4; /* Atlaskit blue */
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 14px;
  line-height: 20px;
  color: var(--ap-text-high);
}
.app-page { max-width: 1120px; margin: 0 auto; padding: 32px 24px 64px; box-sizing: border-box; }
.app-page-shell h1 { font-size: 24px; font-weight: 600; line-height: 32px; margin: 0; }
.app-page-shell .muted { color: var(--ap-text-low); margin: 0; }
.app-page-shell .card { background: #fff; border: 1px solid var(--ap-hairline); border-radius: 8px; padding: 20px 24px; box-sizing: border-box; min-width: 0; }
.app-page-shell .card__head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 4px 12px; margin-bottom: 12px; }
.app-page-shell .card__title { font-size: 16px; font-weight: 600; line-height: 24px; margin: 0 0 12px; display: flex; align-items: center; gap: 8px; }
.app-page-shell .card__head .card__title { margin: 0; }
.app-page-shell .badge { font-size: 11px; font-weight: 700; line-height: 16px; text-transform: uppercase; border-radius: 3px; padding: 0 4px; }
.app-page-shell .badge--warn { background: #FFF7C2; color: #946800; } /* Radix amber3 / amber11 */
.app-page-shell .badge--ok { background: #E6F6EB; color: #18794E; } /* Radix green3 / green11 */
.app-page-shell .badge--new { background: #EFEBFE; color: #5746AF; } /* Radix violet3 / violet11 */
.app-page-shell .btn {
  font: inherit; font-weight: 500; border-radius: 4px; padding: 6px 12px; cursor: pointer; border: 0; line-height: 20px;
  white-space: nowrap;
}
.app-page-shell .btn--primary { background: var(--ap-primary); color: #fff; }
.app-page-shell .btn--primary:hover { background: #0055CC; }
.app-page-shell .btn--secondary { background: #F1F2F4; color: var(--ap-text-high); }
.app-page-shell .btn--secondary:hover { background: #DCDFE4; }
.app-page-shell .btn--subtle { background: none; color: var(--ap-text-high); }
.app-page-shell .btn--subtle:hover { background: #F1F2F4; }
.app-page-shell .btn--block { width: 100%; }
.app-page-shell .link { font: inherit; border: 0; background: none; padding: 0; color: var(--ap-primary); cursor: pointer; }
.app-page-shell .link:hover { text-decoration: underline; }
.app-page-shell code { background: var(--ap-bg-subtle); padding: 0 4px; border-radius: 3px; font-size: 13px; }
</style>

<style scoped>
.app-page__header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; margin-bottom: 24px; }
.app-page__header-actions { display: flex; gap: 8px; }
.app-page__grid {
  display: grid;
  grid-template-columns: minmax(0, 2fr) minmax(0, 1fr);
  grid-template-areas: "usage usage" "recent start" "ai ai";
  gap: 24px;
  align-items: start;
}
.app-page__grid--full { grid-template-areas: "recent start" "ai ai"; }
.area-usage { grid-area: usage; }
.area-recent { grid-area: recent; }
.area-start { grid-area: start; }
.area-ai { grid-area: ai; }
.small { font-size: 12px; margin: 12px 0 8px; }
.chips { display: flex; flex-wrap: wrap; gap: 8px; }
.chip { font: inherit; border: 0; border-radius: 4px; background: #F1F2F4; padding: 6px 12px; cursor: pointer; color: var(--ap-text-high); }
.chip:hover { background: #DCDFE4; }
.tip { font-size: 12px; color: var(--ap-text-low); background: var(--ap-bg-subtle); border-radius: 4px; padding: 8px 12px; margin: 16px 0 0; }
.ai { display: flex; align-items: center; gap: 16px; }
.ai__icon {
  width: 40px; height: 40px; border-radius: 8px; background: #EFEBFE; color: #5746AF; font-weight: 700;
  display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.ai__body { flex: 1; min-width: 0; }
.ai__body .card__title { margin-bottom: 4px; }
.ai__body p { margin: 0; color: var(--ap-text-low); }
.site-settings-slot { margin-top: 24px; }
.disclosures { margin-top: 24px; border-top: 1px solid var(--ap-hairline); }
.disclosure { border-bottom: 1px solid var(--ap-hairline); }
.disclosure__toggle {
  display: flex; align-items: flex-start; gap: 12px; width: 100%; padding: 12px 4px; border: 0; background: none;
  font: inherit; color: inherit; text-align: left; cursor: pointer;
}
.disclosure__chev { font-size: 18px; line-height: 20px; transition: transform 0.15s; color: var(--ap-text-low); }
.disclosure__chev--open { transform: rotate(90deg); }
.small-block { display: block; font-size: 12px; }
.disclosure__body { padding: 0 4px 16px 28px; }
.types, .steps { margin: 0 0 12px; padding-left: 18px; display: grid; gap: 4px; }
.help { display: flex; flex-wrap: wrap; gap: 16px; }
/* The whole app iframe; ConnectMcpDialog's own backdrop fills it, and its
   dialog is pushed down to the button by the overlay's top padding. */
.mcp-layer { position: fixed; inset: 0; z-index: 10; }
.mcp-layer :deep(.connect-mcp-overlay) { padding-top: var(--mcp-top); background: rgba(9, 30, 66, 0.54); }
/* Wider than the macro's own 520px dialog: the page has the room, and at 780px
   the `claude mcp add` command, the server URL and the client tabs fit on one
   line each. Narrow iframes keep 16px on each side. Scoped here, so the viewer's
   dialog is unchanged. */
.mcp-layer :deep(.connect-mcp-dialog) { width: min(780px, calc(100% - 32px)); }
@media (prefers-reduced-motion: reduce) { .disclosure__chev { transition: none; } }

/* Narrow: one column, in the order of the 375 frame (usage, create, recent, AI). */
@media (max-width: 640px) {
  .app-page { padding: 20px 16px 48px; }
  .app-page__header { flex-direction: column; }
  .app-page__grid, .app-page__grid--full { grid-template-columns: minmax(0, 1fr); grid-template-areas: none; gap: 16px; }
  .area-usage, .area-recent, .area-start, .area-ai { grid-area: auto; }
  .area-usage { order: 1; }
  .area-start { order: 2; }
  .area-recent { order: 3; }
  .area-ai { order: 4; flex-direction: column; align-items: stretch; }
  .area-ai .btn { width: 100%; }
}
</style>
