<template>
  <section
    ref="root"
    class="ih-banner"
    aria-label="Add a diagram or API spec to this page"
    @mouseenter="hovered = true"
    @mouseleave="hovered = false"
  >
    <button v-if="showClose" class="ih-close" type="button" aria-label="Dismiss" @click="emit('dismiss')">
      <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
        <path d="M1 1l6 6M7 1L1 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      </svg>
    </button>

    <div class="ih-inner">
    <div class="ih-row">
    <div class="ih-editor" data-testid="insert-hint-editor">
      <span class="ih-sr">
        Type <kbd data-testid="insert-hint-command">{{ current.command }}</kbd> in the page, then press Enter.
      </span>
      <span class="ih-page ih-page-title" data-testid="insert-hint-page-line" aria-hidden="true" />
      <span class="ih-page ih-page-text" data-testid="insert-hint-page-line" aria-hidden="true" />
      <div class="ih-line" aria-hidden="true">
        <span v-if="left.chip" class="ih-chip" data-testid="insert-hint-chip">
          <img class="ih-chip-logo" :src="logos[current.id]" width="20" height="20" alt="" />
          {{ current.chipLabel }}
        </span>
        <template v-else>
          <span data-testid="insert-hint-typed">{{ left.text }}</span><span class="ih-caret" />
        </template>
      </div>
      <template v-if="!left.menuOpen">
        <span class="ih-skel ih-skel-1" data-testid="insert-hint-skeleton" aria-hidden="true" />
        <span class="ih-skel ih-skel-2" aria-hidden="true" />
      </template>
      <div v-if="left.menuOpen" class="ih-menu" data-testid="insert-hint-menu" aria-hidden="true">
        <div
          v-for="row in current.menuRows"
          :key="row.title"
          class="ih-menu-row"
          :class="{ 'ih-menu-row-hl': row.ours && left.highlighted }"
        >
          <img v-if="row.ours" class="ih-menu-icon" :src="logos[current.id]" width="20" height="20" alt="" />
          <span v-else class="ih-menu-icon ih-menu-icon-gray" />
          <span class="ih-menu-title">{{ row.title }}</span>
        </div>
      </div>
    </div>

    <div class="ih-divider" aria-hidden="true" />

    <div
      class="ih-tabs"
      role="tablist"
      aria-orientation="vertical"
      aria-label="Diagram type"
      @keydown="onKeydown"
    >
      <button
        v-for="(tab, i) in tabs"
        :id="`ih-tab-${tab.id}`"
        :key="tab.id"
        ref="tabEls"
        class="ih-tab"
        :class="{ 'ih-tab-selected': i === selected }"
        type="button"
        role="tab"
        :aria-selected="i === selected"
        :aria-controls="`ih-panel-${tab.id}`"
        :tabindex="i === selected ? 0 : -1"
        @click="select(i, 'click')"
      >
        <img class="ih-logo" :src="logos[tab.id]" width="24" height="24" alt="" aria-hidden="true" />
        <span class="ih-tab-text">
          <span class="ih-tab-title">{{ tab.title }}</span>
          <span v-if="i === selected" class="ih-tab-desc">{{ tab.description }}</span>
        </span>
      </button>
    </div>

    <div class="ih-gap" aria-hidden="true" />

    <div
      :id="`ih-panel-${current.id}`"
      class="ih-card"
      role="tabpanel"
      :aria-labelledby="`ih-tab-${current.id}`"
    >
      <svg
        :key="current.id"
        class="ih-preview"
        :style="{ opacity: previewOpacity }"
        viewBox="0 0 466 144"
        width="466"
        height="144"
        role="img"
        :aria-label="previewLabel"
      >
        <defs>
          <marker id="ih-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0 0L8 4 0 8z" fill="#6B778C" />
          </marker>
        </defs>

        <g v-if="current.id === 'mermaid'" class="ih-mermaid">
          <g class="ih-el"><rect x="22" y="55" width="80" height="34" rx="4" /><text x="62" y="76">Request</text></g>
          <path class="ih-el ih-edge" d="M102 72H132" marker-end="url(#ih-arrow)" />
          <g class="ih-el"><rect x="134" y="55" width="80" height="34" rx="4" /><text x="174" y="76">Review</text></g>
          <path class="ih-el ih-edge" d="M214 72H244" marker-end="url(#ih-arrow)" />
          <g class="ih-el"><path d="M290 40L336 72 290 104 244 72z" /><text x="290" y="76">Approved?</text></g>
          <path class="ih-el ih-edge" d="M336 72H372" marker-end="url(#ih-arrow)" />
          <g class="ih-el"><rect x="374" y="55" width="72" height="34" rx="4" /><text x="410" y="76">Publish</text></g>
        </g>

        <g v-else-if="current.id === 'drawio'" class="ih-drawio">
          <defs>
            <pattern id="ih-grid-minor" width="10" height="10" patternUnits="userSpaceOnUse">
              <path d="M10 0H0V10" fill="none" stroke="#F0F0F0" />
            </pattern>
            <pattern id="ih-grid-major" width="40" height="40" patternUnits="userSpaceOnUse">
              <rect width="40" height="40" fill="url(#ih-grid-minor)" />
              <path d="M40 0H0V40" fill="none" stroke="#E0E0E0" />
            </pattern>
            <marker id="ih-classic" viewBox="0 0 7 8" refX="6" refY="4" markerWidth="7" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto">
              <path d="M0 0.5L6.5 4 0 7.5z" fill="#000" />
            </marker>
          </defs>
          <rect class="ih-grid" x="1" y="1" width="464" height="142" fill="url(#ih-grid-major)" />
          <g class="ih-el"><rect class="ih-dio-blue" x="15" y="56" width="80" height="34" rx="6" /><text x="55" y="77">Browser</text></g>
          <path class="ih-el ih-dio-edge" d="M95 73H122" marker-end="url(#ih-classic)" />
          <g class="ih-el"><rect class="ih-dio-green" x="123" y="56" width="100" height="34" rx="6" /><text x="173" y="77">API Gateway</text></g>
          <g class="ih-el ih-cloud">
            <rect x="251" y="31" width="194" height="80" />
            <text x="259" y="43">Cloud</text>
          </g>
          <path class="ih-el ih-dio-edge" d="M223 73H262" marker-end="url(#ih-classic)" />
          <g class="ih-el"><rect class="ih-dio-orange" x="263" y="56" width="70" height="34" rx="6" /><text x="298" y="77">Service</text></g>
          <path class="ih-el ih-dio-edge" d="M333 73H360" marker-end="url(#ih-classic)" />
          <g class="ih-el ih-db">
            <path d="M361 59c0-4.4 16.1-8 36-8s36 3.6 36 8v28c0 4.4-16.1 8-36 8s-36-3.6-36-8V59z" />
            <path d="M361 59c0 4.4 16.1 8 36 8s36-3.6 36-8" fill="none" />
            <text x="397" y="83">Database</text>
          </g>
          <g class="ih-el ih-select">
            <rect class="ih-select-outline" x="121" y="54" width="104" height="38" />
            <rect v-for="(h, n) in handles" :key="n" class="ih-handle" :x="h[0]" :y="h[1]" width="6" height="6" />
          </g>
        </g>

        <g v-else class="ih-openapi">
          <g class="ih-el">
            <text class="ih-api-title" x="22" y="20">Pet Store API <tspan class="ih-api-version">v1.0</tspan></text>
          </g>
          <g v-for="(op, k) in operations" :key="op.method" class="ih-el ih-op" :class="`ih-op-${op.method.toLowerCase()}`">
            <rect class="ih-op-row" x="22" :y="30 + k * 30" width="422" height="24" rx="4" />
            <rect class="ih-op-badge" x="27" :y="33 + k * 30" width="58" height="18" rx="3" />
            <text class="ih-op-method" x="56" :y="46 + k * 30">{{ op.method }}</text>
            <text class="ih-op-path" x="96" :y="46 + k * 30">{{ op.path }}</text>
            <text class="ih-op-summary" x="436" :y="46 + k * 30">{{ op.summary }}</text>
          </g>
        </g>
      </svg>
    </div>
    </div>

    <div class="ih-footer">
      <p class="ih-trademark">Logos are trademarks of their owners. Not affiliated with ZenUML.</p>
      <button class="ih-replay" type="button" aria-label="Replay the demo" @click="replay">
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <path d="M10 6a4 4 0 1 1-1.2-2.85M10 1.5v2.5H7.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
        Replay
      </button>
    </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import {
  INSERT_HINT_TABS,
  ROTATE_STEP_MS,
  leftStateAt,
  previewOpacityAt,
  nextAutoIndex,
  type InsertHintSwitchSource,
  type InsertHintTabId,
} from './insertHintTabs';
import mermaidLogo from './logos/mermaid.svg';
import drawioLogo from './logos/drawio.svg';
import swaggerLogo from './logos/swagger.svg';

