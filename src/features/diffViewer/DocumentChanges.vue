<template>
  <div class="document-status" aria-live="polite" aria-atomic="true">
    <button v-if="result && result.count !== 0" type="button" ref="entry" class="review-entry"
      data-testid="document-review" :aria-label="'Review ' + summary(result) + ' since last save'"
      :disabled="saving" @click="open">
      {{ summary(result) }} · <span>Review</span>
    </button>
    <span v-else>{{ status }}</span>
  </div>
  <Teleport to="body">
    <CodeDiff v-if="viewing && result" v-show="!confirming" read-only
      :can-revert="canEdit && !!tab?.aligned"
      :applying="!canEdit" @revert="revert"
      :original-code="tab?.before ?? ''" :repaired-code="tab?.after ?? ''" :aligned-diff="tab?.aligned ?? emptyDiff"
      :view-key="tab?.key" :context="(preview?.title ?? diagram.title) || untitled" :context-suffix="contextSuffix"
      left-label="Last saved" right-label="Your edits"
      @dismiss="close">
      <template #header-actions>
        <button v-if="preview" type="button" class="confirm" data-testid="confirm-changes"
          :disabled="!canEdit" @click="applyUndo">Confirm changes</button>
      </template>
      <template #column-actions>
        <button ref="discardButton" type="button" class="discard" data-testid="discard-changes"
          :disabled="!canEdit || !!preview" @click="requestDiscard">Discard changes…</button>
      </template>
      <template v-if="tab && result.tabs.length > 1" #tabs>
        <TabSwitcher class="review-tabs" aria-label="Review by type"
          :model-value="tab.key" :options="tabOptions" @update:model-value="select" />
      </template>
      <template #summary>
        <div v-if="error && !confirming" role="alert" class="review-info">{{ error }}</div>
        <div v-if="tab && !tab.aligned" class="review-info" role="status">
          This comparison is too large to highlight. Showing both versions.
        </div>
        <div v-if="pendingSync" class="review-info">Changes are protected while a local copy is pending sync.</div>
      </template>
      <template v-if="remaining?.title" #document-title>
        <div class="title-comparison">
          <div>Title: {{ remaining.title.before }}</div>
          <div>Title: {{ remaining.title.after }}</div>
        </div>
      </template>
      <template v-if="tab && !tab.aligned" #comparison>
        <div :key="tab.key" class="raw-comparison">
          <pre tabindex="0" aria-label="Last saved">{{ tab.before }}</pre>
          <pre tabindex="0" aria-label="Your edits">{{ tab.after }}</pre>
        </div>
      </template>
    </CodeDiff>
    <DiscardDialog v-if="confirming && result" :result="result" :tab="tab" :title="diagram.title || untitled"
      :error="error" :disabled="!canEdit" @cancel="cancelDiscard" @confirm="discard" />
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import CodeDiff from '@/components/CodeDiff/CodeDiff.vue'
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent'
import { getEditJourneyId, noteDocumentReview } from '@/utils/journeyTracking'
import type { AnalyticsEventName, MacroTypeValue } from '@/utils/analytics/catalog'
import type { AnalyticsProperties } from '@/utils/analytics/types'
import { DiagramType } from '@/model/Diagram/Diagram'
import TabSwitcher from '@/components/TabSwitcher/TabSwitcher.vue'
import DiscardDialog from './DiscardDialog.vue'
import { discardPatch, undoPatch, restoredTab, type DiscardScope, compare, sameSnapshot, snapshot, summary, type Comparison, type ReviewKey, type Snapshot } from './document'

const props = defineProps<{
  diagram: Snapshot
  baseline: Snapshot | null
  isNew: boolean
  saving: boolean
  pendingSync?: boolean
  draftReady: boolean
  restore: (patch: Partial<Snapshot>, hasRemaining: boolean) => boolean
}>()
const entry = ref<HTMLButtonElement>()
const discardButton = ref<HTMLButtonElement>()
const confirming = ref(false)
const error = ref('')
// Accumulate source edits, never row indexes. The next selection is always
// relative to the newly aligned preview, not the document behind the dialog.
const preview = shallowRef<Partial<Snapshot>>()
const canEdit = computed(() => !props.saving && !props.isNew && !!props.baseline && props.draftReady && !props.pendingSync)
const emptyDiff = { rows: [], blocks: [] }
const result = shallowRef<Comparison>()
const pending = ref(false)
const viewing = ref(false)
const selected = ref<ReviewKey>()
let compared: Snapshot | undefined
const remaining = computed(() => preview.value && props.baseline && compared
  ? compare(props.baseline, { ...compared, ...preview.value }) : result.value)
