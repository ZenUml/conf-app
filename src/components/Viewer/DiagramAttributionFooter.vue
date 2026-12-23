<template>
  <footer v-if="attribution" ref="root" class="diagram-attribution" :class="{ open }" data-testid="diagram-attribution"
    :style="open && reserve ? { marginTop: reserve + 'px' } : undefined">
    <div ref="containerRef" class="authors">
      <template v-if="settled">
        <button v-if="hasNames" ref="triggerRef" type="button" class="line" aria-haspopup="true" :aria-expanded="open"
          :title="edited ? 'See everyone who edited this diagram' : undefined" @click="toggleList">
          <span class="people" data-testid="attribution-people">
            <AuthorCircle v-for="id in circles" :key="id" :account-id="id" :name="names[id]" />
            <span v-if="people.length > circles.length" class="more" aria-hidden="true">+{{ people.length - circles.length }}</span>
          </span>
          <span class="full" data-testid="attribution-full">{{ line.full }}</span>
          <span class="short" data-testid="attribution-short">{{ line.short }}</span>
        </button>
        <p v-else class="line">
          <span class="full" data-testid="attribution-full">{{ line.full }}</span>
          <span class="short" data-testid="attribution-short">{{ line.short }}</span>
        </p>
      </template>
      <section v-if="open" ref="menuRef" class="list" aria-label="Created and edited by" data-testid="attribution-list">
        <h3>Created and edited by</h3>
        <ul>
          <li v-for="person in list" :key="person.id">
            <AuthorCircle :account-id="person.id" :name="names[person.id]" />
            <div>
              <strong>{{ names[person.id] || 'Unknown author' }}</strong>
              <span v-for="note in person.notes" :key="note">{{ note }}</span>
            </div>
          </li>
        </ul>
        <p v-if="note" role="status" data-testid="attribution-note">{{ note }}</p>
        <button type="button" data-testid="attribution-history" @click="openHistory">View version history</button>
      </section>
    </div>
    <span v-if="summary && summary.audienceCount > 0" class="views" data-testid="attribution-views">{{ summary.audienceCount }} view{{ summary.audienceCount === 1 ? '' : 's' }}</span>
  </footer>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { editorsFromVersions, type DiagramAttribution, type DiagramEditor } from '@/model/DiagramAttribution';
import { loadAuthorNames, rememberedAuthorNames } from '@/services/authorNames';
import { RemoteCallError } from '@/utils/remoteCallError'
import { getDiagramImpact, registerDiagramImpactView, type DiagramImpactSummary } from '@/services/DiagramImpact';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { DWELL_GATE_THRESHOLDS, qualifiesForDwell } from '@/components/Viewer/diagramDwellGate';
import { getGateTelemetry } from '@/utils/renderGate/maybeGateViewerRender';
import { dateLabel, dayLabel } from './versionLabels';
import { useMenuPopover } from './useMenuPopover';
import AuthorCircle from './AuthorCircle.vue';

// How long the row may stay empty before it shows the dates without names.
const NAMES_TIMEOUT_MS = 5000;

const props = defineProps<{
  attribution: DiagramAttribution | null;
  macroType: string;
  ready: boolean;
  /** The diagram is painted and on screen: names are looked up from here on. */
  drawn?: boolean;
  // The diagram itself. The gate observed the 29px footer until 2026-09-02,
  // so a tall diagram read in full registered nothing: measured over 19 days
  // and four tenants, 4,429 of 41,844 rendered footers (10.6%) ever reached
  // the 3s dwell, and the rate split 4.2% (sequence) to 26.0% (graph) by how
  // tall the macro tends to be. Optional so a caller without a diagram node
  // keeps the old target rather than losing the gate entirely.
  diagramHost?: () => HTMLElement | null;
}>();
const emit = defineEmits<{ history: [] }>();
const root = ref<HTMLElement>();
const summary = ref<DiagramImpactSummary>();
let observer: IntersectionObserver | undefined;
// Which element the gate ended up watching. `getCaptureNode()` returns null
// while the load-failed panel is mounted, and the `?? root.value` fallback
// would then silently restore the 29px footer target this release replaces.
// The value rides the registration events so that reversion is visible in
// production instead of being indistinguishable from the fix working.
let gateTarget: 'diagram' | 'footer' = 'footer';
let timer: ReturnType<typeof setTimeout> | undefined;
let registered = false;
let intersecting = false;

