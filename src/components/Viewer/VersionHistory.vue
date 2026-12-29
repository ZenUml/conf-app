<template>
  <dialog ref="dialog" class="history" aria-label="Version history" data-testid="version-history"
    @cancel.prevent="back" @keydown="onKey">
    <main>
      <header class="top" :class="{ 'with-toggle': !panelOpen }">
        <button v-if="surface === 'fullscreen'" class="bordered" aria-label="Back to content" title="Back to content"
          data-testid="version-close" @click="close"><ArrowLeftIcon /></button>
        <h2>
          <button v-if="surface === 'fullscreen'" :title="title" @click="close">{{ title }}</button>
          <span v-else :title="title">{{ title }}</span>
        </h2>
        <template v-if="current">
          <span class="slash">/</span>
          <template v-if="pair">
            Comparing <span class="tag">V{{ pair.from }}</span>
            <span class="paired-date">{{ dateLabel(baseline?.version.createdAt) }}</span> to
          </template>
          <span class="tag">V{{ target }}</span>
          <strong :class="pair ? 'paired-date' : 'date'">{{ dateLabel(record?.version.createdAt ?? selectedRow?.createdAt) }}</strong>
          <button v-if="!picking && !pair && historical && canEdit" class="bordered restore"
            :disabled="!record || !!failure" @click="askRestore(selected)">Restore this version</button>
          <button v-if="linkBase" aria-label="Copy link" title="Copy link" data-testid="version-copy-link"
            @click="copyLink(target, pair?.from)"><LinkIcon /></button>
        </template>
        <div class="space" />
        <div v-if="editCount" class="navigation">
          <span aria-live="polite">{{ activeEdit < 0 ? 'Total: ' + editCount + (editCount === 1 ? ' edit' : ' edits') : 'Edit ' + (activeEdit + 1) + ' of ' + editCount }}</span>
          <button class="bordered" aria-label="Previous edit" title="Previous edit" @click="step(-1)"><ChevronUpIcon /></button>
          <button class="bordered" aria-label="Next edit" title="Next edit" @click="step(1)"><ChevronDownIcon /></button>
        </div>
      </header>

      <div v-if="failure" class="status" role="alert">
        {{ failure }} <button class="bordered" @click="retry">Retry</button>
      </div>
      <p v-else-if="!record" class="status" role="status">Loading version…</p>
      <VersionDiagram v-else-if="displayMode === 'diagram'" :key="target" :diagram="record.value" :zoom="zoom" />
      <div v-else class="code">
        <p v-if="changes === null" role="status">These versions are too large to compare. Showing V{{ target }} code.</p>
        <p v-else-if="changes && !editCount" role="status">No code changes between these versions.</p>
        <VersionSource :code="getDiagramData(record.value)" :language="language" :version="target"
          :from-version="changes ? baseline?.version.number : undefined" :changes="changes?.lines" :active-edit="activeEdit"
          @copied="trackPreview('version_history_code_copied')" />
      </div>

      <nav v-if="current" aria-label="Preview">
        <button v-if="pair" class="bordered" data-testid="version-done" @click="done">Done</button>
        <div v-else class="tools">
          <button data-testid="version-mode-diagram" :aria-pressed="mode === 'diagram'" @click="changeMode('diagram')"><RectangleGroupIcon />Diagram</button>
          <button v-if="hasCode" data-testid="version-mode-code" :aria-pressed="mode !== 'diagram'" @click="changeMode('code')"><CodeBracketIcon />Code</button>
          <template v-if="mode === 'diagram'">
            <i />
            <button aria-label="Zoom out" :disabled="zoom <= 25" @click="zoom = Math.max(25, zoom - 25)"><MinusIcon /></button>
            <button title="Reset zoom" @click="zoom = 100">{{ zoom }}%</button>
            <button aria-label="Zoom in" :disabled="zoom >= 300" @click="zoom = Math.min(300, zoom + 25)"><PlusIcon /></button>
            <i />
            <button aria-label="Fit to view" title="Fit to view" @click="zoom = 100"><ArrowsPointingOutIcon /></button>
          </template>
        </div>
      </nav>
    </main>

    <!-- Keep a single focusable control in place as the side panel comes and goes. -->
    <button class="panel-toggle" :data-testid="panelOpen ? 'version-panel-close' : 'version-panel-open'"
      :aria-expanded="panelOpen" :aria-label="panelAction" :title="panelAction" @click="panelOpen = !panelOpen">
      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
        <rect x="3" y="3" width="18" height="18" rx="2" />
        <path d="M15 3v18" />
        <path :d="panelOpen ? 'M8 9l3 3-3 3' : 'M10 9l-3 3 3 3'" />
      </svg>
    </button>
    <aside v-if="panelOpen" :aria-label="heading">
      <header class="with-toggle">
        <ListBulletIcon v-if="pair" /><ClockIcon v-else-if="!picking" />
        <h2>{{ heading }}</h2>
      </header>
      <div v-if="pair" ref="summary" class="summary">
        <span class="tag">V{{ pair.from }}</span> → <span class="tag">V{{ pair.to }}</span>
        <p v-if="changes">{{ editCount ? changes.added + ' added · ' + changes.removed + ' removed' : 'No changes between these versions.' }}</p>
        <button v-for="(line, i) in changes?.edits" :key="i" :aria-current="i === activeEdit" @click="activeEdit = i">
          <span :class="line.kind">{{ line.kind === 'added' ? '+' : '−' }}</span>
          <span><strong>{{ line.text || '(blank line)' }}</strong><small>V{{ line.kind === 'added' ? pair.to : pair.from }} · Line {{ line.number }}</small></span>
        </button>
      </div>
      <template v-else-if="current">
        <VersionList :rows="rows" :authors="authors" :conversion-note="conversionNote" :selected="selected" :latest="current.version.number"
          :picking="picking" :can-edit="!!canEdit && !conflict" :can-compare="hasCode" :can-link="!!linkBase"
          :cursor="cursor" :loading-more="loadingMore" :more-failed="moreFailed"
          @more="more" @choose="choose" @compare="pick" @restore="askRestore" @copy="copyLink" />
        <footer v-if="picking">
          <button class="primary" :disabled="picking.length !== 2" data-testid="version-compare" @click="compare">Compare versions</button>
          <button class="bordered" @click="picking = undefined">Cancel</button>
        </footer>
        <footer v-else-if="hasCode || !canEdit">
          <button v-if="hasCode" role="switch" :aria-checked="mode === 'diff'" class="toggle"
            data-testid="version-view-changes" :disabled="(!hasOlder && mode !== 'diff') || conflict"
            @click="changeMode(mode === 'diff' ? 'code' : 'diff', true)">
            View changes <span><CheckIcon v-if="mode === 'diff'" /><XMarkIcon v-else /></span>
          </button>
          <span v-if="canEdit === false" class="locked"><LockClosedIcon />View only</span>
        </footer>
      </template>
    </aside>
    <div v-if="notice" role="status" class="notice">{{ notice }}</div>

    <dialog ref="confirm" class="confirmation" aria-labelledby="restore-title" @cancel.prevent="dismissRestore" @keydown.stop>
      <form @submit.prevent="restore">
        <header>
          <h2 id="restore-title">Restore this version?</h2>
          <button type="button" aria-label="Close" :disabled="saving" @click="dismissRestore"><XMarkIcon /></button>
        </header>
        <p>Version {{ restoring }} will be saved as version {{ (current?.version.number ?? 0) + 1 }}. All existing versions will remain in the version history.</p>
        <label for="version-comment">Change comment</label>
        <input id="version-comment" v-model="comment" maxlength="120" :disabled="saving" />
        <p v-if="saveError" role="alert">{{ saveError }}</p>
        <div class="buttons">
          <button type="button" :disabled="saving" @click="dismissRestore">Cancel</button>
          <button class="primary" data-testid="version-confirm-restore" :disabled="saving">{{ saving ? 'Restoring…' : 'Restore' }}</button>
        </div>
      </form>
    </dialog>
  </dialog>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import {
  ArrowLeftIcon, ArrowsPointingOutIcon, CheckIcon, ChevronDownIcon, ChevronUpIcon, ClockIcon,
  CodeBracketIcon, LinkIcon, ListBulletIcon, LockClosedIcon, MinusIcon, PlusIcon, RectangleGroupIcon, XMarkIcon,
} from '@heroicons/vue/24/outline'
import { DiagramType } from '@/model/Diagram/Diagram'
import { writeClipboard } from '@/utils/clipboard'
import { versionLink, type VersionSelection } from '@/features/diagramLink/versionLink'
import { dateLabel } from './versionLabels'
import { versionChanges } from './versionChanges'
import VersionList from './VersionList.vue'
import { getDiagramConfig, getDiagramData } from '@/model/Diagram/DiagramTypeConfig'
import type { LiteSource } from '@/model/DiagramAttribution'
import type { ICustomContentV2 } from '@/model/ICustomContent'
import { VersionHistoryError, type HistoryClient, type RestoreReceipt, type VersionAuthor, type VersionInfo } from '@/utils/versionHistory'
import { historyProperties, restoreFailureReason, trackHistory, type HistoryMode, type HistorySurface } from './versionHistoryAnalytics'
import VersionSource from './VersionSource.vue'
import VersionDiagram from './VersionDiagram.vue'