// Keep the original tabs in place until confirmation, including a restored
// source with zero changes. Only the remaining tabs contribute to the total.
const reviewTabs = computed(() => result.value?.tabs.map(original =>
  remaining.value?.tabs.find(t => t.key === original.key) ?? restoredTab(original)
) ?? [])
const tab = computed(() => reviewTabs.value.find(t => t.key === selected.value) ?? reviewTabs.value[0])
const isOpenApi = computed(() => props.diagram.diagramType === DiagramType.OpenApi)
const untitled = computed(() => isOpenApi.value ? 'Untitled OpenAPI' : 'Untitled diagram')
const status = computed(() => {
  if (props.isNew) return isOpenApi.value ? 'New OpenAPI document' : 'New diagram'
  if (!props.baseline) return 'Changes unavailable'
  if (pending.value) return 'Calculating changes…'
  return 'No changes'
})
const tabOptions = computed(() => reviewTabs.value.map(item => ({
  value: item.key, label: item.label, count: item.count ?? '–',
})))
const contextSuffix = computed(() => {
  if (!remaining.value) return ''
  const type = reviewTabs.value.length === 1 ? reviewTabs.value[0].label + ' · ' : ''
  return ' · ' + type + summary(remaining.value)
})
let timer: ReturnType<typeof setTimeout> | undefined
let reviewed: Snapshot | undefined
let expected: Snapshot | undefined
let failureReported = false
let openedAt = 0

function metrics() {
  return {
    diff_change_count: result.value?.count ?? undefined,
    diff_tab_count: result.value?.tabs.length,
    diff_reviewed: !!reviewed && sameSnapshot(reviewed, props.diagram),
  }
}
function reviewType(type: ReviewKey | undefined): AnalyticsProperties['diff_review_type'] {
  return type === DiagramType.OpenApi ? 'openapi' : type ?? 'properties'
}
const macroType = computed(() => props.diagram.diagramType === DiagramType.OpenApi
  ? 'openapi' : props.diagram.diagramType as MacroTypeValue)
