<template>
  <div v-if="error" :class="minimized ? 'error-restore-slot' : 'error-container'"
    :data-testid="minimized ? undefined : 'syntax-error-details'">
    <output v-if="!minimized && detailsOpen" id="diagram-error-details" class="error-output" name="diagram-error" for="editor">
      <pre>{{ String(error) }}</pre>
    </output>
    <div class="error-heading">
      <button v-if="!minimized" type="button" class="error-summary" data-testid="error-summary"
        :aria-expanded="detailsOpen" aria-controls="diagram-error-details" @click="detailsOpen = !detailsOpen">
        <ExclamationTriangleIcon aria-hidden="true" />
        <span>
          <strong>Syntax error{{ line ? ' · Line ' + line : '' }}<ChevronUpIcon aria-hidden="true" /></strong>
          <span class="reason" :title="reason">{{ reason }}</span>
        </span>
      </button>
      <div v-if="showRepair || minimized" :class="{ 'repair-group': showRepair }">
        <button v-if="minimized" ref="restoreButton" type="button" class="error-restore"
          aria-label="Show error details" title="Show error details" aria-expanded="false" @click="restore">
          <ExclamationTriangleIcon aria-hidden="true" />
        </button>
        <button v-if="aiRepairVisible" ref="repairButton" type="button" data-testid="ai-repair-button" class="repair-cta" @click="session.request('manual')">
          <SparklesIcon aria-hidden="true" />AI Repair
        </button>
        <template v-if="preparing">
          <span class="status" role="status" data-testid="repair-status"><SparklesIcon aria-hidden="true" />{{ progress }}</span>
          <span class="progress" aria-hidden="true"></span>
          <button type="button" @click="session.cancelRequest">Cancel</button>
        </template>
        <template v-if="state.phase === 'failed'">
          <span class="status" role="status" data-testid="repair-status"><ArrowPathIcon aria-hidden="true" />{{ state.failureMessage }}</span>
          <button type="button" class="apply" @click="session.request('manual')">Retry</button>
          <button type="button" class="dismiss" @click="dismissFailure">Dismiss</button>
        </template>
        <button v-if="showRepair && state.phase !== 'ready' && !minimized" type="button" role="switch"
          :aria-checked="autoRepairEnabled" title="Suggest fixes after pasting code" @click="toggleAuto">
          Auto repair<span class="toggle"></span>
        </button>
        <span v-if="state.phase === 'ready'" class="status" role="status" data-testid="repair-status">
          <SparklesIcon aria-hidden="true" />AI fix ready
        </span>
        <RepairSuggestion v-if="state.candidate" :key="state.sessionId" :compact="minimized" :line="line" />
        <template v-if="state.phase === 'ready'">
          <button type="button" @click="session.openDiff">View changes</button>
          <button type="button" class="apply" :disabled="state.applying" @click="session.apply">Apply fix</button>
          <button type="button" class="dismiss" :disabled="state.applying" @click="session.dismiss">Dismiss</button>
        </template>
      </div>
      <div v-if="!minimized" class="error-actions">
        <button type="button" class="copy-error" :class="{ copied: copied === 'error' }" :disabled="copyBusy"
          title="Copy diagram type, error location and details" @click="copy('error')">
          <DocumentDuplicateIcon aria-hidden="true" />{{ copied === 'error' ? 'Error copied' : 'Copy error' }}
        </button>
        <button type="button" class="copy-ai" :class="{ copied: copied === 'ai_prompt' }" :disabled="copyBusy"
          title="Copy a repair prompt with the error and full DSL" @click="copy('ai_prompt')">
          <ClipboardDocumentIcon aria-hidden="true" />{{ copied === 'ai_prompt' ? 'Prompt copied' : 'Copy for AI' }}
        </button>
        <button ref="minimizeButton" type="button" aria-label="Minimize error bar" title="Minimize error bar" @click="minimize">
          <MinusIcon aria-hidden="true" />
        </button>
      </div>
    </div>
    <span v-if="copyHint" class="error-hint" role="status">{{ copyHint }}</span>
    <span class="sr-only" role="status">{{ copied ? (copied === 'error' ? 'Error copied' : 'Prompt copied') : '' }}</span>
  </div>
  <div v-else-if="state.phase === 'applied'" :ref="feedbackClearance" :class="{ 'error-restore-slot': minimized }">
    <div class="repair-applied" role="status">
      <CheckCircleIcon aria-hidden="true" /><strong>Fix applied</strong><span>{{ appliedSummary }}</span>
      <button type="button" @click="session.undo"><ArrowUturnLeftIcon aria-hidden="true" />Undo fix</button>
    </div>
  </div>