/**
 * H.1 insert hint (v2): a mock Confluence editor types the slash command, picks
 * the macro and shows the chip, then the preview of that diagram kind builds.
 * Each tab plays for ROTATE_STEP_MS. The tabs rotate once on their own
 * (Mermaid, draw.io, Swagger, back to Mermaid at rest) and then stop.
 *
 * This component only renders and reports. It sends no analytics and makes no
 * Forge calls; the host wires `shown`, `tab-change`, `replay` and `dismiss`.
 */
const props = withDefaults(
  defineProps<{
    /** Run the one automatic pass through the tabs. */
    autoRotate?: boolean;
    /** Override `prefers-reduced-motion` (Storybook and tests). */
    reducedMotion?: boolean;
    /** Tab shown first. */
    initialTab?: InsertHintTabId;
    /** Show the dismiss X. The strip host turns it off: it has its own. */
    showClose?: boolean;
  }>(),
  { autoRotate: true, reducedMotion: undefined, initialTab: 'mermaid', showClose: true },
);

const emit = defineEmits<{
  shown: [];
  'tab-change': [payload: { tab: InsertHintTabId; source: InsertHintSwitchSource }];
  replay: [payload: { tab: InsertHintTabId }];
  dismiss: [];
}>();

const tabs = INSERT_HINT_TABS;
const logos: Record<InsertHintTabId, string> = { mermaid: mermaidLogo, drawio: drawioLogo, swagger: swaggerLogo };
// draw.io selection handles around "API Gateway": corners and edge midpoints.
const handles = [
  [118, 51], [170, 51], [222, 51],
  [118, 70], [222, 70],
  [118, 89], [170, 89], [222, 89],
];
const operations = [
  { method: 'GET', path: '/pets', summary: 'List all pets' },
  { method: 'POST', path: '/pets', summary: 'Add a pet' },
  { method: 'DELETE', path: '/pets/{id}', summary: 'Delete a pet' },
];

