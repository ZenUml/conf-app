<template>
  <div ref="anchor" class="preview-anchor" :class="{ compact }"
    @mouseenter="show('hover')" @mouseleave="leave" @focusout="onFocusOut">
    <button v-if="ready" ref="trigger" class="preview-trigger" type="button" aria-label="Preview"
      aria-haspopup="dialog" :class="{ highlighted: visible }" @click="enlarge('bar')">
      <EyeIcon aria-hidden="true" />Preview
    </button>
    <section ref="card" class="thumbnail" :class="{ visible }" :inert="!visible || undefined"
      :data-testid="visible ? 'repair-thumbnail' : undefined" aria-label="AI Repair preview">
      <header>
        <SparklesIcon aria-hidden="true" /><strong>AI Repair preview</strong>
        <button type="button" aria-label="Enlarge preview" @click="enlarge('thumbnail')"><ArrowsPointingOutIcon /></button>
        <button type="button" aria-label="Close preview" @click="hide('close_button')"><XMarkIcon /></button>
      </header>
      <div ref="smallHost" class="small-host" inert aria-hidden="true" />
      <button type="button" class="image-button" aria-label="Open full-size preview" @click="enlarge('thumbnail')" />
    </section>
  </div>

  <Teleport to="body">
    <CodeDiff v-if="ready && state.reviewOpen" :original-code="state.original" :repaired-code="state.candidate"
      :applying="state.applying" apply-label="Apply fix" :preview-active="previewActive"
      :title="previewActive ? 'AI Repair preview' : 'Review changes'" :context="context"
      @close="session.closeReview" @apply="session.apply"
      @navigate="session.track('ai_repair_diff_navigated', { repair_change_index: $event + 1 })">
      <template #titleIcon><SparklesIcon class="sparkle" aria-hidden="true" /></template>
      <template #tabs>
        <div class="repair-view-switcher" role="group" aria-label="Review fix">
          <button type="button" :aria-pressed="previewActive" @click="session.openPreview()"><EyeIcon />Preview</button>
          <button type="button" :aria-pressed="!previewActive" @click="session.openDiff"><CodeBracketIcon />View changes</button>
        </div>
      </template>
      <template #preview><div ref="largeHost" class="large-host" /></template>
    </CodeDiff>
  </Teleport>
  <!-- Keep the same renderer alive while the reminder hides or moves into review. -->
  <Teleport v-if="smallHost" :to="largeHost || smallHost">
    <RepairPreview :code="state.candidate" :type="session.type.value"
      @ready="session.previewReady(id)" @failed="session.previewFailed(id)" />
  </Teleport>
</template>
<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useStore } from 'vuex';
import { ArrowsPointingOutIcon, CodeBracketIcon, EyeIcon, SparklesIcon, XMarkIcon } from '@heroicons/vue/24/outline';
import type { AnalyticsProperties } from '@/utils/analytics/types';
import CodeDiff from '@/components/CodeDiff/CodeDiff.vue';
import { getDiagramConfig } from '@/model/Diagram/DiagramTypeConfig';
import { getRepairSession } from './session';
import RepairPreview from './RepairPreview.vue';

const props = defineProps<{ compact: boolean; line?: string }>();
const store = useStore();
const session = getRepairSession(store);
const state = session.state;
const id = state.sessionId;
const ready = computed(() => state.phase === 'ready');
const previewActive = computed(() => state.reviewView === 'preview');
const context = computed(() => [
  store.state.diagram.title || 'Diagram', getDiagramConfig(session.type.value)?.label,
  props.line ? 'Suggested fix for line ' + props.line : 'Suggested fix', 'Not applied',
].join('  ·  '));

