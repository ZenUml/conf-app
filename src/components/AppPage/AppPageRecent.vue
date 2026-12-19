<template>
  <section class="card recent" data-app-page-section="recent" data-testid="app-page-recent">
    <div class="recent__head">
      <div class="tabs" role="tablist" aria-label="Recent diagrams">
        <button
          type="button"
          role="tab"
          class="tab"
          :class="{ 'tab--active': tab === 'mine' }"
          :aria-selected="tab === 'mine' ? 'true' : 'false'"
          data-testid="app-page-tab-mine"
          @click="selectTab('mine')"
        >My diagrams<template v-if="mine && !mine.length"> (0)</template></button>
        <button
          type="button"
          role="tab"
          class="tab"
          :class="{ 'tab--active': tab === 'site' }"
          :aria-selected="tab === 'site' ? 'true' : 'false'"
          data-testid="app-page-tab-site"
          @click="selectTab('site')"
        >Recent on this site</button>
      </div>
      <button v-if="showLocations" type="button" class="link" data-testid="app-page-view-locations" @click="emit('view-locations')">View all diagram locations →</button>
    </div>

    <p v-if="openedOnSiteBecauseEmpty && tab === 'site'" class="notice" data-testid="app-page-site-default-notice">
      You have no diagrams yet, so Recent on this site opened first.
    </p>

    <div v-if="tab === 'site' && isSiteAdmin && stats" class="stats-row" data-testid="app-page-site-stats">
      <span class="eyebrow">Last 7 days</span>
      <b>{{ stats.created.toLocaleString() }} created</b>
      <b>{{ stats.updated.toLocaleString() }} updated</b>
      <span v-if="stats.mostActiveSpace">Most active: {{ stats.mostActiveSpace }}</span>
      <span class="admins-only">Admins only</span>
    </div>

    <div v-if="rows === null" class="rows" aria-hidden="true" data-testid="app-page-recent-loading">
      <div v-for="n in 3" :key="n" class="row row--ghost"><span class="ghost"></span></div>
    </div>

    <template v-else-if="rows.length">
      <ul class="rows">
        <li v-for="d in rows" :key="d.contentId">
          <button type="button" class="row" :data-testid="`app-page-recent-${tab}-${d.contentId}`" @click="emit('open', d, tab)">
            <span class="type-icon" :class="`type-icon--${toMacroType(d.diagramType)}`" aria-hidden="true">{{ typeIcon(d.diagramType) }}</span>
            <span class="row__body">
              <span class="row__title">{{ visibleDiagramTitle(d.title) || 'Untitled diagram' }}</span>
              <span class="row__meta">{{ typeLabel(d.diagramType) }} · {{ d.spaceKey }}<template v-if="tab === 'mine' && d.friendlyLastModified"> · Edited {{ d.friendlyLastModified }}</template></span>
            </span>
            <span v-if="tab === 'site' && d.lastUpdatedBy" class="row__author">
              <span class="avatar" aria-hidden="true">{{ initials(d.lastUpdatedBy) }}</span>{{ d.lastUpdatedBy }}
            </span>
            <span v-if="tab === 'site' && d.friendlyLastModified" class="row__when">{{ d.friendlyLastModified }}</span>
            <span class="chev" aria-hidden="true">›</span>
          </button>
        </li>
      </ul>
      <p class="muted small">
        <template v-if="tab === 'mine'">Diagrams you created or edited. Click one to open its page.</template>
        <template v-else>Only diagrams you can view appear here. The list comes from a Confluence search run as you, so it follows your Confluence permissions. Click a row to open its page.</template>
      </p>
    </template>

    <div v-else-if="tab === 'mine'" data-testid="app-page-recent-empty">
      <div class="empty">
        <b>You haven't created a diagram yet.</b>
        <p>Start from an example below. It opens here; nothing is added to a page until you insert it.</p>
      </div>
      <div class="eyebrow">Examples</div>
      <ul class="rows">
        <li v-for="e in emptyExamples" :key="e.key">
          <button type="button" class="row" :data-testid="`app-page-example-${e.key}`" @click="emit('example', e.key)">
            <span class="type-icon" :class="`type-icon--${e.macroType}`" aria-hidden="true">{{ typeIcon(e.key) }}</span>
            <span class="row__body">
              <span class="row__title">{{ e.title }}</span>
              <span class="row__meta">{{ e.label }} example · Preview</span>
            </span>
            <span class="chev" aria-hidden="true">›</span>
          </button>
        </li>
      </ul>
    </div>

    <p v-else class="muted" data-testid="app-page-site-empty">No diagrams on this site that you can view yet.</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import type { DiagramSearchHit } from '@/model/ApWrapper2'
import { visibleDiagramTitle } from '@/lib/aiTitleGuard.js'
import { typeLabel, toMacroType } from '@/utils/byline/pageDiagrams'
import { loadMyDiagrams, loadSiteRecent, loadSiteWeekStats, type SiteWeekStats } from './appPageData'
import { CREATE_EXAMPLES, type CreateExampleKey } from './appPageExamples'

export type RecentTab = 'mine' | 'site'

const props = defineProps<{
  isSiteAdmin: boolean | null
  showLocations: boolean
}>()

const emit = defineEmits<{
  (e: 'open', hit: DiagramSearchHit, tab: RecentTab): void
  (e: 'tab', tab: RecentTab): void
  (e: 'view-locations'): void
  (e: 'example', key: CreateExampleKey): void
  /** The tab the card settled on after the first load, and whether the viewer has diagrams. */
  (e: 'ready', info: { tab: RecentTab; hasOwnDiagrams: boolean }): void
  /** The admin summary row rendered (once). */
  (e: 'stats-shown'): void
}>()