</template>
<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, watch, nextTick } from 'vue';
import { useStore } from 'vuex';
import {
  ArrowPathIcon, ArrowUturnLeftIcon, CheckCircleIcon, ChevronUpIcon, ClipboardDocumentIcon,
  DocumentDuplicateIcon, ExclamationTriangleIcon, MinusIcon, SparklesIcon,
} from '@heroicons/vue/24/outline';
import RepairSuggestion from '@/features/autoRepair/RepairSuggestion.vue';
import { useSustainedFlag } from '@/composables/useSustainedFlag';
import { AI_REPAIR_ARM_DELAY_MS } from '@/components/aiRepairArming';
import { isAiRepairEnabled } from '@/apis/aiTitleFeatureFlag';
import { getRepairSession, REPAIR_TYPES } from '@/features/autoRepair/session';
import { autoRepairEnabled, setAutoRepairEnabled, useErrorBarPreference } from '@/features/autoRepair/preferences';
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
const state = session.state;
const error = computed(() => store.state.error);
const diagramType = computed(() => store.state.diagram.diagramType);
const aiRepairArmed = useSustainedFlag(error, AI_REPAIR_ARM_DELAY_MS);
const { minimized, setMinimized } = useErrorBarPreference();
const detailsOpen = ref(false);
const line = computed(() => String(error.value).match(/\bline\s*:?\s*(\d+)/i)?.[1]);
const reason = computed(() => {
  const lines = String(error.value).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const diagnostic = lines[0]?.match(/^(?:Sequence )?syntax error:\s*at line \d+, column \d+:\s*(.+)/i);
  return diagnostic?.[1] || lines.find(s => /^(?:expect|unexpected|missing|invalid)/i.test(s))
    || lines[0]?.replace(/^(?:Error: )?(?:Parse|Syntax|Lexical) error on line \d+:?\s*/i, '')
    || lines[1] || lines[0];
});
const preparing = computed(() => ['preparing', 'previewing'].includes(state.phase));
const progress = computed(() => state.phase === 'previewing' ? 'Checking fix…'
  : line.value ? 'Fixing line ' + line.value + '…' : 'Fixing syntax…');
const aiRepairVisible = computed(() => !minimized.value && state.phase === 'idle'
  && !!error.value && aiRepairArmed.value && state.featureEnabled && REPAIR_TYPES.includes(diagramType.value));