const anchor = ref<HTMLElement>(), trigger = ref<HTMLButtonElement>(), card = ref<HTMLElement>();
const smallHost = ref<HTMLElement>(), largeHost = ref<HTMLElement>();
const source = ref<AnalyticsProperties['repair_preview_source']>();
const visible = computed(() => !!source.value);
function show(origin: NonNullable<AnalyticsProperties['repair_preview_source']>) {
  if (visible.value || !ready.value || state.reviewOpen) return;
  source.value = origin;
  session.track('ai_repair_preview_shown', { repair_preview_source: origin });
}
function leave() {
  if (source.value === 'hover' && !card.value?.contains(document.activeElement)) hide('pointer_leave');
}
function onFocusOut() {
  queueMicrotask(() => { if (!anchor.value?.matches(':hover')) leave(); });
}
function hide(reason: NonNullable<AnalyticsProperties['repair_preview_close_reason']>) {
  const origin = source.value;
  if (!origin) return;
  source.value = undefined;
  if (card.value?.contains(document.activeElement)) trigger.value?.focus({ preventScroll: true });
  session.track('ai_repair_preview_closed', { repair_preview_source: origin, repair_preview_close_reason: reason });
}
function enlarge(from: 'bar' | 'thumbnail') {
  hide('enlarge');
  session.openPreview(from);
}
function outside(event: PointerEvent) {
  if (!anchor.value?.contains(event.target as Node)) hide('outside');
}
function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !visible.value) return;
  event.stopPropagation();
  event.preventDefault();
  hide('escape');
}
watch(visible, (open, _, cleanup) => {
  if (!open) return;
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('keydown', escape, true);
  cleanup(() => {
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', escape, true);
  });
});
watch(ready, value => { if (value) show('automatic'); }, { immediate: true });
watch(() => state.reviewOpen, open => { if (open) hide('outside'); });
</script>
<style scoped>
.preview-anchor { position: relative; }
button { display: inline-flex; align-items: center; justify-content: center; gap: 5px; border: 0; background: transparent; color: inherit; height: 28px; border-radius: 4px; font: inherit; font-size: 13px; white-space: nowrap; cursor: pointer; }
button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }
svg { width: 16px; height: 16px; }
.preview-trigger { padding: 0 13px; }
.preview-trigger:hover, .repair-view-switcher button:hover { background: #e8e3ff; }
.preview-trigger.highlighted { background: #5c45b8; color: white; }
.thumbnail { visibility: hidden; position: absolute; z-index: 2; width: 272px; height: 196px; bottom: calc(100% + 14px); right: -12px; background: #fff; color: #172b4d; border: 1px solid #d3cbf7; box-shadow: 0 5px 18px #091e4226; border-radius: 8px; box-sizing: border-box; }
.compact .thumbnail { right: 50%; transform: translateX(50%); }
.thumbnail.visible { visibility: visible; }
/* Keep the pointer inside the anchor while it crosses the gap to the card. */
.thumbnail.visible::before { content: ''; position: absolute; inset: 100% 0 auto; height: 16px; }
.thumbnail::after { content: ''; position: absolute; right: 51px; bottom: -8px; width: 14px; height: 14px; border: solid #d3cbf7; border-width: 0 1px 1px 0; transform: rotate(45deg); background: white; }
.compact .thumbnail::after { right: calc(50% - 7px); }
.thumbnail header { height: 42px; display: flex; gap: 5px; align-items: center; padding: 0 12px 0 16px; background: #5c45b8; border-radius: 7px 7px 0 0; color: #fff; }
.thumbnail header > svg, .sparkle { width: 22px; height: 22px; }
.thumbnail strong { margin-right: auto; font-size: 14px; font-weight: 600; }
header button { width: 28px; }
header button:hover { background: #ffffff24; }
header button:focus-visible { outline-color: white; }
.small-host, .image-button { position: absolute; inset: 42px 0 0; width: 100%; height: auto; overflow: hidden; }
.small-host { pointer-events: none; }
.small-host :deep(.diagram-viewport-toolbar) { display: none; }
.small-host :deep(.repair-openapi) { width: 400%; height: 400%; transform-origin: left top; transform: scale(.25); }
.image-button { z-index: 1; cursor: zoom-in; }
.image-button:focus-visible { outline-offset: -3px; }
.large-host { flex: 1; position: relative; min-height: 0; overflow: hidden; }
.sparkle { color: #5c45b8; }
.repair-view-switcher { display: flex; width: max-content; gap: 3px; padding: 3px; border-radius: 7px; border: 1px solid #dbe1e8; background: #f7f8fa; }
.repair-view-switcher button { flex: none; width: auto; min-width: 104px; padding: 0 14px; border: 1px solid transparent; color: #172b4d; }
.repair-view-switcher button:last-child { min-width: 138px; }
.repair-view-switcher svg { flex: none; }
.repair-view-switcher button[aria-pressed=true] { background: #f4f1ff; color: #5c45b8; border-color: #d3cbf7; }
</style>