// Everyone who edited, read when the reader opens the list. The diagram itself
// comes with its creator and latest editor only.
const editors = ref<DiagramEditor[]>([]);
const note = ref('');
const edited = computed(() => {
  const { createdByAccountId, lastUpdatedByAccountId, updatedAt } = props.attribution ?? {};
  return Boolean(updatedAt || (lastUpdatedByAccountId && lastUpdatedByAccountId !== createdByAccountId));
});
// Creator, latest editor, then everyone else by their latest edit.
const people = computed(() => {
  const { createdByAccountId, lastUpdatedByAccountId } = props.attribution ?? {};
  return [...new Set([createdByAccountId, lastUpdatedByAccountId, ...editors.value.map(editor => editor.accountId)])]
    .filter((id): id is string => !!id);
});
const circles = computed(() => people.value.slice(0, 3));
// Names already read in this tab need no wait.
const names = ref(rememberedAuthorNames(people.value));
const settled = ref(people.value.every(id => id in names.value));
const hasNames = computed(() => people.value.some(id => names.value[id]));
// Content that never reports a paint (AsyncAPI, a syntax error) counts after the 3s dwell.
const dwelled = ref(false);

const line = computed(() => {
  const { createdByAccountId: creatorId = '', lastUpdatedByAccountId: editorId = '', createdAt, updatedAt } = props.attribution ?? {};
  const creator = names.value[creatorId];
  const editor = names.value[editorId];
  const phrase = (verb: string, name?: string, date?: string) =>
    name ? [`${verb} by ${name}`, date].filter(Boolean).join(', ') : date && `${verb} ${date}`;
  // Entries cached before dates were kept have two people and no dates.
  if (!updatedAt && (!editorId || editorId === creatorId)) {
    return { full: phrase('Created', creator, dayLabel(createdAt)), short: phrase('Created', creator, dayLabel(createdAt, true)) };
  }
  return {
    full: [
      phrase('Created', creator, creator ? '' : dayLabel(createdAt)),
      phrase('Last updated', editorId === creatorId ? '' : editor, dayLabel(updatedAt)),
    ].filter(Boolean).join(' · '),
    short: phrase('Updated', editor, dayLabel(updatedAt, true)),
  };
});

const list = computed(() => {
  const { createdByAccountId, createdAt, lastUpdatedByAccountId, updatedAt } = props.attribution ?? {};
  return people.value.map(id => {
    const editor = editors.value.find(({ accountId }) => accountId === id);
    const last = dateLabel(editor?.lastEditedAt);
    return {
      id,
      notes: [
        id === createdByAccountId && createdAt && `Created ${dateLabel(createdAt)}`,
        editor
          ? (editor.edits === 1 ? `Edited once · ${last}` : `Edited ${editor.edits} times · last ${last}`)
          : id === lastUpdatedByAccountId && updatedAt && `Last edited ${dateLabel(updatedAt)}`,
      ].filter((note): note is string => !!note),
    };
  });
});

