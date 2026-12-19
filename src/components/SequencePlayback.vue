<template>
  <Teleport to="body">
    <div class="seq-playback" data-testid="sequence-playback">
      <button
        v-if="!active"
        type="button"
        class="seq-playback-start"
        data-testid="sequence-playback-start"
        title="Play the diagram one message at a time (← → Space)"
        @click="start"
      >
        <PlayIcon class="seq-playback-icon" aria-hidden="true" />
        <span>Play steps</span>
      </button>

      <div v-else class="seq-playback-bar" role="toolbar" aria-label="Diagram playback">
        <button type="button" class="seq-playback-btn" aria-label="Back to the first step" title="First step (Home)" :disabled="current === 0" @click="go(0)">
          <BackwardIcon class="seq-playback-icon" aria-hidden="true" />
        </button>
        <button type="button" class="seq-playback-btn" aria-label="Previous step" title="Previous step (←)" data-testid="sequence-playback-prev" :disabled="current === 0" @click="prev">
          <ChevronLeftIcon class="seq-playback-icon" aria-hidden="true" />
        </button>
        <button type="button" class="seq-playback-btn seq-playback-btn--main" :aria-label="playing ? 'Pause' : 'Play'" :title="playing ? 'Pause (Space)' : 'Play (Space)'" data-testid="sequence-playback-toggle" @click="togglePlay">
          <PauseIcon v-if="playing" class="seq-playback-icon" aria-hidden="true" />
          <PlayIcon v-else class="seq-playback-icon" aria-hidden="true" />
        </button>
        <button type="button" class="seq-playback-btn" aria-label="Next step" title="Next step (→)" data-testid="sequence-playback-next" :disabled="current >= stepCount - 1" @click="next">
          <ChevronRightIcon class="seq-playback-icon" aria-hidden="true" />
        </button>
        <div class="seq-playback-status" aria-live="polite">
          <span class="seq-playback-count" data-testid="sequence-playback-count">{{ current + 1 }} / {{ stepCount }}</span>
          <span class="seq-playback-label" :title="currentLabel">{{ currentLabel }}</span>
        </div>
        <button type="button" class="seq-playback-btn" aria-label="Exit playback" title="Exit (Esc)" data-testid="sequence-playback-exit" @click="stop">
          <XMarkIcon class="seq-playback-icon" aria-hidden="true" />
        </button>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { BackwardIcon, ChevronLeftIcon, ChevronRightIcon, PauseIcon, PlayIcon, XMarkIcon } from '@heroicons/vue/24/outline';
import { applyStep, clearPlayback, collectSteps, stepLabel } from '@/utils/sequence/playback';

const props = withDefaults(defineProps<{
  /** Returns the rendered `.sequence-diagram` element (or an ancestor of it). */
  getRoot: () => Element | null | undefined;
  /** The diagram source; a new source ends playback and recounts the steps. */
  code?: string | false;
  /** Milliseconds between steps while playing. */
  intervalMs?: number;
}>(), { code: '', intervalMs: 1400 });

const active = ref(false);
const playing = ref(false);
const current = ref(0);
const steps = ref<HTMLElement[]>([]);
let timer: ReturnType<typeof setInterval> | null = null;

const stepCount = computed(() => steps.value.length);
const currentLabel = computed(() => stepLabel(steps.value[current.value]));

function refreshSteps() {
  steps.value = collectSteps(props.getRoot());
}

function show() {
  const root = props.getRoot();
  if (!root) return;
  applyStep(root, steps.value, current.value);
}

function stopTimer() {
  if (timer) clearInterval(timer);
  timer = null;
  playing.value = false;
}

function start() {
  refreshSteps();
  if (steps.value.length === 0) return;
  active.value = true;
  current.value = 0;
  show();
  play();
}

function stop() {
  stopTimer();
  active.value = false;
  clearPlayback(props.getRoot());
}

function go(index: number) {
  current.value = Math.max(0, Math.min(index, steps.value.length - 1));
  show();
}

function next() {
  if (current.value < steps.value.length - 1) go(current.value + 1);
  else stopTimer();
}

function prev() {
  stopTimer();
  go(current.value - 1);
}

function play() {
  if (current.value >= steps.value.length - 1) go(0);
  playing.value = true;
  timer = setInterval(next, props.intervalMs);
}

function togglePlay() {
  if (playing.value) stopTimer();
  else play();
}

function onKeydown(event: KeyboardEvent) {
  if (!active.value) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;
  const handlers: Record<string, () => void> = {
    ArrowRight: () => { stopTimer(); next(); },
    ArrowLeft: prev,
    ' ': togglePlay,
    Home: () => { stopTimer(); go(0); },
    End: () => { stopTimer(); go(steps.value.length - 1); },
    Escape: stop,
  };
  const handler = handlers[event.key];
  if (!handler) return;
  event.preventDefault();
  handler();
}

window.addEventListener('keydown', onKeydown);

// The diagram re-renders when its source changes; the old step elements are gone.
watch(() => props.code, () => {
  if (active.value) stop();
  steps.value = [];
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  stop();
});

defineExpose({ start, stop, next, prev, go, active, current, stepCount });
</script>

<style>
/* Step states on the diagram itself (zenuml core DOM, so not scoped). */
.zenuml [data-playback] {
  transition: opacity 200ms ease;
}
.zenuml [data-playback="future"] {
  opacity: 0.12;
}
.zenuml .message[data-playback="current"] .name {
  background: rgba(37, 99, 235, 0.14);
  border-radius: 4px;
  box-shadow: 0 0 0 2px #2563EB;
}
.zenuml .message[data-playback="current"] {
  color: #1D4ED8;
}
@media (prefers-reduced-motion: reduce) {
  .zenuml [data-playback] { transition: none; }
}
</style>

<style scoped>
.seq-playback {
  position: fixed;
  left: 50%;
  bottom: 24px;
  transform: translateX(-50%);
  z-index: 40;
  font-family: inherit;
}
.seq-playback-start,
.seq-playback-bar {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: #FFFFFF;
  border: 1px solid #E5E7EB;
  border-radius: 8px;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.12);
}
.seq-playback-start {
  gap: 6px;
  padding: 6px 12px;
  color: #FFFFFF;
  background: #2563EB;
  border-color: #2563EB;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 200ms;
}
.seq-playback-start:hover { background: #1D4ED8; }
.seq-playback-bar { padding: 4px; }
.seq-playback-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  color: #374151;
  background: transparent;
  border: 1px solid transparent;
  border-radius: 6px;
  cursor: pointer;
  transition: background-color 200ms, color 200ms;
}
.seq-playback-btn:hover:not(:disabled) { background: #F3F4F6; }
.seq-playback-btn:disabled { color: #D1D5DB; cursor: not-allowed; }
.seq-playback-btn--main { color: #FFFFFF; background: #2563EB; }
.seq-playback-btn--main:hover:not(:disabled) { background: #1D4ED8; }
.seq-playback-start:focus-visible,
.seq-playback-btn:focus-visible { outline: 2px solid #0C66E4; outline-offset: 1px; }
.seq-playback-icon { width: 18px; height: 18px; }
.seq-playback-status {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 0 8px;
  min-width: 160px;
  max-width: 360px;
  font-size: 13px;
  color: #374151;
}
.seq-playback-count { font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; }
.seq-playback-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #6B7280; }
</style>