const props = defineProps<{
  client: HistoryClient
  surface: HistorySurface
  initial?: VersionSelection
  linkBase?: string
}>()
const emit = defineEmits<{ close: [receipt?: RestoreReceipt] }>()
const dialog = ref<HTMLDialogElement>()
const current = shallowRef<ICustomContentV2>()
const rows = shallowRef<VersionInfo[]>([])
const authors = ref<Record<string, VersionAuthor>>({})
const cursor = ref<string>()
const loadingMore = ref(false)
const moreFailed = ref(false)
const selected = ref(0)
const record = shallowRef<ICustomContentV2>()
const baseline = shallowRef<ICustomContentV2>()
const pair = ref<Required<VersionSelection>>()
const picking = ref<number[]>()
const panelOpen = ref(true)
const panelAction = computed(() => panelOpen.value ? 'Collapse version history' : 'Expand version history')
const heading = computed(() => pair.value ? 'Summary of changes' : picking.value ? 'Select 2 versions to compare' : 'Version history')
const mode = ref<HistoryMode>('diagram')
const displayMode = computed(() => pair.value ? 'diff' : mode.value)
const target = computed(() => pair.value?.to ?? selected.value)
const activeEdit = ref(-1)
const summary = ref<HTMLElement>()
watch([activeEdit, summary], () => {
  summary.value?.querySelector('[aria-current="true"]')?.scrollIntoView?.({ block: 'nearest' })
}, { flush: 'post' })
const zoom = ref(100)
const failure = ref('')
const conflict = ref(false)
const confirm = ref<HTMLDialogElement>()
const restoring = ref(0)
const comment = ref('')
const saving = ref(false)
const canEdit = ref<boolean>()
const saveError = ref('')
const historical = computed(() => !!current.value && selected.value !== current.value.version.number)
const index = computed(() => rows.value.findIndex(v => v.number === selected.value))
const selectedRow = computed(() => rows.value[index.value])
const hasOlder = computed(() => selected.value > 1 && (index.value < rows.value.length - 1 || !!cursor.value))
const title = computed(() => record.value?.value.title || current.value?.value.title || 'Untitled diagram')
const language = computed(() => record.value && getDiagramConfig(record.value.value.diagramType)?.label || 'AsyncAPI')
const hasCode = computed(() => !!current.value && current.value.value.diagramType !== DiagramType.Graph
  && record.value?.value.diagramType !== DiagramType.Graph)