function track(event: Extract<AnalyticsEventName, `diff_${string}`>, extra: Partial<AnalyticsProperties> = {}) {
  trackAnalyticsEvent(event, {
    feature_area: 'diff_viewer', surface: 'editor',
    macro_type: macroType.value, journey_id: getEditJourneyId(),
    ...metrics(), diff_review_type: reviewType(tab.value?.key), diff_tab_change_count: tab.value ? tab.value.count ?? undefined : 1,
    ...extra,
  })
}
function calculate() {
  clearTimeout(timer)
  pending.value = false
  compared = snapshot(props.diagram)
  result.value = props.baseline ? compare(props.baseline, compared) : undefined
  if (!props.isNew && result.value && result.value.count !== 0) noteDocumentReview('available', macroType.value)
  if (result.value?.count === null && !failureReported) {
    track('diff_comparison_failed', { diff_failure_kind: 'comparison_limit' })
    failureReported = true
  }
}
watch([() => props.baseline, () => snapshot(props.diagram)], ([saved, current], previous) => {
  // Switching the displayed language doesn't change what was reviewed.
  if (previous?.[1] && saved === previous[0] && sameSnapshot(previous[1], current)) return
  clearTimeout(timer)
  // Only our own confirmed batch may keep the dialog open. External edits
  // invalidate row indexes, even if the same number of changes remains.
  if (viewing.value && expected && saved === previous?.[0] && sameSnapshot(expected, current)) {
    expected = undefined
    preview.value = undefined
    calculate()
    reviewed = compared
    if (!result.value?.tabs.some(t => t.key === selected.value)) close('close')
    return
  }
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
  if (props.saving || !result.value || result.value.count === 0) return
  entry.value?.focus({ preventScroll: true })
  selected.value = (result.value.tabs.find(t => t.key === props.diagram.diagramType) ?? result.value.tabs[0])?.key
  reviewed = compared
  viewing.value = true
  openedAt = Date.now()
  noteDocumentReview('opened', macroType.value)
  track('diff_review_opened', { entry_point: 'editor_document_status' })
}
function close(source: 'back' | 'escape' | 'close' | 'discard') {
  if (!viewing.value) return
  track('diff_review_closed', { diff_close_source: source, duration_ms: Date.now() - openedAt })
  viewing.value = false
  confirming.value = false
  error.value = ''
  expected = undefined
  preview.value = undefined
}
function select(key: ReviewKey) {
  if (selected.value === key) return
  selected.value = key
  track('diff_review_navigated', { diff_navigation: 'tab_switch' })
}
function revert(indexes: number[]) {
  const active = tab.value
  if (!canEdit.value || confirming.value || !active?.aligned || !indexes.length || !props.baseline || !compared || !remaining.value) return
  const { rows } = active.aligned
  if (!indexes.every(i => rows[i]?.hasChange)) return
  const current = { ...compared, ...preview.value }
  const patch = undoPatch(props.baseline, current, remaining.value, new Map([[active.key, new Set(indexes)]]))
  preview.value = { ...preview.value, ...patch }
  error.value = ''
}
function applyUndo() {
  if (!canEdit.value || !compared || !preview.value || !remaining.value || confirming.value || expected) return
  if (!sameSnapshot(compared, props.diagram)) return close('close')
  expected = { ...compared, ...preview.value }
  if (!props.restore(preview.value, remaining.value.count !== 0)) {
    expected = undefined
    error.value = 'Could not update the local draft. Your edits are still here.'
    return
  }
  error.value = ''
  nextTick(() => discardButton.value?.focus({ preventScroll: true }))
}
function requestDiscard() {
  if (!canEdit.value || preview.value) return
  error.value = ''
  confirming.value = true
  track('diff_discard_requested', { entry_point: 'review_edits_header' })
}
function cancelDiscard(reason: 'escape' | 'keep_changes') {
  confirming.value = false
  error.value = ''
  track('diff_discard_cancelled', { diff_close_source: reason })
  nextTick(() => discardButton.value?.focus({ preventScroll: true }))
}
function discard(scope: DiscardScope) {
  if (!confirming.value || !canEdit.value || !props.baseline || !compared || !result.value) return
  const facts = { diff_discard_scope: scope,
    diff_discard_count: (scope === 'all' ? result.value.count : tab.value?.count) ?? undefined }
  track('diff_discard_confirmed', facts)
  if (!sameSnapshot(compared, props.diagram)) {
    error.value = 'The document has changed. Review it again before discarding.'
    track('diff_discard_failed', { ...facts, diff_failure_kind: 'baseline_changed' })
    return
  }
  const patch = discardPatch(props.baseline, result.value, scope === 'all' ? 'all' : tab.value!.key)
  const remaining = compare(props.baseline, { ...compared, ...patch })
  if (!props.restore(patch, remaining.count !== 0)) {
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
.review-entry:hover span { text-decoration: underline; }
.confirm { height: 34px; padding: 0 16px; border-radius: 6px; background: #155eef; color: white; font-size: 14px; font-weight: 600; white-space: nowrap; }
.confirm:hover { background: #104bc0; }
.confirm:focus-visible { outline-color: white; }
.discard { margin-left: auto; color: #ae2e24; padding: 6px 4px; font-weight: 500; white-space: nowrap; }
.discard:enabled:hover { text-decoration: underline; }
.discard:disabled { color: #8695ac; opacity: 1; }
.review-info[role=alert] { color: #ae2e24; }
.review-tabs { height: 48px; }
.review-tabs :deep([aria-selected=true]) { font-weight: 600; }
.review-info { color: #44546f; font-size: 14px; padding: 8px 24px; }
.title-comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); max-height: 35%; overflow: auto; }
.title-comparison > div { padding: 8px 24px; overflow-wrap: anywhere; font-size: 14px; background: #ffebe6; color: #942e24; }
.title-comparison > div + div { border-left: 1px solid #dfe1e6; background: #e3fcef; color: #116344; }
.raw-comparison { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); flex: 1; min-height: 0; }
.raw-comparison pre { padding: 16px; margin: 0; overflow: auto; font-size: 12px; }
</style>