const startIndex = Math.max(0, tabs.findIndex((t) => t.id === props.initialTab));
const selected = ref(startIndex);
const current = computed(() => tabs[selected.value]);
const tabEls = ref<HTMLButtonElement[]>([]);

const prefersReduced = (() => {
  if (props.reducedMotion !== undefined) return props.reducedMotion;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
})();

/**
 * `t` is the time into the selected tab's pass. At ROTATE_STEP_MS the pass is
 * over, which is also the rest state (chip and full preview), so one number
 * drives the typing and the preview fade.
 */
const t = ref(props.autoRotate && !prefersReduced ? 0 : ROTATE_STEP_MS);
const playing = ref(false);
const hovered = ref(false);
/** True while the one automatic pass through the tabs is still going. */
let auto = false;
let stepsDone = 0;
let lastTick = 0;
let frame = 0;
let observer: IntersectionObserver | null = null;
/** A frame longer than this (tab in the background) does not skip the pass. */
const MAX_FRAME_MS = 100;

const left = computed(() => leftStateAt(current.value.command, t.value));
const previewOpacity = computed(() => previewOpacityAt(t.value));
const previewLabel = computed(() => `${current.value.title} preview`);

function cancelFrame() {
  cancelAnimationFrame(frame);
  frame = 0;
}

function startPass(isAuto: boolean) {
  auto = isAuto;
  t.value = 0;
  playing.value = true;
  lastTick = performance.now();
  cancelFrame();
  frame = requestAnimationFrame(tick);
}