const { open, containerRef, triggerRef, menuRef, toggle, dismiss } = useMenuPopover(() => {});
// The viewer closes one layer per Escape and asks whether the list is open.
defineExpose({ open });
// The list opens upward. A frame too short for it grows by the missing height.
const reserve = ref(0);
watch([open, list, note], () => {
  const canvas = root.value?.closest('.viewer-canvas');
  if (!menuRef.value || !canvas) return;
  const missing = Math.ceil(canvas.getBoundingClientRect().top - menuRef.value.getBoundingClientRect().top) + 8;
  reserve.value = Math.max(0, reserve.value + missing);
}, { flush: 'post' });
function toggleList() {
  reserve.value = 0;
  toggle();
  if (open.value) void loadEditors();
}
// The diagram was refreshed in place after another save.
watch(() => props.attribution?.updatedAt, () => { editors.value = []; note.value = ''; });
const LOADING = 'Loading everyone who edited…';
async function loadEditors() {
  if (!props.attribution || !edited.value || editors.value.length || note.value === LOADING) return;
  note.value = LOADING;
  try {
    const { versionHistory } = await import('@/utils/versionHistory');
    const { versions, cursor } = await versionHistory(props.attribution.customContentId).list();
    const found = editorsFromVersions(versions);
    Object.assign(names.value, await loadAuthorNames([...new Set([...people.value, ...found.map(editor => editor.accountId)])]));
    editors.value = found;
    note.value = cursor ? 'Latest 50 versions. Other people may have edited earlier.' : '';
  } catch {
    // Not retried: opening the list again asks again.
    note.value = 'Could not load everyone who edited. There may be others.';
  }
}
function openHistory() {
  dismiss();
  emit('history');
}

let shownReported = false;
let summaryAnswered = false;
function reportShown() {
  if (shownReported || !settled.value || !summaryAnswered || !(hasNames.value || summary.value)) return;
  shownReported = true;
  const { createdByAccountId, lastUpdatedByAccountId: editorId } = props.attribution ?? {};
  // The denominator of the audience funnel. Without the render gate on it, a
  // shown count cannot be read as a chance to register: measured
  // 2026-08-15..09-02 on the two customer tenants, 54.8% of `macro_viewed`
  // carried `render_gate: 'background'` with `visible_at_boot: false`, and
  // only 18.4% involved the macro entering the viewport at all. `{}` on an
  // ungated render. Until 2026-12 this fired at mount, on screen or not; the
  // names now wait for the drawn diagram, and so does this event.
  trackAnalyticsEvent('diagram_attribution_shown', { feature_area: 'diagram_impact', surface: 'viewer', macro_type: props.macroType as any, has_last_updated_by: Boolean(editorId && editorId !== createdByAccountId && names.value[editorId]), has_audience_count: Boolean(summary.value), ...getGateTelemetry() });
}

const unknownPeople = computed(() => props.drawn || dwelled.value
  ? people.value.filter(id => !(id in names.value)).join(' ') : '');
let timeout: ReturnType<typeof setTimeout> | undefined;
watch(unknownPeople, async unknown => {
  if (!unknown) return;
  timeout = setTimeout(() => { settled.value = true; }, NAMES_TIMEOUT_MS);
  Object.assign(names.value, await loadAuthorNames(people.value));
  clearTimeout(timeout);
  settled.value = true;
  reportShown();
}, { immediate: true });

async function loadSummary() {
  if (props.attribution) {
    try {
      const loaded = await getDiagramImpact(props.attribution.customContentId);
      summary.value ??= loaded;
    } catch { /* non-critical */ }
  }
  summaryAnswered = true;
  reportShown();
}

/**
 * Why a registration request failed, without any response text: the HTTP status, and the
 * backend's own error code when the body is `{"error":"<snake_case code>"}` (for example
 * `no_user_credential`, `content_unavailable`). `http_error` for any other body; without a
 * status, `network` for a fetch TypeError (also one rebuilt by the Forge bridge, which keeps
 * `error_name: 'TypeError'`) and `bridge_error` (with `error_name`) otherwise.
 */