const firstVersion = computed(() => rows.value.find(v => v.number === 1))
const liteSource = computed(() => (current.value?.value as { liteSource?: LiteSource } | undefined)?.liteSource)
// The conversion writes version 1 as the app. A page copy duplicates the body
// too, so a version 1 that a person wrote is not the conversion.
const conversionNote = computed(() => {
  if (!liteSource.value || !authors.value[firstVersion.value?.authorId ?? '']?.isApp) return undefined
  const maker = authors.value[liteSource.value.authorId ?? '']?.name
  return 'Converted from ZenUML Lite.' + (maker ? ` Created by ${maker}.` : '')
})
const changes = computed(() => {
  if (displayMode.value !== 'diff' || !baseline.value || !record.value || !hasCode.value) return undefined
  return versionChanges(getDiagramData(baseline.value.value), getDiagramData(record.value.value))
})
const editCount = computed(() => changes.value?.edits.length ?? 0)
let generation = 0
let selection = 0
let opened = false
function trackPreview(
  event: 'version_history_opened' | 'version_history_selected' | 'version_history_mode_changed' | 'version_history_code_copied',
  previousMode?: HistoryMode,
) {
  if (!current.value) return
  void trackHistory(event, {
    ...historyProperties(props.surface, current.value, target.value, displayMode.value),
    ...(previousMode && { previous_version_history_mode: previousMode }),
    ...(baseline.value && {
      comparison_from_version: baseline.value.version.number,
      version_comparison_type: pair.value ? 'custom' : 'previous',
    }),
  })
}
function append(batch: { versions: VersionInfo[], cursor?: string }) {
  const byNumber = new Map(rows.value.map(v => [v.number, v]))
  for (const item of batch.versions) {
    if (item.number > current.value!.version.number) continue
    const existing = byNumber.get(item.number)
    if (!existing || (!existing.message && item.message)) byNumber.set(item.number, item)
  }
  rows.value = [...byNumber.values()].sort((a, b) => b.number - a.number)
  cursor.value = batch.cursor
  const people = rows.value.map(v => v.authorId)
  if (firstVersion.value && liteSource.value?.authorId) people.push(liteSource.value.authorId)
  const ids = [...new Set(people.filter(id => id && !(id in authors.value)))]
  const request = generation
  for (let offset = 0; offset < ids.length; offset += 50) {
    void loadNames(ids.slice(offset, offset + 50), request)
  }
}
async function loadNames(ids: string[], request: number) {
  try {
    const result = await props.client.authors(ids)
    if (request === generation) Object.assign(authors.value, result)
  } catch { /* A missing profile must not block the version list. */ }
}