/** Show the selected tab at rest and stop all motion. */
function rest() {
  auto = false;
  playing.value = false;
  cancelFrame();
  t.value = ROTATE_STEP_MS;
}

function tick() {
  if (!playing.value) return;
  // Read the clock here rather than trusting the rAF timestamp, whose origin
  // can differ from performance.now().
  const now = performance.now();
  // Hover holds only the automatic pass. A pass the person started (Replay or
  // a tab click) always runs: the pointer is on the banner when they click.
  if (!(auto && hovered.value)) t.value = Math.min(ROTATE_STEP_MS, t.value + Math.min(MAX_FRAME_MS, now - lastTick));
  lastTick = now;
  if (t.value >= ROTATE_STEP_MS) {
    if (!auto) {
      rest();
      return;
    }
    stepsDone += 1;
    const next = nextAutoIndex(selected.value, stepsDone);
    if (next === null) {
      rest();
      return;
    }
    selected.value = next;
    emit('tab-change', { tab: tabs[next].id, source: 'auto' });
    if (stepsDone >= tabs.length) {
      // Back on the first tab: the pass is over and it rests there.
      rest();
      return;
    }
    startPass(true);
    return;
  }
  frame = requestAnimationFrame(tick);
}

function startAutoRotation() {
  if (playing.value || !props.autoRotate || prefersReduced || stepsDone > 0) return;
  startPass(true);
}

function select(i: number, source: InsertHintSwitchSource) {
  // Any person-driven change ends the automatic pass.
  auto = false;
  stepsDone = tabs.length;
  if (i === selected.value) return;
  selected.value = i;
  emit('tab-change', { tab: tabs[i].id, source });
  // A click plays the tab's typing once; the keyboard shows the rest state.
  if (source === 'click' && !prefersReduced) startPass(false);
  else rest();
}

function onKeydown(e: KeyboardEvent) {
  const last = tabs.length - 1;
  let target: number | null = null;
  if (e.key === 'ArrowDown') target = selected.value === last ? 0 : selected.value + 1;
  else if (e.key === 'ArrowUp') target = selected.value === 0 ? last : selected.value - 1;
  else if (e.key === 'Home') target = 0;
  else if (e.key === 'End') target = last;
  if (target === null) return;
  e.preventDefault();
  select(target, 'keyboard');
  tabEls.value[target]?.focus();
}

function replay() {
  auto = false;
  stepsDone = tabs.length;
  if (prefersReduced) rest();
  else startPass(false);
  emit('replay', { tab: current.value.id });
}

// A rotating tab that has not been seen is wasted, so the pass waits until the
// banner is on screen.
const root = ref<HTMLElement | null>(null);
onMounted(() => {
  emit('shown');
  if (typeof IntersectionObserver === 'undefined' || !root.value) {
    startAutoRotation();
    return;
  }
  observer = new IntersectionObserver((entries) => {
    if (entries.some((en) => en.isIntersecting)) {
      startAutoRotation();
      observer?.disconnect();
      observer = null;
    }
  });
  observer.observe(root.value);
});

watch(
  () => props.autoRotate,
  (on) => {
    if (!on && auto) {
      stepsDone = tabs.length;
      rest();
    }
  },
);

onBeforeUnmount(() => {
  cancelFrame();
  observer?.disconnect();
});
</script>

<style scoped>
/* Full-width tint, no border, no divider; the row is centred. Agreed design C
   (2026-11-29): content area >= 1112 shows the full 1080 row; below that the
   tab list shows icon + name only (row 964); below 996 the preview card
   shrinks. Container queries read the content box, i.e. width - 32. */
.ih-banner {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  box-sizing: border-box;
  width: 100%;
  height: 192px;
  padding: 16px 16px 12px;
  background: #f7f8f9;
  container: ih-banner / inline-size;
  font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, 'Fira Sans', 'Droid Sans', 'Helvetica Neue', sans-serif;
  color: #172b4d;
}

.ih-inner {
  display: flex;
  flex-direction: column;
  max-width: 100%;
  min-width: 0;
}

.ih-close {
  position: absolute;
  top: 6px;
  right: 6px;
  width: 16px;
  height: 16px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 3px;
  background: transparent;
  color: #44546f;
  cursor: pointer;
}
.ih-close:hover { background: rgba(9, 30, 66, 0.06); }

