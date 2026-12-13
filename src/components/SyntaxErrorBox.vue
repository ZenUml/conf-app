<template>
  <div v-if="error && !minimized" class="error-container" data-testid="syntax-error-details">
    <div class="error-heading">
      <div class="error-summary">
        <span class="error-icon"><ExclamationTriangleIcon aria-hidden="true" /></span>
        <strong>Syntax error</strong>
        <span v-if="preparing" role="status">Preparing a fix…</span>
        <span v-else-if="session.state.phase === 'ready'" class="ready-status" role="status">A fix is ready to preview</span>
        <button v-else-if="aiRepairVisible" type="button" data-testid="ai-repair-button" class="repair-cta" @click="session.request('manual')">AI Repair</button>
      </div>
      <div class="error-actions">
        <button type="button" class="copy-error" :class="{ copied: copied === 'error' }" :disabled="copyBusy" title="Copy diagram type, error location and details" @click="copy('error')">{{ copied === 'error' ? 'Error copied' : 'Copy error' }}</button>
        <button type="button" class="copy-ai" :class="{ copied: copied === 'ai_prompt' }" :disabled="copyBusy" title="Copy a repair prompt with the error and full DSL" @click="copy('ai_prompt')">{{ copied === 'ai_prompt' ? 'Prompt copied' : 'Copy for AI' }}</button>
        <button ref="minimizeButton" type="button" aria-label="Minimize error bar" title="Minimize error bar" aria-expanded="true" aria-controls="diagram-error-details" @click="minimize"><MinusIcon aria-hidden="true" /></button>
      </div>
    </div>
    <output id="diagram-error-details" class="error-output" name="diagram-error" for="editor"><pre>{{ String(error) }}</pre></output>
    <span v-if="copyHint || session.state.failureMessage" class="error-hint" role="status">{{ copyHint || session.state.failureMessage }}</span>
    <span class="sr-only" role="status">{{ copied ? (copied === 'error' ? 'Error copied' : 'Prompt copied') : '' }}</span>
  </div>
  <div v-else-if="error" class="error-restore-slot">
    <button ref="restoreButton" type="button" class="error-restore" aria-label="Show error details" title="Show error details" aria-expanded="false" aria-controls="diagram-error-details" @click="restore"><ExclamationTriangleIcon aria-hidden="true" /></button>
    <span v-if="preparing" class="sr-only" role="status">Preparing a fix…</span>
    <span v-else-if="session.state.phase === 'ready'" class="sr-only" role="status">A fix is ready to preview</span>
  </div>
  <div v-else-if="session.state.phase === 'applied'" :ref="feedbackClearance" class="repair-applied" role="status">
    <span><strong>Fix applied</strong><span class="applied-summary">{{ appliedSummary }}</span></span>
    <button type="button" @click="session.undo">Undo repair</button>
  </div>
  <Teleport to="body">
    <CodeDiff v-if="session.state.reviewOpen && session.state.phase === 'ready'"
      :original-code="session.state.original" :repaired-code="session.state.candidate"
      :applying="session.state.applying"
      :context="`${store.state.diagram.title || 'Diagram'} · ${diagramType} · AI Repair`"
      @close="session.state.reviewOpen = false" @apply="session.apply"
      @navigate="session.track('ai_repair_diff_navigated', { repair_change_index: $event + 1 })" />
  </Teleport>
</template>
<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { useStore } from 'vuex';
import ExclamationTriangleIcon from '@heroicons/vue/24/outline/ExclamationTriangleIcon';
import MinusIcon from '@heroicons/vue/24/outline/MinusIcon';
import CodeDiff from '@/components/CodeDiff/CodeDiff.vue';
import { useSustainedFlag } from '@/composables/useSustainedFlag';
import { AI_REPAIR_ARM_DELAY_MS } from '@/components/aiRepairArming';
import { isAiRepairEnabled } from '@/apis/aiTitleFeatureFlag';
import { getRepairSession, REPAIR_TYPES } from '@/features/autoRepair/session';
import { useErrorBarPreference } from '@/features/autoRepair/preferences';
import { errorText, repairPrompt } from '@/features/autoRepair/errorPrompt';
import { buildDiffRows } from '@/components/CodeDiff/diffRows';
import { writeClipboard } from '@/utils/clipboard';
import EventBus from '@/EventBus';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import type { MacroTypeValue } from '@/utils/analytics/catalog';
import { useFeedbackClearance } from '@/features/feedback/feedbackDock';

const props = defineProps<{ aiRepairModel?: string; aiRepairDisableReasoning?: boolean }>();
// Retain the public event contract used by both existing editor shells.
defineEmits<{ 'request-ai-chat-repair': [] }>();
const store = useStore();
const feedbackClearance = useFeedbackClearance();
const session = getRepairSession(store);
const error = computed(() => store.state.error);
const diagramType = computed(() => store.state.diagram.diagramType);
const aiRepairArmed = useSustainedFlag(error, AI_REPAIR_ARM_DELAY_MS);
const { minimized, setMinimized } = useErrorBarPreference();
const preparing = computed(() => ['preparing','previewing'].includes(session.state.phase));
const aiRepairVisible = computed(() => !minimized.value && !preparing.value && session.state.phase !== 'ready'
  && !!error.value && aiRepairArmed.value && session.state.featureEnabled && REPAIR_TYPES.includes(diagramType.value));