let pendingPage: Promise<void> | undefined
function more() {
  if (pendingPage) return pendingPage
  if (!cursor.value) return
  const request = generation
  loadingMore.value = true
  moreFailed.value = false
  pendingPage = props.client.list(cursor.value).then(batch => {
    if (request === generation) append(batch)
    return undefined
  }).catch(() => {
    if (request === generation) moreFailed.value = true
  }).finally(() => {
    if (request === generation) {
      loadingMore.value = false
      pendingPage = undefined
    }
  })
  return pendingPage
}

async function load() {
  const request = ++generation
  ++selection
  failure.value = saveError.value = ''
  current.value = record.value = baseline.value = cursor.value = pendingPage = undefined
  pair.value = picking.value = canEdit.value = undefined
  conflict.value = loadingMore.value = moreFailed.value = false
  rows.value = []
  mode.value = 'diagram'
  try {
    const [latest, batch] = await Promise.all([props.client.read(), props.client.list()])
    if (request !== generation) return
    current.value = record.value = latest
    selected.value = latest.version.number
    rows.value = [latest.version]
    append(batch)
    void props.client.canRestore(latest).catch(() => false).then(allowed => {
      if (request === generation) canEdit.value = allowed
      return allowed
    })
    if (!opened) {
      opened = true
      trackPreview('version_history_opened')
      const link = props.initial
      if (link && link.to <= selected.value) {
        if (link.from && hasCode.value) pair.value = { from: link.from, to: link.to }
        else selected.value = link.to
        await preview()
      }
    }
  } catch {
    if (request === generation) failure.value = 'Could not load version history.'
  }
}