/* Row: editor card, divider, tabs, gap, preview card; 144 high. */
.ih-row {
  display: flex;
  align-items: stretch;
  height: 144px;
  flex: none;
  min-width: 0;
}

/* Left column: a mock editor card, 330 x 144. */
.ih-editor {
  position: relative;
  box-sizing: border-box;
  width: 330px;
  height: 144px;
  flex: none;
  border: 1px solid rgba(9, 30, 66, 0.14);
  border-radius: 8px;
  background: #ffffff;
  overflow: hidden;
}
.ih-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
/* Left card reads as a page body (agreed 2026-11-29, left card A): a title
   and a text line, then the line where the command is typed. No fill on that
   line, so it does not read as an input box. */
.ih-page {
  position: absolute;
  left: 15px;
  border-radius: 5px;
}
.ih-page-title { top: 16px; width: 150px; height: 10px; background: #dfe1e6; }
.ih-page-text { top: 36px; width: 230px; height: 6px; border-radius: 3px; background: #ebecf0; }
.ih-line {
  position: absolute;
  left: 15px;
  top: 46px;
  right: 15px;
  height: 28px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  font-size: 14px;
  line-height: 20px;
  color: #172b4d;
}
.ih-caret {
  width: 1.5px;
  height: 18px;
  margin-left: 1px;
  background: #172b4d;
}
.ih-chip {
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  height: 28px;
  min-width: 124px;
  padding: 0 12px 0 8px;
  gap: 8px;
  border: 1px solid rgba(9, 30, 66, 0.14);
  border-radius: 6px;
  background: #ffffff;
  font-weight: 600;
}
.ih-chip-logo { width: 20px; height: 20px; border-radius: 4px; display: block; }
.ih-skel {
  position: absolute;
  left: 15px;
  height: 6px;
  border-radius: 3px;
  background: #ebecf0;
}
.ih-skel-1 { top: 86px; width: 260px; }
.ih-skel-2 { top: 100px; width: 200px; }

.ih-menu {
  position: absolute;
  left: 15px;
  top: 76px;
  width: 197px;
  box-sizing: border-box;
  padding: 3px;
  border: 1px solid rgba(9, 30, 66, 0.14);
  border-radius: 6px;
  background: #ffffff;
  box-shadow: 0 1px 2px rgba(9, 30, 66, 0.12);
}
.ih-menu-row {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 24px;
  padding: 0 4px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 16px;
  color: #172b4d;
}
.ih-menu-row-hl { background: #cce0ff; color: #0c66e4; font-weight: 600; }
.ih-menu-icon { width: 20px; height: 20px; flex: none; border-radius: 4px; display: block; }
.ih-menu-icon-gray { background: #dfe1e6; }
.ih-menu-title { min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }

.ih-divider {
  width: 24px;
  flex: none;
  background: linear-gradient(rgba(9, 30, 66, 0.14), rgba(9, 30, 66, 0.14)) center / 1px 100% no-repeat;
}
.ih-gap { width: 24px; flex: none; }

/* Tab list: selected 56 + two rows of 40 + two gaps of 4 = 144. */
.ih-tabs {
  width: 236px;
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-radius: 8px;
  outline: none;
}
.ih-tab {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  height: 40px;
  padding: 8px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  text-align: left;
  font: inherit;
  color: #172b4d;
  cursor: pointer;
  transition: height 150ms ease-out, background-color 150ms ease-out;
}
.ih-tab:hover { background: rgba(9, 30, 66, 0.06); }
.ih-tab:focus-visible { outline: none; box-shadow: inset 0 0 0 2px #388bff; }
.ih-tab-selected,
.ih-tab-selected:hover {
  height: 56px;
  background: #e9f2ff;
}
.ih-logo { width: 24px; height: 24px; flex: none; display: block; }
.ih-tab-text { display: flex; flex-direction: column; min-width: 0; }
.ih-tab-title { font-size: 14px; line-height: 20px; font-weight: 500; }
.ih-tab-selected .ih-tab-title { font-weight: 600; color: #0c66e4; }
.ih-tab-desc { font-size: 12px; line-height: 16px; color: #44546f; }

@container ih-banner (max-width: 1079.98px) {
  .ih-tabs { width: 120px; }
  .ih-tab-desc { display: none; }
  .ih-tab-selected,
  .ih-tab-selected:hover { height: 40px; }
}

.ih-card {
  position: relative;
  width: 466px;
  height: 144px;
  flex: 0 1 466px;
  min-width: 0;
  box-sizing: border-box;
  border: 1px solid rgba(9, 30, 66, 0.14);
  border-radius: 8px;
  background: #ffffff;
  overflow: hidden;
}
.ih-preview {
  position: absolute;
  inset: -1px;
  width: calc(100% + 2px);
  height: calc(100% + 2px);
  font-family: inherit;
}
.ih-preview text {
  font-size: 12px;
  text-anchor: middle;
  fill: #172b4d;
}
.ih-edge {
  fill: none;
  stroke: #6b778c;
  stroke-width: 1.2;
}

.ih-mermaid rect,
.ih-mermaid path:not(.ih-edge) {
  fill: #ececff;
  stroke: #9370db;
  stroke-width: 1;
}

.ih-drawio text { font-family: Helvetica, Arial, sans-serif; fill: #000; }
.ih-drawio rect:not(.ih-grid):not(.ih-handle):not(.ih-select-outline) { stroke-width: 1; }
.ih-dio-blue { fill: #dae8fc; stroke: #6c8ebf; }
.ih-dio-green { fill: #d5e8d4; stroke: #82b366; }
.ih-dio-orange { fill: #ffe6cc; stroke: #d79b00; }
.ih-dio-edge { fill: none; stroke: #000; stroke-width: 1; }
.ih-drawio .ih-db path { fill: #fff2cc; stroke: #d6b656; stroke-width: 1; }
.ih-drawio .ih-db path + path { fill: none; }
.ih-drawio .ih-cloud rect {
  fill: none;
  stroke: #d79b00;
  stroke-width: 1.5;
  stroke-dasharray: 4 3;
}
.ih-drawio .ih-cloud text {
  text-anchor: start;
  font-size: 10px;
  font-weight: 700;
  fill: #d79b00;
}
.ih-select-outline { fill: none; stroke: #00a8ff; stroke-width: 1; stroke-dasharray: 3 3; }
.ih-handle { fill: #00a8ff; stroke: #fff; stroke-width: 1; }

.ih-openapi .ih-api-title {
  text-anchor: start;
  font-weight: 600;
}
.ih-openapi .ih-api-version {
  font-weight: 400;
  fill: #6b778c;
}
.ih-op-row { stroke-width: 1; }
.ih-op-badge { stroke: none; }
.ih-op .ih-op-method { font-size: 11px; font-weight: 700; fill: #ffffff; }
.ih-op .ih-op-path {
  text-anchor: start;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
}
.ih-op .ih-op-summary { text-anchor: end; font-size: 11px; fill: #44546f; }
.ih-op-get .ih-op-row { fill: #ebf3fb; stroke: #61affe; }
.ih-op-get .ih-op-badge { fill: #61affe; }
.ih-op-post .ih-op-row { fill: #e8f6f0; stroke: #49cc90; }
.ih-op-post .ih-op-badge { fill: #49cc90; }
.ih-op-delete .ih-op-row { fill: #feebeb; stroke: #f93e3e; }
.ih-op-delete .ih-op-badge { fill: #f93e3e; }

/* Footer: trademark note left, Replay right. 12 high; the 16 high Replay box
   may extend 4 px into the bottom padding. */
.ih-footer {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  height: 12px;
  margin-top: 8px;
  flex: none;
}
.ih-trademark {
  margin: 0;
  padding-left: 2px;
  font-size: 10px;
  line-height: 12px;
  color: #6b778c;
  white-space: nowrap;
}

.ih-replay {
  display: inline-flex;
  align-items: center;
  flex: none;
  gap: 4px;
  padding: 0;
  border: 0;
  background: transparent;
  font: inherit;
  font-size: 12px;
  line-height: 16px;
  color: #6b778c;
  cursor: pointer;
}
.ih-replay:hover { color: #44546f; text-decoration: underline; }
</style>