const showRepair = computed(() => aiRepairVisible.value || preparing.value || state.phase === 'ready' || state.phase === 'failed');
function toggleAuto() {
  setAutoRepairEnabled(!autoRepairEnabled.value);
  trackAnalyticsEvent('ai_repair_auto_setting_changed', {
    feature_area: 'ai', surface: 'editor', macro_type: String(diagramType.value).toLowerCase() as MacroTypeValue,
    auto_repair_enabled: autoRepairEnabled.value,
  });
}
const copyBusy = ref(false), copied = ref(''), copyHint = ref('');
const restoreButton = ref<HTMLButtonElement>(), minimizeButton = ref<HTMLButtonElement>();
const repairButton = ref<HTMLButtonElement>();
async function dismissFailure() {
  session.dismissFailure(minimized.value);
  await nextTick();
  const target = minimized.value ? restoreButton : repairButton;
  target.value?.focus({ preventScroll: true });
}
let feedbackTimer: ReturnType<typeof setTimeout> | undefined;
let disposed = false;
let lastAppliedSummary = 'Code updated';
watch(() => session.state.phase, phase => {
  if (phase === 'ready') {
    const changes = buildDiffRows(state.original, state.candidate).rows.filter(row => row.hasChange);
    const first = changes[0];
    lastAppliedSummary = changes.length === 1
      ? `Line ${first.repairedLineNumber ?? first.originalLineNumber} updated`
      : `${changes.length} lines updated`;
  }
});
const appliedSummary = computed(() => session.state.phase === 'applied' ? lastAppliedSummary : '');
const detailsTrack = (event: 'syntax_error_details_opened' | 'syntax_error_details_minimized', reason?: 'default'|'restored') => trackAnalyticsEvent(event, {
  feature_area:'ai', surface:'editor', macro_type:String(diagramType.value).toLowerCase() as MacroTypeValue,
  ...(reason ? { error_details_reason:reason } : {}),
});
// The editor and renderer may report different diagnostics for the same revision.
watch(() => state.revision, () => { detailsOpen.value = false; });
watch(error, (value, previous) => {
  if (!value) detailsOpen.value = false;
  if (!!value !== !!previous) { copied.value = ''; copyHint.value = ''; }
  if (value && !previous && !minimized.value) detailsTrack('syntax_error_details_opened', 'default');
}, { immediate:true });
watch(aiRepairVisible, (visible, previous) => {
  if (visible && !previous) trackAnalyticsEvent('ai_repair_button_shown', {
    feature_area:'ai', surface:'editor', macro_type:String(diagramType.value).toLowerCase() as MacroTypeValue,
  });
});
async function minimize() { detailsOpen.value = false; setMinimized(true); detailsTrack('syntax_error_details_minimized'); await nextTick(); restoreButton.value?.focus(); }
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
.error-container, .error-restore-slot { color: #172b4d; font-size: 13px; line-height: 20px; }
.error-container { border-top: 1px solid #dbe1e8; background: #fff; }
.error-restore-slot { position: absolute; left: 8px; bottom: calc(100% + 8px); }
/* The draft prompt also docks at bottom-left. Keep both choices reachable. */
:global(body:has(#syntax-error-box :is(.error-container, .error-restore-slot, .repair-applied)) [data-zenuml-draft-banner]) {
  inset: 64px 16px auto auto !important;
}
:global(body:has(.code-diff-overlay.has-preview) [data-zenuml-draft-banner]) { visibility: hidden; }
.error-heading, .error-actions, .repair-group, .status, .repair-applied, button, strong { display: flex; align-items: center; gap: 8px; }
.error-heading { min-height: 71px; padding: 8px 16px; flex-wrap: wrap; box-sizing: border-box; }
.error-restore-slot .error-heading { padding: 0; min-height: 0; flex-wrap: nowrap; }
svg { width: 16px; height: 16px; flex: none; }
button { background: transparent; border: 0; padding: 0 10px; height: 28px; cursor: pointer; font: inherit; color: inherit; border-radius: 4px; justify-content: center; white-space: nowrap; }
button:hover { background: #f1f4f8; }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
button:disabled { opacity: .5; cursor: default; }
.error-summary { width: 232px; max-width: 100%; padding: 4px; height: auto; text-align: left; gap: 12px; justify-content: flex-start; }
.error-summary > svg { width: 19px; height: 19px; color: #cf2525; }
.error-summary > span { min-width: 0; }
strong, .status, .repair-cta, .apply { font-size: 14px; font-weight: 600; }
.error-summary[aria-expanded=true] strong svg { transform: rotate(180deg); }
.reason { color: #42526e; display: block; overflow: hidden; text-overflow: ellipsis; margin-top: 4px; }
.error-restore { width: 28px; padding: 0; background: #dc2626; color: white; }
.error-restore:hover { background: #b91c1c; }
.error-restore svg { width: 18px; height: 18px; }
.repair-group { padding: 3px 6px; gap: 6px; border-radius: 6px; background: #f4f1ff; border: 1px solid #d3cbf7; color: #5c45b8; }
.status, .repair-cta { padding: 0 12px; white-space: nowrap; }
.status svg, .repair-cta svg { width: 22px; height: 22px; }
.repair-group button:not(.error-restore):hover { background: #e8e3ff; }
.repair-group .apply { background: #fff; border: 1px solid #7054d3; padding: 0 12px; }
.repair-group .dismiss, button[role=switch] { color: #172b4d; }
.error-restore-slot .repair-group { box-shadow: 0 2px 8px #091e4221; gap: 3px; padding-left: 3px; }
.error-restore-slot .repair-group .error-restore { color: #cf2525; background: transparent; border-right: 1px solid #d3cbf7; border-radius: 0; width: 36px; margin-right: 4px; }
.error-restore-slot .repair-group .error-restore:hover { background: #fee2e2; }
.error-restore-slot .repair-group .status { padding: 0 5px; }
.error-restore-slot .repair-group button:not(.error-restore) { padding: 0 8px; }
button[role=switch]::before { content: ''; height: 20px; width: 1px; background: #d3cbf7; margin: 0 6px 0 -12px; }
.toggle { display: block; width: 32px; height: 18px; border-radius: 12px; padding: 2px; box-sizing: border-box; background: #788397; }
.toggle::after { content: ''; display: block; width: 14px; height: 14px; border-radius: 50%; background: white; }
[aria-checked=true] .toggle { background: #5c45b8; }
[aria-checked=true] .toggle::after { transform: translateX(14px); }
.progress { overflow: hidden; width: 76px; height: 4px; border-radius: 4px; background: #d9cef8; }
.progress::after { content: ''; display: block; background: #7054d3; height: 100%; width: 45%; border-radius: inherit; }
@media (prefers-reduced-motion: no-preference) { .progress::after { animation: slide 1.1s ease-in-out infinite alternate; } }
@keyframes slide { to { transform: translateX(122%); } }
.error-actions { margin-left: auto; color: #42526e; }
.error-actions button.copied { color: #166534; }
.error-output { display: block; max-height: 128px; overflow: auto; padding: 10px 20px; background: #f7f8fa; }
pre { margin: 0; font: 13px/20px monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.error-hint { display: block; padding: 4px 16px; background: #f7f8fa; color: #42526e; }
.repair-applied { font-size: 13px; padding: 6px 16px; color: #166534; background: #effbf3; border: 1px solid #b2dfc5; border-radius: 6px; }
.repair-applied span { margin: 0 12px; }
.repair-applied button { margin-left: auto; color: #166534; font-weight: 600; }
.repair-applied button:hover { background: #daf5e6; }
.sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0,0,0,0); white-space: nowrap; border: 0; }
</style>
