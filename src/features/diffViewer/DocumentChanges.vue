<template>
  <div class="document-status" aria-live="polite" aria-atomic="true">
    <button v-if="result?.tabs.length" type="button" class="review-entry"
      data-testid="document-review" :aria-label="'Review ' + summary(result) + ' since last save'"
      :disabled="saving" @click="open">
      {{ summary(result) }} · <span>Review</span>
    </button>
    <span v-else>{{ status }}</span>
  </div>
  <Teleport to="body">
    <CodeDiff v-if="viewing && result && tab" fullscreen
      :original-code="tab.before" :repaired-code="tab.after" :aligned-diff="tab.aligned ?? emptyDiff"
      :view-key="tab.key" :context="context" left-label="Last saved" right-label="Your edits"
      :apply-label="result.tabs.length > 1 ? 'Publish all' : 'Publish'"
      :applying="saving || publishDisabled || confirming" @apply="publish"
      :can-undo="canDiscard && !!tab.aligned && !saving && !confirming" @undo="undo"
      @dismiss="close" @step="step">
      <template v-if="result.tabs.length > 1" #tabs>
        <nav class="review-tabs" aria-label="Review by type">
          <button v-for="item in result.tabs" :key="item.key" type="button"
            :aria-pressed="item.key === tab.key" @click="select(item)">
            {{ item.label }} <span>{{ item.count ?? '–' }}</span>
          </button>
        </nav>
      </template>
      <template #right-action>
        <button v-if="canDiscard" type="button" class="discard-action" :disabled="saving" @click="requestDiscard">
          {{ result.tabs.length > 1 ? 'Discard changes…' : 'Discard all changes' }}
        </button>
      </template>
      <template #summary>
        <div v-if="changeError" class="review-info change-error" role="alert">{{ changeError }}</div>
        <div v-if="!tab.aligned" class="review-info" role="status">
          This comparison is too large to highlight. Showing both versions.
          <button type="button" @click="calculate">Retry</button>
        </div>
        <div v-if="pendingSync" class="review-info">Changes are protected while a local copy is pending sync.</div>
      </template>
      <template #feedback>
        <div class="change-feedback" role="status">
          <template v-if="lastUndo && canDiscard">
            Change undone
            <button type="button" data-testid="redo-change" :disabled="saving || confirming"
              @click="applyChange(lastUndo, 'reapply')">Redo</button>
          </template>
        </div>
      </template>
      <template v-if="!tab.aligned" #comparison>
        <div class="raw-comparison"><pre>{{ tab.before }}</pre><pre>{{ tab.after }}</pre></div>
      </template>
    </CodeDiff>
    <DiscardDialog v-if="confirming && result && tab" :tab="tab" :result="result"
      :title="baseline?.title" :error="error" @cancel="cancel" @confirm="discard" />
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import CodeDiff from '@/components/CodeDiff/CodeDiff.vue'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { getEditJourneyId, noteDocumentReview } from '@/utils/journeyTracking'
import type { AnalyticsEventName, MacroTypeValue } from '@/utils/analytics/catalog'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import { DiagramType } from '@/model/Diagram/Diagram'
import DiscardDialog from './DiscardDialog.vue'
import { compare, restorePatch, sameSnapshot, snapshot, summary, undoPatch,
  type Comparison, type ReviewKey, type ReviewTab, type Snapshot } from './document'

const props = defineProps<{
  diagram: Snapshot
  baseline: Snapshot | null
  isNew: boolean
  saving: boolean
  publishDisabled: boolean
  draftReady: boolean
  pendingSync: boolean
  restore: (patch: Partial<Snapshot>, hasRemaining: boolean) => boolean
  resolveSpecTitle?: (code: string) => string
}>()
const emit = defineEmits<{ publish: [] }>()
const emptyDiff = { rows: [], blocks: [] }
const result = shallowRef<Comparison>()
const pending = ref(false)
const viewing = ref(false)
const confirming = ref(false)
const canDiscard = computed(() => props.draftReady && !props.pendingSync)
const error = ref('')
const changeError = ref('')
interface Change {
  key: ReviewKey
  index: number
  kind: AnalyticsProperties['diff_change_kind']
  patch: Partial<Snapshot>
}
const lastUndo = shallowRef<Change>()
const selected = ref<ReviewKey>()
const tab = computed(() => result.value?.tabs.find(t => t.key === selected.value) ?? result.value?.tabs[0])
const status = computed(() => {
  if (props.isNew) return 'New diagram'
  if (!props.baseline) return 'Changes unavailable'
  if (pending.value) return 'Calculating changes…'
  return 'No changes'
})
const context = computed(() => {
  const title = props.diagram.title || 'Untitled diagram'
  return title + ' · ' + (result.value!.tabs.length > 1 ? summary(result.value!) : tab.value!.label)
})
let timer: ReturnType<typeof setTimeout> | undefined
let reviewed: Snapshot | undefined
let compared: Snapshot | undefined
let expectedRestore: Snapshot | undefined
let failureReported = false
let openedAt = 0