function registrationFailureDetail(error: unknown): { http_status?: number; error_code: string; error_name?: string } {
  if (!(error instanceof RemoteCallError)) {
    // A fetch that never got a response is a TypeError. Anything else without a status was
    // rejected by the Forge bridge (a reserved 401, a non-JSON gateway body): not a dropped
    // connection, so it keeps its name instead.
    if (error instanceof TypeError) return { error_code: 'network' };
    const name = error instanceof Error ? error.name : undefined;
    // A fetch TypeError raised on the host side of the Forge bridge keeps its name but fails
    // `instanceof` here, because it was rebuilt in this iframe. It is still a request that got
    // no response, so count it as `network`; the kept name marks that it crossed the bridge.
    // 2026-12-14: 6 such events on two sites that logged ConnectionClosedError and
    // TimeoutError the same week, all filed as bridge_error.
    if (name === 'TypeError') return { error_code: 'network', error_name: name };
    return { error_code: 'bridge_error', ...(name ? { error_name: name.slice(0, 64) } : {}) };
  }
  return { http_status: error.status, error_code: error.errorCode ?? 'http_error' };
}

async function qualify() {
  if (registered || !props.attribution || document.visibilityState !== 'visible') return;
  registered = true;
  // Which path armed the timer. `false` means the ready-watcher fired it with
  // no viewport check, the over-count this release removes; the property makes
  // the size of that population readable before and after.
  const wasIntersecting = intersecting;
  try {
    const registeredSummary = await registerDiagramImpactView(props.attribution.customContentId);
    summary.value = {
      ...summary.value,
      audienceCount: registeredSummary.audienceCount,
      viewerRelation: summary.value?.viewerRelation ?? 'viewer',
    };
    if (registeredSummary.result === 'write_failed') {
      // 200, but no row was written. Counting it as a success would overstate
      // registrations by exactly the population that failed to register.
      trackAnalyticsEvent('diagram_audience_registration_failed', { feature_area: 'diagram_impact', surface: 'viewer', macro_type: props.macroType as any, was_intersecting: wasIntersecting, gate_target: gateTarget, error_code: 'write_failed', ...getGateTelemetry() });
      return;
    }
    // The backend result separates a counted registration from the creator's own
    // view ('excluded_contributor', no audience row written). Absent on a
    // response from an older backend, so omit rather than guess.
    trackAnalyticsEvent('diagram_audience_registration_succeeded', { feature_area: 'diagram_impact', surface: 'viewer', macro_type: props.macroType as any, was_intersecting: wasIntersecting, gate_target: gateTarget, ...(registeredSummary.result ? { result: registeredSummary.result } : {}), ...getGateTelemetry() });
  } catch (error) {
    trackAnalyticsEvent('diagram_audience_registration_failed', { feature_area: 'diagram_impact', surface: 'viewer', macro_type: props.macroType as any, was_intersecting: wasIntersecting, gate_target: gateTarget, ...registrationFailureDetail(error), ...getGateTelemetry() });
  }
}
function clearTimer() { if (timer) clearTimeout(timer); timer = undefined; }
function refreshTimer(visible: boolean) {
  clearTimer();
  if (visible && props.ready && document.visibilityState === 'visible') timer = setTimeout(() => { dwelled.value = true; void qualify(); }, 3000);
}
/**
 * Idempotent on the target: re-running while already watching the diagram is a
 * no-op, so the `ready` watcher can call it to pick up a capture node that was
 * not yet in `$refs` at mount without churning the observer every time.
 */
function attachObserver() {
  if (typeof IntersectionObserver === 'undefined') return;
  const diagram = props.diagramHost?.() ?? null;
  const next: 'diagram' | 'footer' = diagram ? 'diagram' : 'footer';
  const target = diagram ?? root.value;
  if (!target) return;
  if (observer && next === gateTarget) return;
  observer?.disconnect();
  gateTarget = next;
  observer = new IntersectionObserver(entries => {
    const entry = entries[entries.length - 1];
    if (!entry) return;
    intersecting = qualifiesForDwell(entry);
    refreshTimer(intersecting);
  }, { threshold: DWELL_GATE_THRESHOLDS });
  observer.observe(target);
}

