import { computed, effectScope, reactive, watch } from 'vue';
import type { Store } from 'vuex';
import { DiagramType } from '@/model/Diagram/Diagram';
import { getCodeFromDiagram, getStoreUpdateAction } from '@/model/Diagram/DiagramTypeConfig';
import { AI_REPAIR_ARM_DELAY_MS } from '@/components/aiRepairArming';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import type { AnalyticsEventName, MacroTypeValue } from '@/utils/analytics/catalog';
import type { AnalyticsProperties } from '@/utils/analytics/types';
import { AI_REPAIR_MODEL_STORAGE_KEY, AI_REPAIR_RETRY_MODEL, DEFAULT_AI_REPAIR_MODEL, resolveConfiguredAiModel } from '@/utils/aiModelConfig';
import { autoRepairEnabled } from './preferences';
import { runRepairJob, RepairJobError, REPAIR_TIMEOUT_MS, REPAIR_POLL_MS } from './repairJob';
import { validateRepairCandidate } from './validateCandidate';
import uuid from '@/utils/uuid';

// Initial, source-controlled experiment threshold. Kept out of UI copy so the
// distribution (paste_chars/paste_lines) can inform a later adjustment.
export const LARGE_PASTE_LINES = 10;
export const LARGE_PASTE_CHARS = 500;
export const REPAIR_TYPES = [DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml, DiagramType.OpenApi];
type Trigger = 'manual' | 'paste';
type Snapshot = { code: string; type: DiagramType; doc: object; documentId: string; revision: number };
const sessions = new WeakMap<Store<any>, RepairSession>();
export type RepairSession = ReturnType<typeof createRepairSession>;

// Model output often loses the final newline. Preserve the editor's line
// endings before validation so preview, diff and the applied text all agree.
function matchSourceLineEndings(source: string, candidate: string): string {
  const eol = source.match(/\r?\n/)?.[0] ?? '\n';
  const normalized = candidate.replace(/\r?\n/g, eol);
  if (source.endsWith('\n') && !normalized.endsWith('\n')) return normalized + eol;
  if (!source.endsWith('\n') && normalized.endsWith('\n')) return normalized.slice(0, -eol.length);
  return normalized;
}

export function getRepairSession(store: Store<any>): RepairSession {
  let session = sessions.get(store);
  if (!session) { session = createRepairSession(store); sessions.set(store, session); }
  return session;
}