// Fetch bodies on demand. Only the visible pair and the latest version are retained.
async function preview(action?: 'select' | 'mode', previousMode?: HistoryMode) {
  if (!current.value || conflict.value) return
  const request = ++selection
  const number = target.value
  const cached = [current.value, record.value, baseline.value]
  const read = (n: number) => cached.find(v => v?.version.number === n) ?? props.client.read(n)
  activeEdit.value = -1
  failure.value = ''
  baseline.value = undefined
  record.value = undefined
  try {
    let from = pair.value?.from
    if (!from && mode.value === 'diff') {
      // A linked revision can be older than several pages of list metadata.
      while (selected.value > 1 && !rows.value[index.value + 1] && cursor.value) {
        await more()
        if (request !== selection) return
        if (moreFailed.value) throw new Error('Could not load earlier versions')
      }
      from = rows.value[index.value + 1]?.number
      if (!from) mode.value = 'code'
    }
    const [revision, earlier] = await Promise.all([read(number), from ? read(from) : undefined])
    if (request !== selection) return
    if (earlier && (earlier.value.diagramType === DiagramType.Graph || revision.value.diagramType === DiagramType.Graph)) {
      failure.value = 'Code comparison is unavailable for this diagram.'
      return
    }
    if (!pair.value && revision.value.diagramType === DiagramType.Graph) mode.value = 'diagram'
    record.value = revision
    baseline.value = earlier
    if (pair.value && editCount.value) activeEdit.value = 0
    if (!pair.value && index.value < 0) append({ versions: [revision.version], cursor: cursor.value })
    if (action === 'select') trackPreview('version_history_selected')
    if (action === 'mode') trackPreview('version_history_mode_changed', previousMode)
  } catch {
    if (request === selection) failure.value = 'Could not load this version.'
  }
}
function retry() {
  if (conflict.value || !current.value) void load()
  else void preview(pair.value ? undefined : 'select')
}
function choose(n: number) {
  if (conflict.value || saving.value) return
  if (picking.value) {
    if (picking.value.includes(n)) picking.value = picking.value.filter(v => v !== n)
    else if (picking.value.length < 2) picking.value.push(n)
    return
  }
  if (n === selected.value && !failure.value) return
  selected.value = n
  zoom.value = 100
  void preview('select')
}
function changeMode(next: HistoryMode, toggle = false) {
  if (mode.value === next || (mode.value === 'diff' && next === 'code' && !toggle) || conflict.value) return
  const previous = mode.value
  mode.value = next
  if (next === 'diff' || !record.value) void preview('mode', previous)
  else {
    baseline.value = undefined
    activeEdit.value = -1
    trackPreview('version_history_mode_changed', previous)
  }
}
function pick(n: number) {
  if (current.value && hasCode.value && !conflict.value) picking.value = [current.value.version.number, n]
}
function compare() {
  if (picking.value?.length !== 2) return
  const [from, to] = [...picking.value].sort((a, b) => a - b)
  pair.value = { from, to }
  picking.value = undefined
  void preview('mode', mode.value)
}
function done() {
  pair.value = undefined
  panelOpen.value = true
  void preview()
}
function step(delta: number) {
  const count = editCount.value
  if (!count) return
  const start = activeEdit.value < 0 && delta < 0 ? 0 : activeEdit.value
  activeEdit.value = (start + delta + count) % count
}
function onKey(e: KeyboardEvent) {
  if (!editCount.value || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.defaultPrevented) return
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault()
    step(e.key === 'ArrowDown' ? 1 : -1)
  }
}
function back() {
  if (pair.value) done()
  else if (picking.value) picking.value = undefined
  else close()
}
function close() {
  if (!saving.value) emit('close')
}
const notice = ref('')
let timer: ReturnType<typeof setTimeout>
function notify(message: string) {
  clearTimeout(timer)
  notice.value = message
  timer = setTimeout(() => { notice.value = '' }, 3000)
}
async function copyLink(to: number, from?: number) {
  if (!props.linkBase) return
  const url = versionLink(props.linkBase, { to, from })
  notify(await writeClipboard(url) ? 'Link copied' : 'Could not copy link')
}
function askRestore(n: number) {
  if (!canEdit.value || saving.value || conflict.value || !current.value || n >= current.value.version.number) return
  restoring.value = n
  comment.value = 'Restored from version ' + n
  saveError.value = ''
  confirm.value?.showModal()
}
function dismissRestore() {
  if (saving.value) return
  restoring.value = 0
  confirm.value?.close()
}
async function restore() {
  if (saving.value || !canEdit.value || !current.value || !restoring.value || conflict.value) return
  saving.value = true
  saveError.value = ''
  const context = historyProperties(props.surface, current.value, restoring.value, mode.value)
  try {
    const receipt = await props.client.restore(restoring.value, current.value.version.number, comment.value.trim())
    await trackHistory('version_restore_succeeded', {
      ...context, restore_action: 'restore', saved_version_number: receipt.version,
    })
    emit('close', receipt)
  } catch (e) {
    void trackHistory('version_restore_failed', {
      ...context, restore_action: 'restore', failure_reason: restoreFailureReason(e),
    })
    if (e instanceof VersionHistoryError && e.reason === 'changed') {
      ++selection
      conflict.value = true
      confirm.value?.close()
      failure.value = 'The diagram has changed. Reload history before restoring.'
    } else if (e instanceof VersionHistoryError && e.reason === 'denied') {
      canEdit.value = false
      confirm.value?.close()
      notify('Cannot restore this version. Check edit access and whether the macro is a copy.')
    } else saveError.value = 'Could not restore this version. Try again.'
  } finally { saving.value = false }
}
onMounted(() => {
  dialog.value?.showModal()
  void load()
})
onBeforeUnmount(() => {
  ++generation
  ++selection
  clearTimeout(timer)
  dialog.value?.close()
})
</script>