function metrics() {
  return {
    diff_change_count: result.value?.count ?? undefined,
    diff_tab_count: result.value?.changedSources,
    diff_reviewed: !!reviewed && sameSnapshot(reviewed, props.diagram),
  }
}
function reviewType(type: ReviewKey | undefined): AnalyticsProperties['diff_review_type'] {
  return type === DiagramType.OpenApi ? 'openapi' : type
}
const macroType = computed(() => props.diagram.diagramType === DiagramType.OpenApi
  ? 'openapi' : props.diagram.diagramType as MacroTypeValue)
function track(event: Extract<AnalyticsEventName, `diff_${string}`>, extra: Partial<AnalyticsProperties> = {}) {
  trackAnalyticsEvent(event, {
    feature_area: 'diff_viewer', surface: 'editor',
    macro_type: macroType.value, journey_id: getEditJourneyId(),
    ...metrics(), diff_review_type: reviewType(tab.value?.key), diff_tab_change_count: tab.value?.count ?? undefined,
    ...extra,
  })
}
function calculate() {
  clearTimeout(timer)
  pending.value = false
  compared = snapshot(props.diagram)
  result.value = props.baseline ? compare(props.baseline, compared) : undefined
  if (!props.isNew && result.value?.tabs.length) noteDocumentReview('available', macroType.value)
  if (result.value?.count === null && !failureReported) {
    track('diff_comparison_failed', { diff_failure_kind: 'comparison_limit' })
    failureReported = true
  }
}
watch([() => props.baseline, () => snapshot(props.diagram)], ([saved, current], previous) => {
  clearTimeout(timer)
  // Only our own successful local write may keep an open review alive.
  const expected = expectedRestore
  expectedRestore = undefined
  if (expected && saved === previous?.[0] && sameSnapshot(expected, current)) return
  // An async draft, title or tool can replace the document behind the dialog.
  // Never apply a confirmation to content the user has not seen.
  if (viewing.value) close('close')
  if (!saved || saved !== previous?.[0] || sameSnapshot(saved, current)) {
    calculate()
    return
  }
  pending.value = true
  timer = setTimeout(calculate, 180)
}, { immediate: true })
onBeforeUnmount(() => clearTimeout(timer))