const copyBusy = ref(false), copied = ref(''), copyHint = ref('');
const restoreButton = ref<HTMLButtonElement>(), minimizeButton = ref<HTMLButtonElement>();
let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let lastAppliedSummary = 'Code updated';
watch(() => session.state.phase, phase => {
  if (phase === 'ready') {
    const n = buildDiffRows(session.state.original, session.state.candidate).rows.filter(row => row.hasChange).length;
    lastAppliedSummary = n === 1 ? '1 line updated' : `${n} lines updated`;
  }
});
const appliedSummary = computed(() => session.state.phase === 'applied' ? lastAppliedSummary : '');
const detailsTrack = (event: 'syntax_error_details_opened' | 'syntax_error_details_minimized', reason?: 'default'|'restored') => trackAnalyticsEvent(event, {
  feature_area:'ai', surface:'editor', macro_type:String(diagramType.value).toLowerCase() as MacroTypeValue,
  ...(reason ? { error_details_reason:reason } : {}),
});
watch(error, (value, previous) => {
  if (!!value !== !!previous) { copied.value = ''; copyHint.value = ''; }
  if (value && !previous && !minimized.value) detailsTrack('syntax_error_details_opened', 'default');
}, { immediate:true });
watch(aiRepairVisible, (visible, previous) => {
  if (visible && !previous) trackAnalyticsEvent('ai_repair_button_shown', {
    feature_area:'ai', surface:'editor', macro_type:String(diagramType.value).toLowerCase() as MacroTypeValue,
  });
});
async function minimize() { setMinimized(true); detailsTrack('syntax_error_details_minimized'); await nextTick(); restoreButton.value?.focus(); }
async function restore() { setMinimized(false); detailsTrack('syntax_error_details_opened','restored'); await nextTick(); minimizeButton.value?.focus(); }
async function copy(target: 'error'|'ai_prompt') {
  if (copyBusy.value || !error.value) return;
  copyBusy.value = true; copied.value = ''; copyHint.value = ''; clearTimeout(feedbackTimer);
  const copyType = diagramType.value;
  const copyRevision = session.state.revision;
  const payload = target === 'error' ? errorText(diagramType.value,error.value) : repairPrompt(diagramType.value,error.value,session.code.value);
  let success = false;
  try { success = await writeClipboard(payload); } catch { /* Neutral failure feedback. */ }
  if (disposed) return;
  session.track('syntax_error_copied', { macro_type:String(copyType).toLowerCase() as MacroTypeValue, repair_source_revision:copyRevision,
    error_copy_target:target, error_copy_outcome:success ? 'copied' : 'failed',
    ...(target === 'ai_prompt' ? { error_copy_prompt_version:'v1' } : {}) });
  copyBusy.value = false;
  if (copyRevision !== session.state.revision) return;
  if (success) copied.value = target; else copyHint.value = 'Couldn’t copy. Please try again.';
  feedbackTimer = setTimeout(() => { copied.value = ''; copyHint.value = ''; }, 2500);
}
const clearApplied = () => session.clearApplied();
onMounted(async () => {
  EventBus.$on('saved', clearApplied);
  try { const enabled = await isAiRepairEnabled(); if (!disposed) session.configure(enabled,props.aiRepairModel,props.aiRepairDisableReasoning); }
  catch { if (!disposed) session.configure(false); }
});
onBeforeUnmount(() => { disposed = true; clearTimeout(feedbackTimer); EventBus.$off('saved',clearApplied); session.dispose(); });
</script>
<style scoped>
.error-container { flex-shrink:0; font-size:13px; color:#fff; }
.error-heading { display:flex; align-items:center; justify-content:space-between; gap:8px; min-height:42px; padding:6px 10px; background:#0f172a; flex-wrap:wrap; }
.error-summary,.error-actions { display:flex; align-items:center; gap:10px; }
.error-summary { flex-wrap:wrap; }
.error-icon,.error-restore { display:grid; place-items:center; width:32px; height:32px; background:#dc2626; color:#fff; border-radius:5px; flex-shrink:0; }
svg { width:18px; height:18px; }
button { border:0; cursor:pointer; font:inherit; border-radius:4px; }
button:focus-visible { outline:2px solid #60a5fa; outline-offset:2px; }
.error-actions button { background:transparent; color:#e2e8f0; padding:6px; }
.error-actions button:hover { background:#334155; }
.error-actions button.copied { color:#bbf7d0; }
.error-actions .copy-error { width:128px; }
.error-actions .copy-ai { width:144px; }
button:disabled { opacity:.5; cursor:default; }
.error-output { display:block; max-height:128px; overflow:auto; padding:4px 12px; background:#334155; line-height:24px; }
pre { margin:0; font:inherit; white-space:pre-wrap; overflow-wrap:anywhere; }
.error-hint { display:block; padding:4px 12px; background:#334155; color:#cbd5e1; }
.repair-cta { background:#2563eb; color:#fff; padding:5px 10px; }
.ready-status { color:#bbf7d0; }
.error-restore-slot { position:absolute; left:8px; bottom:calc(100% + 8px); }
.error-restore { width:28px; height:28px; padding:0; }
.repair-applied { min-height:40px; display:flex; align-items:center; justify-content:space-between; gap:12px; padding:4px 20px; color:#166534; background:#fff; border-top:1px solid #e5e7eb; font-size:12px; }
.applied-summary { margin-left:24px; }
.repair-applied button { background:transparent; color:#2563eb; padding:6px 10px; }
.sr-only { position:absolute; width:1px; height:1px; padding:0; margin:-1px; overflow:hidden; clip:rect(0,0,0,0); white-space:nowrap; border:0; }
@media(max-width:640px) { .error-actions { margin-left:auto; } .applied-summary { margin-left:12px; } }
</style>