function createRepairSession(store: Store<any>) {
  const scope = effectScope(true);
  const state = reactive({ phase: 'idle' as 'idle' | 'preparing' | 'previewing' | 'ready' | 'failed' | 'applied',
    candidate: '', original: '', sessionId: '', trigger: 'manual' as Trigger,
    reviewOpen: false, reviewView: 'preview' as 'preview' | 'diff',
    reviewPath: 'direct' as NonNullable<AnalyticsProperties['repair_review_path']>,
    applying: false, revision: 0, startedAt: 0,
    featureEnabled: false, failureMessage: '', metrics: {} as Partial<AnalyticsProperties> });
  const type = computed<DiagramType>(() => store.state.diagram.diagramType);
  const code = computed(() => getCodeFromDiagram(store.state.diagram, type.value));
  let snapshot: Snapshot | null = null;
  let pendingPaste: Snapshot | null = null;
  let attemptedRevision = -1;
  let controller: AbortController | null = null;
  let armTimer: ReturnType<typeof setTimeout> | undefined;
  let previewTimer: ReturnType<typeof setTimeout> | undefined;
  let applying = false;
  let disposed = false;
  let undoSnapshot: { original: string; repaired: string; revision: number; doc: object; type: DiagramType } | null = null;
  let model: string | undefined;
  let disableReasoning: boolean | undefined;
  const currentSnapshot = (): Snapshot => ({ code: code.value, type: type.value, doc: store.state.diagram, documentId: String(store.state.diagram.id || ''), revision: state.revision });
  const matches = (s: Snapshot | null) => !!s && s.revision === state.revision && s.doc === store.state.diagram && s.documentId === String(store.state.diagram.id || '') && s.type === type.value && s.code === code.value;
  const base = (): AnalyticsProperties => ({ feature_area: 'ai', surface: 'editor', macro_type: String(type.value).toLowerCase() as MacroTypeValue,
    repair_session_id: state.sessionId || undefined, repair_trigger: state.trigger,
    repair_source_revision: state.revision, auto_repair_enabled: autoRepairEnabled.value });
  const track = (event: AnalyticsEventName, properties: Partial<AnalyticsProperties> = {}) => trackAnalyticsEvent(event, { ...base(), ...properties });
  const stop = () => { controller?.abort(); controller = null; clearTimeout(previewTimer); previewTimer = undefined; };
  function reset() {
    stop(); snapshot = null; state.candidate = ''; state.reviewOpen = false; state.applying = false; state.phase = 'idle';
    state.sessionId = ''; state.failureMessage = ''; state.metrics = {};
  }
  function cancel(reason: NonNullable<AnalyticsProperties['repair_cancel_reason']>) {
    if (['preparing','previewing','ready'].includes(state.phase)) track('ai_repair_cancelled', { repair_cancel_reason: reason,
      duration_ms: Date.now() - state.startedAt, macro_type: String(snapshot?.type || type.value).toLowerCase() as MacroTypeValue });
    reset();
  }
  // Only forward registered timing and outcome fields from the repair job.
  function outcomeMetrics(overrides: Partial<AnalyticsProperties> = {}) {
    const m = { ...state.metrics, ...overrides };
    return {
      duration_ms: Date.now() - state.startedAt,
      poll_count: m.poll_count,
      poll_interval_ms: m.poll_interval_ms,
      timeout_budget_ms: m.timeout_budget_ms,
      backend_duration_ms: m.backend_duration_ms,
      backend_llm_duration_ms: m.backend_llm_duration_ms,
      repair_attempts: m.repair_attempts,
      ai_model: m.ai_model,
      reasoning_disabled: m.reasoning_disabled,
      retry_after_failure: m.retry_after_failure,
      failure_phase: m.failure_phase,
      backend_failure_kind: m.backend_failure_kind,
      backend_syntax_error_kind: m.backend_syntax_error_kind,
      start_http_status: m.start_http_status,
    };
  }
  function fail(reason: string, metrics: Partial<AnalyticsProperties> = {}) {
    stop();
    track('ai_repair_failed', { ...outcomeMetrics(metrics), failure_reason: reason });
    state.metrics = { failure_reason: reason, failure_phase: metrics.failure_phase };
    state.candidate = ''; state.phase = 'failed'; state.reviewOpen = false;
    state.failureMessage = 'Couldn’t prepare a fix';
  }
  async function request(trigger: Trigger = 'manual') {
    if (disposed || !state.featureEnabled || !REPAIR_TYPES.includes(type.value) || !store.state.error || !code.value.trim()
      || ['preparing','previewing','ready'].includes(state.phase)) return;
    const retry = state.phase === 'failed';
    const source = currentSnapshot(); snapshot = source; pendingPaste = null;
    state.original = source.code; state.candidate = ''; state.phase = 'preparing'; state.failureMessage = '';
    state.trigger = trigger; state.sessionId = uuid(); state.startedAt = Date.now();
    state.metrics = {}; state.applying = false; state.reviewPath = 'direct';
    const active = new AbortController(); controller = active;
    const selectedModel = retry ? AI_REPAIR_RETRY_MODEL : resolveConfiguredAiModel(AI_REPAIR_MODEL_STORAGE_KEY, model || DEFAULT_AI_REPAIR_MODEL);
    track('ai_repair_requested', { prompt_length: source.code.length, retry_after_failure: retry, ai_model: selectedModel,
      reasoning_disabled: disableReasoning, poll_interval_ms: REPAIR_POLL_MS, timeout_budget_ms: REPAIR_TIMEOUT_MS });
    try {
      const result = await runRepairJob({ code: source.code, error: String(store.state.error), type: source.type,
        model: selectedModel, disableReasoning, signal: active.signal });
      if (active.signal.aborted || !matches(source)) return;
      state.metrics = { ai_model: selectedModel, reasoning_disabled: disableReasoning, retry_after_failure: retry, ...result.metrics };
      // Parsing and rendering share the request's total time budget, including
      // a validator that never settles after the backend has completed.
      previewTimer = setTimeout(() => {
        if (matches(source) && ['preparing','previewing'].includes(state.phase)) fail('preview_timeout', { failure_phase:'timeout' });
      }, Math.max(1, REPAIR_TIMEOUT_MS - (Date.now() - state.startedAt)));
      const candidate = matchSourceLineEndings(source.code, result.code);
      if (candidate === source.code) { fail('no_change'); return; }
      state.phase = 'previewing';
      if (!await validateRepairCandidate(candidate, source.type)) {
        if (!active.signal.aborted && matches(source)) fail('candidate_invalid');
        return;
      }
      if (active.signal.aborted || !matches(source)) return;
      state.candidate = candidate;
    } catch (err) {
      if (active.signal.aborted || !matches(source)) return;
      fail(err instanceof RepairJobError ? err.reason : 'request_failed', err instanceof RepairJobError ? err.metrics : {});
    }
  }
  function schedule() {
    clearTimeout(armTimer);
    if (!store.state.error || !matches(pendingPaste)) return;
    armTimer = setTimeout(() => {
      if (matches(pendingPaste) && attemptedRevision !== state.revision && store.state.error && state.featureEnabled && autoRepairEnabled.value) {
        attemptedRevision = state.revision; void request('paste');
      }
    }, AI_REPAIR_ARM_DELAY_MS);
  }
  function recordPaste(text: string) {
    if (disposed) return;
    const lines = text.split(/\r?\n/).length;
    if (!REPAIR_TYPES.includes(type.value) || (lines < LARGE_PASTE_LINES && text.length < LARGE_PASTE_CHARS)) return;
    // Enabling automatic repair later must not submit an earlier paste.
    pendingPaste = autoRepairEnabled.value ? currentSnapshot() : null;
    track('ai_repair_paste_eligible', { repair_session_id: undefined, repair_trigger: 'paste',
      paste_chars: text.length, paste_lines: lines, repair_feature_enabled: state.featureEnabled });
    schedule();
  }
  scope.run(() => {
    watch([code, type, () => store.state.diagram, () => store.state.diagram.id], (now, before) => {
      if (!applying) cancel(now[2] !== before[2] || now[3] !== before[3] ? 'document_changed' : now[1] !== before[1] ? 'type_changed' : 'source_changed');
      state.revision++; pendingPaste = null; undoSnapshot = null; clearTimeout(armTimer);
    }, { flush: 'sync' });
    watch(() => store.state.error, (error) => {
      schedule();
      if (!error && !applying && ['preparing','previewing','ready'].includes(state.phase)) cancel('error_cleared');
    }, { flush: 'sync' });
    watch(autoRepairEnabled, enabled => {
      if (!enabled) { pendingPaste = null; clearTimeout(armTimer); if (state.trigger === 'paste' && ['preparing','previewing','ready'].includes(state.phase)) cancel('preference_disabled'); }
    }, { flush: 'sync' });
  });
  function previewReady(id: string) {
    if (id !== state.sessionId || state.phase !== 'previewing' || !matches(snapshot)) return;
    clearTimeout(previewTimer); state.phase = 'ready';
    track('ai_repair_succeeded', outcomeMetrics());
    track('ai_repair_suggestion_shown');
  }
  async function apply() {
    const source = snapshot;
    if (state.phase !== 'ready' || state.applying || !matches(source)) return;
    state.applying = true;
    const candidate = state.candidate;
    const valid = await validateRepairCandidate(candidate, type.value);
    // An older validation must not apply to a retry on the same source.
    if (!source || snapshot !== source || !matches(source) || state.phase !== 'ready') return;
    if (!valid) { state.applying = false; fail('candidate_invalid'); return; }
    track('ai_repair_applied', { result: 'applied_as_is', repair_review_path: state.reviewPath });
    applying = true;
    try {
      store.dispatch(getStoreUpdateAction(type.value), candidate);
      store.dispatch('updateError', null);
    } finally { applying = false; }
    undoSnapshot = { original: source.code, repaired: candidate, type: type.value, revision: state.revision, doc: store.state.diagram };
    stop(); snapshot = null; state.phase = 'applied'; state.candidate = ''; state.reviewOpen = false; state.applying = false;
  }
  function undo() {
    const previous = undoSnapshot;
    if (!previous || previous.revision !== state.revision || previous.doc !== store.state.diagram || previous.type !== type.value || previous.repaired !== code.value) return;
    track('ai_repair_undone');
    applying = true;
    try { store.dispatch(getStoreUpdateAction(type.value), previous.original); store.dispatch('updateError', null); }
    finally { applying = false; }
    undoSnapshot = null; state.phase = 'idle';
  }
  function dismiss() {
    if (state.phase !== 'ready') return;
    track('ai_repair_dismissed', { repair_dismiss_reason: 'dismiss_button', repair_review_path: state.reviewPath });
    reset();
  }
  function dismissFailure(minimized: boolean) {
    if (state.phase !== 'failed') return;
    track('ai_repair_failure_dismissed', {
      repair_dismiss_reason: 'dismiss_button', error_bar_minimized: minimized,
      failure_reason: state.metrics.failure_reason, failure_phase: state.metrics.failure_phase,
    });
    // Preserve attemptedRevision so the same paste cannot re-arm after dismissal.
    pendingPaste = null;
    reset();
  }
  function openReview(view: 'preview' | 'diff', from: 'bar' | 'thumbnail' = 'bar') {
    if (state.phase !== 'ready' || !matches(snapshot) || (state.reviewOpen && state.reviewView === view)) return;
    const source = state.reviewOpen ? 'switch' : from;
    state.reviewPath = state.reviewPath === 'direct' || state.reviewPath === view ? view : 'both';
    state.reviewView = view;
    state.reviewOpen = true;
    track(view === 'preview' ? 'ai_repair_preview_opened' : 'ai_repair_diff_opened', { repair_review_source: source });
  }
  return { state, type, code, track, request, recordPaste, previewReady, apply, undo, dismiss, dismissFailure,
    previewFailed: (id: string) => { if (id === state.sessionId && state.phase === 'previewing' && matches(snapshot)) fail('preview_failed'); },
    configure: (enabled: boolean, configuredModel?: string, reasoning?: boolean) => { state.featureEnabled = enabled; model = configuredModel; disableReasoning = reasoning; if (!enabled) cancel('preference_disabled'); schedule(); },
    cancelRequest: () => { if (state.phase === 'preparing' || state.phase === 'previewing') cancel('user_cancelled'); },
    openPreview: (from?: 'bar' | 'thumbnail') => openReview('preview', from),
    openDiff: () => openReview('diff'),
    closeReview: () => { state.reviewOpen = false; },
    clearApplied: () => { undoSnapshot = null; if (state.phase === 'applied') state.phase = 'idle'; },
    dispose: () => { if (disposed) return; disposed = true; clearTimeout(armTimer); cancel('editor_closed'); scope.stop(); sessions.delete(store); },
  };
}