function open() {
  if (pending.value) calculate()
  if (props.saving || !result.value?.tabs.length) return
  selected.value = (result.value.tabs.find(t => t.key === props.diagram.diagramType) ?? result.value.tabs[0]).key
  reviewed = compared
  viewing.value = true
  openedAt = Date.now()
  noteDocumentReview('opened', macroType.value)
  track('diff_review_opened', { entry_point: 'editor_document_status' })
}
function close(source: 'back' | 'escape' | 'close' | 'discard' | 'publish' | 'undo') {
  if (!viewing.value) return
  track('diff_review_closed', { diff_close_source: source, duration_ms: Date.now() - openedAt })
  confirming.value = viewing.value = false
  lastUndo.value = undefined
  changeError.value = ''
}
function select(item: ReviewTab) {
  if (selected.value === item.key) return
  selected.value = item.key
  track('diff_review_navigated', { diff_navigation: 'tab_switch' })
}
function step(direction: 'previous' | 'next', index: number) {
  track('diff_review_navigated', { diff_navigation: direction, diff_change_index: index + 1 })
}
function undo(index: number) {
  const item = tab.value
  const block = item?.aligned?.blocks[index]
  if (!props.baseline || !compared || !item || !block) return
  const patch = undoPatch(props.baseline, compared, item, index)
  if (!patch) return
  if (item.key === DiagramType.OpenApi && props.resolveSpecTitle) {
    patch.title = props.resolveSpecTitle(patch.code ?? '')
  }
  const kind = item.key === 'properties' ? 'property' : !block.hasRemoval ? 'addition'
    : block.hasAddition ? 'replacement' : 'removal'
  applyChange({ key: item.key, index, kind, patch }, 'undo')
}
function applyChange(change: Change, action: 'undo' | 'reapply') {
  if (!viewing.value || !props.baseline || !compared || !canDiscard.value ||
      props.saving || confirming.value || expectedRestore) return
  const { key, index, patch, kind } = change
  const facts: Partial<AnalyticsProperties> = {
    diff_action: action, diff_change_kind: kind, diff_change_index: index + 1,
    diff_review_type: reviewType(key),
    diff_tab_change_count: result.value?.tabs.find(t => t.key === key)?.count ?? undefined,
  }
  if (!sameSnapshot(compared, props.diagram)) {
    changeError.value = 'The document has changed. Review it again before undoing.'
    track('diff_change_restore_failed', { ...facts, diff_failure_kind: 'baseline_changed' })
    return
  }
  const next = { ...compared, ...patch }
  const remaining = compare(props.baseline, next)
  const previous = compared
  if (!props.restore(patch, remaining.tabs.length > 0)) {
    changeError.value = 'Could not update the local draft. Your edits are still here.'
    track('diff_change_restore_failed', { ...facts, diff_failure_kind: 'draft_update_failed' })
    return
  }
  track(action === 'undo' ? 'diff_change_undone' : 'diff_change_reapplied',
    { ...facts, diff_remaining_count: remaining.count ?? undefined })
  changeError.value = ''
  expectedRestore = reviewed = compared = next
  result.value = remaining
  if (!remaining.tabs.length) {
    close('undo')
    return
  }
  selected.value = remaining.tabs.find(t => t.key === key)?.key ?? remaining.tabs[0].key
  const fields = Object.keys(patch) as (keyof Snapshot)[]
  lastUndo.value = action === 'undo' ? {
    ...change, patch: Object.fromEntries(fields.map(field => [field, previous[field]])),
  } : undefined
}
function publish() {
  if (props.saving || props.publishDisabled || confirming.value) return
  close('publish')
  emit('publish')
}
function requestDiscard() {
  if (!canDiscard.value || props.saving) return
  error.value = ''
  confirming.value = true
  track('diff_discard_requested', { entry_point: 'review_edits_header' })
}
function cancel(reason: 'escape' | 'keep_changes') {
  confirming.value = false
  track('diff_discard_cancelled', { diff_close_source: reason })
}
function discard(scope: 'current_type' | 'all') {
  if (!props.baseline || !tab.value || !compared || props.saving || !canDiscard.value) return
  const facts = { diff_discard_scope: scope,
    diff_discard_count: (scope === 'all' ? result.value?.count : tab.value.count) ?? undefined }
  track('diff_discard_confirmed', facts)
  if (!sameSnapshot(compared, props.diagram)) {
    error.value = 'The document has changed. Review it again before discarding.'
    track('diff_discard_failed', { ...facts, diff_failure_kind: 'baseline_changed' })
    return
  }
  const patch = restorePatch(props.baseline, scope === 'all' ? 'all' : tab.value.key)
  const remaining = compare(props.baseline, { ...compared, ...patch })
  if (!props.restore(patch, remaining.tabs.length > 0)) {
    error.value = 'Could not update the local draft. Your edits are still here.'
    track('diff_discard_failed', { ...facts, diff_failure_kind: 'draft_update_failed' })
    return
  }
  noteDocumentReview('discarded', macroType.value)
  track('diff_discard_succeeded', { ...facts, diff_remaining_count: remaining.count ?? undefined })
  close('discard')
}
defineExpose({ publishMetrics() {
  if (pending.value) calculate()
  return props.baseline ? metrics() : undefined
} })
</script>

<style scoped>
.document-status { font-size: 12px; line-height: 24px; height: 24px; color: #52637b; white-space: nowrap; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.review-entry { display: block; width: 220px; max-width: 100%; height: 24px; text-align: left; overflow: hidden; text-overflow: ellipsis; }
button { cursor: pointer; }
button:disabled { cursor: default; opacity: .6; }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: -2px; }
.review-entry:hover span, .discard-action:hover { text-decoration: underline; }
.review-tabs { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.review-tabs button { min-height: 40px; padding: 0 12px; border-bottom: 2px solid transparent; color: #44546f; font-size: 14px; white-space: nowrap; }
.review-tabs button:hover { background: #f5f6f8; }
.review-tabs button[aria-pressed=true] { border-color: #ff3670; font-weight: 600; color: #172b4d; }
.review-tabs span { margin-left: 5px; font-variant-numeric: tabular-nums; }
.discard-action { margin-left: auto; padding: 6px 0 6px 12px; color: #ae2e24; font-weight: 500; font-size: 13px; }
.review-info { color: #44546f; font-size: 14px; padding: 8px 16px; }
.review-info button { text-decoration: underline; }
.change-error { color: #ae2e24; }
.change-feedback { color: #44546f; font-size: 13px; }
.change-feedback button { color: #0c66e4; font-weight: 500; padding: 8px; }
.change-feedback button:hover { text-decoration: underline; }
.raw-comparison { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); flex: 1; min-height: 0; }
.raw-comparison pre { padding: 16px; margin: 0; overflow: auto; font-size: 12px; }
</style>