<style scoped>
.history {
  --border: #dcdfe4;
  --secondary: #44546f;
  --blue: #0c66e4;
  --selected: #e9f2ff;
  position: fixed; inset: 0; margin: 0; padding: 0; border: 0; max-width: none; max-height: none;
  width: 100%; height: 100%; background: white; color: #172b4d;
  font: 14px/20px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  overflow: hidden;
}
.history[open] { display: flex; }
.history, .history :deep(*) { box-sizing: border-box; }
.history :deep(strong) { font-weight: 600; }
.history :deep(:where(button)) {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 0 8px;
  border: 0; background: transparent; color: inherit; border-radius: 4px; min-width: 32px; height: 32px;
  cursor: pointer; font: inherit; white-space: nowrap;
}
.history :deep(:where(button:enabled:hover)) { background: #091e420f; }
.history :deep(button:disabled) { opacity: .5; cursor: default; }
.history :deep(button:focus-visible) { outline: 2px solid var(--blue); outline-offset: -2px; }
.history :deep(:where(svg:not(.version-diagram *))) { flex: none; width: 16px; height: 16px; stroke-width: 2; }
.history :deep(:where(.tag)) {
  display: inline-block; padding: 0 4px; font-size: 12px; line-height: 18px;
  background: #f1f2f4; border: 1px solid #cbd0d7; border-radius: 3px;
}
main, aside { display: flex; flex-direction: column; min-width: 0; }
main { flex: 1; container-type: inline-size; }
aside { flex: 0 0 min(400px, 40%); border-left: 1px solid var(--border); }
header { display: flex; align-items: center; gap: 8px; padding: 0 16px 0 24px; flex: 0 0 56px; border-bottom: 1px solid var(--border); color: var(--secondary); }
header > svg, header button svg { height: 18px; width: 18px; }
header h2 { margin: 0; flex: 1; font: inherit; font-weight: 600; }
.top { padding: 0 12px; gap: 6px; white-space: nowrap; color: #172b4d; }
.top h2 { max-width: min(315px, 30vw); min-width: 0; flex: 0 1 auto; margin-left: 4px; }
.top h2 > * { display: block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.top h2 span { padding: 0 8px; }
.top h2 button:hover { text-decoration: underline; background: none; }
.top button:has(svg) { padding: 0; }
.with-toggle { padding-right: 56px; }
.panel-toggle { position: absolute; top: 12px; right: 16px; padding: 0; color: var(--secondary); }
.panel-toggle svg { width: 18px; height: 18px; }
.space { flex: 1; }
.slash { color: var(--secondary); font-size: 16px; }
.navigation, .tools, .buttons, .locked { display: flex; align-items: center; gap: 6px; }
.bordered { border: 1px solid var(--border); border-radius: 5px; }
.restore, .buttons button, footer button:not(.toggle), nav > button { padding: 0 12px; font-weight: 600; }
.restore { margin-left: 6px; }
@container (width < 1010px) { .paired-date { display: none; } }
@container (width < 780px) { .top:has(.navigation) .date { display: none; } }
@container (width < 570px) { .top h2, .slash { display: none; } }
.code { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 24px 36px; }
.code p, .status { margin: auto; padding: 16px; color: var(--secondary); }
nav { flex: none; margin: 0 auto 24px; }
.tools { padding: 5px; gap: 2px; background: white; border: 1px solid var(--border); border-radius: 8px; color: var(--secondary); box-shadow: 0 2px 6px #091e4226; }
.tools button[aria-pressed] { font-weight: 600; padding: 0 12px; }
.tools button[aria-pressed=true] { color: var(--blue); background: var(--selected); }
.tools i { height: 18px; border-left: 1px solid var(--border); margin: 0 5px; }
footer { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-top: 1px solid var(--border); }
.primary { background: var(--blue); color: white; }
.primary:enabled:hover { background: #0055cc; }
.locked { margin-left: auto; color: var(--secondary); }
.toggle { padding: 0 6px; gap: 10px; color: var(--secondary); }
.toggle span { display: flex; align-items: center; padding: 2px; background: #626f86; color: white; border-radius: 12px; width: 32px; }
.toggle span::before { content: ""; background: white; width: 14px; height: 14px; border-radius: 50%; }
.toggle svg { width: 14px; height: 14px; stroke-width: 3; }
.toggle[aria-checked=true] span { background: #1f845a; flex-direction: row-reverse; }
.summary { padding: 24px; overflow: auto; }
.summary p { margin: 12px 0 20px; }
.summary button { display: flex; text-align: left; align-items: flex-start; justify-content: flex-start; width: 100%; height: auto; padding: 12px; gap: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.summary button[aria-current=true] { background: var(--selected); }
.summary small { display: block; color: var(--secondary); font-size: 13px; }
.added, .removed { flex: none; text-align: center; width: 24px; font-size: 18px; line-height: 24px; border-radius: 4px; }
.added { background: #dcfff1; color: #216e4e; }
.removed { background: #ffeceb; color: #ae2e24; }
.confirmation { width: 440px; background: white; color: inherit; margin: auto; padding: 24px; border: none; border-radius: 10px; box-shadow: 0 8px 32px #091e4240; }
.confirmation::backdrop { background: #091e427a; }
.confirmation header { border: none; padding: 0; color: inherit; font-size: 20px; }
.confirmation p { margin: 16px 0; }
.confirmation label { font-size: 12px; color: var(--secondary); font-weight: 600; }
.confirmation input { width: 100%; padding: 8px; font: inherit; border: 1px solid #8590a2; border-radius: 4px; margin-top: 4px; }
.buttons { justify-content: flex-end; margin-top: 24px; }
.notice { position: absolute; bottom: 80px; left: 50%; transform: translateX(-50%); padding: 12px 20px; background: #172b4d; color: white; border-radius: 6px; }
</style>