function onVisibility() {
  if (document.visibilityState !== 'visible') clearTimer();
  else refreshTimer(intersecting);
}

onMounted(() => {
  attachObserver();
  document.addEventListener('visibilitychange', onVisibility);
  void loadSummary();
});
// Was `refreshTimer(Boolean(root.value))`, which is true whenever the footer
// element exists. The 3s timer therefore armed with no viewport check at all,
// and qualify() only tests document.visibilityState, so a diagram that never
// entered the viewport could register.
watch(() => props.ready, () => {
  // The capture node can reach $refs after this component mounts, so re-resolve
  // the target here before re-arming.
  attachObserver();
  refreshTimer(intersecting);
});
onBeforeUnmount(() => { clearTimer(); clearTimeout(timeout); observer?.disconnect(); document.removeEventListener('visibilitychange', onVisibility); });
</script>

<style scoped>
/* The row keeps its height from the first paint, so nothing moves when names
   arrive. Inline-size containment keeps its text out of the width of an auto
   (fit-content) frame: the diagram alone decides that width. */
.diagram-attribution {
  container-type: inline-size; position: relative; box-sizing: border-box; flex: 1; min-width: 0; height: 36px; padding: 0 12px;
  display: flex; align-items: center; gap: 12px; color: #6b7280; font-size: 12px; line-height: 16px;
}
.diagram-attribution.open { z-index: 6; }
.authors { flex: 1; min-width: 0; display: flex; }
.line {
  display: flex; align-items: center; min-width: 0; height: 28px; margin: 0; padding: 0; border: 0; background: none;
  border-radius: 4px; color: #4b5563; font: inherit; text-align: left;
}
button.line { cursor: pointer; margin-left: -6px; padding: 0 6px; }
button.line:hover, .open button.line { background: #f3f4f6; }
button:focus-visible { outline: 2px solid #0c66e4; outline-offset: -2px; }
.people { --circle: 20px; display: flex; flex: none; margin-right: 8px; }
.people > * { box-sizing: content-box; border: 1px solid #fff; margin-left: -2px; }
.people > :first-child { margin-left: -1px; }
.more { min-width: var(--circle); border-radius: 10px; background: #e5e7eb; font: bold 8.4px/var(--circle) sans-serif; text-align: center; }
.full, .short { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.short { display: none; }
.views { flex: none; white-space: nowrap; }
@container (width < 480px) {
  .full { display: none; }
  .short { display: block; }
}
@container (width < 260px) {
  /* Circles only. The words stay for screen readers. */
  button .short { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }
}
.list {
  position: absolute; left: 12px; bottom: 36px; box-sizing: border-box; width: 320px; max-width: calc(100% - 24px); padding: 12px 0 0;
  background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; box-shadow: 0 4px 12px rgba(0, 0, 0, .1); color: #6b7280;
}
.list h3 { margin: 0; padding: 0 16px 4px; font-size: 12px; font-weight: 600; color: #4b5563; }
.list ul { list-style: none; margin: 0; padding: 0; max-height: 240px; overflow: auto; }
.list li { display: flex; align-items: flex-start; gap: 10px; padding: 6px 16px; }
.list li > div { min-width: 0; }
.list li strong, .list li div > span { display: block; overflow-wrap: anywhere; }
.list li strong { color: #111827; font-size: 14px; font-weight: 400; line-height: 20px; }
.list > p { margin: 0; padding: 4px 16px; }
.list > button {
  width: 100%; margin-top: 6px; padding: 12px 16px; border: 0; border-top: 1px solid #e5e7eb; border-radius: 0 0 8px 8px; background: none;
  color: #0052cc; font-family: inherit; font-size: 13px; font-weight: 500; text-align: left; cursor: pointer;
}
.list > button:hover { text-decoration: underline; }
</style>