const tab = ref<RecentTab>('mine')
const mine = ref<DiagramSearchHit[] | null>(null)
const site = ref<DiagramSearchHit[] | null>(null)
const stats = ref<SiteWeekStats | null>(null)
const openedOnSiteBecauseEmpty = ref(false)
let siteRequested = false
let statsRequested = false

const rows = computed(() => (tab.value === 'mine' ? mine.value : site.value))
const emptyExamples = computed(() => CREATE_EXAMPLES.filter((e) => e.key === 'sequence' || e.key === 'mermaid' || e.key === 'openapi'))

const TYPE_ICONS: Record<string, string> = { sequence: 'S', mermaid: 'M', plantuml: 'P', graph: 'G', openapi: 'API', asyncapi: 'API', embed: 'E' }
function typeIcon(diagramTypeOrKey: string): string {
  const macro = toMacroType(diagramTypeOrKey)
  return TYPE_ICONS[macro !== 'none' ? macro : diagramTypeOrKey] ?? '·'
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join('')
}

async function ensureSite(): Promise<void> {
  if (siteRequested) return
  siteRequested = true
  try {
    site.value = await loadSiteRecent()
  } catch {
    site.value = []
  }
}

async function ensureStats(): Promise<void> {
  if (statsRequested || !props.isSiteAdmin) return
  statsRequested = true
  try {
    stats.value = await loadSiteWeekStats()
    emit('stats-shown')
  } catch {
    stats.value = null
  }
}

async function selectTab(next: RecentTab) {
  if (next === tab.value) return
  tab.value = next
  emit('tab', next)
  if (next === 'site') await Promise.all([ensureSite(), ensureStats()])
}

onMounted(async () => {
  try {
    mine.value = await loadMyDiagrams()
  } catch {
    mine.value = []
  }
  if (mine.value.length === 0) {
    // No diagrams of their own: open on what the site is doing, unless the
    // site has nothing they can see either; then the examples are the answer.
    await ensureSite()
    if (site.value && site.value.length) {
      tab.value = 'site'
      openedOnSiteBecauseEmpty.value = true
      void ensureStats()
    }
  }
  emit('ready', { tab: tab.value, hasOwnDiagrams: mine.value.length > 0 })
})

defineExpose({ selectTab })
</script>

<style scoped>
.recent__head { display: flex; justify-content: space-between; align-items: center; gap: 12px; border-bottom: 1px solid var(--ap-hairline); margin-bottom: 12px; }
.tabs { display: flex; gap: 4px; }
.tab {
  border: 0; background: none; font: inherit; font-weight: 500; padding: 8px 12px 10px; cursor: pointer;
  color: var(--ap-text-low); border-bottom: 2px solid transparent; margin-bottom: -1px;
}
.tab--active { color: var(--ap-primary); border-bottom-color: var(--ap-primary); }
.notice { background: #E9F2FF; color: var(--ap-text-high); border-radius: 4px; padding: 8px 12px; margin: 0 0 12px; }
.stats-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: 16px;
  background: var(--ap-bg-subtle); border-radius: 4px; padding: 8px 12px; margin-bottom: 8px;
}
.stats-row b { font-weight: 600; }
.admins-only { font-size: 11px; font-weight: 600; text-transform: uppercase; background: var(--ap-hairline); border-radius: 3px; padding: 0 6px; color: var(--ap-text-low); }
.eyebrow { font-size: 11px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--ap-text-low); }
.rows { list-style: none; margin: 0; padding: 0; }
.row {
  display: flex; align-items: center; gap: 12px; width: 100%; border: 0; background: none; text-align: left;
  font: inherit; color: inherit; padding: 8px; border-radius: 4px; cursor: pointer;
}
.row:hover { background: var(--ap-bg-subtle); }
.row--ghost { cursor: default; }
.ghost { display: block; height: 28px; width: 60%; border-radius: 4px; background: var(--ap-bg-subtle); }
.type-icon {
  width: 32px; height: 32px; border-radius: 4px; flex-shrink: 0; display: inline-flex; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 700; background: #E9F2FF; color: #0094D9;
}
.type-icon--mermaid, .type-icon--plantuml { background: #FFEFF3; color: #E5484D; }
.type-icon--graph { background: #FFF1E7; color: #D9480F; }
.type-icon--openapi, .type-icon--asyncapi { background: #EEF8E5; color: #3E7B18; font-size: 10px; }
.row__body { display: flex; flex-direction: column; min-width: 0; flex: 1; }
.row__title { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.row__meta { font-size: 12px; color: var(--ap-text-low); }
.row__author { display: inline-flex; align-items: center; gap: 8px; width: 160px; flex-shrink: 0; overflow: hidden; white-space: nowrap; }
.avatar {
  width: 24px; height: 24px; border-radius: 50%; background: #6E56CF; /* Radix violet9 */ color: #fff;
  font-size: 10px; font-weight: 600; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.row__when { width: 96px; flex-shrink: 0; font-size: 12px; color: var(--ap-text-low); }
.chev { color: var(--ap-text-low); font-size: 18px; }
.empty { background: var(--ap-bg-subtle); border-radius: 4px; padding: 12px 16px; margin-bottom: 16px; }
.empty p { margin: 4px 0 0; }
.small { font-size: 12px; margin: 12px 0 0; }
@media (max-width: 640px) {
  .recent__head { flex-direction: column; align-items: flex-start; }
  .row__author, .row__when { display: none; }
}
</style>
