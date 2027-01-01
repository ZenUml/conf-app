<template>
  <span
    v-if="tooltip"
    class="sync-status"
    :class="`sync-status--${tooltip.icon}`"
    role="status"
    tabindex="0"
    :aria-label="tooltip.body ? `${tooltip.title}. ${tooltip.body}` : tooltip.title"
    data-testid="sync-status-icon"
    :data-sync-state="status.state"
    @mouseenter="open = true"
    @mouseleave="open = false"
    @focus="open = true"
    @blur="open = false"
    @click="runAction"
    @keydown.enter.prevent="runAction"
  >
    <!-- ADS core glyphs, verbatim (@atlaskit/icon 22.28.0): cloud-arrow-up, refresh. -->
    <svg v-if="tooltip.icon === 'not-synced'" class="sync-status-glyph" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      <path fill="currentcolor" d="m4.429 3.18.217.718.358-.108.129-.35zm6.25.81-.723.2.151.55h.572zM8 8.75l.53-.53a.75.75 0 0 0-1.06 0zm2.405-5.754.723-.2zM2.5 6.5v-.482H1V6.5zm1.408-2.378.738-.224-.434-1.435-.738.223zm1.225-.683.157-.427-1.408-.517-.157.427zm4.549-.244.274.995 1.446-.398-.274-.995zm.997 1.546h1.191v-1.5h-1.19zM13.5 6.37v.13H15v-.13zm-7.97 5.91 3-3-1.06-1.06-3 3zm1.94-3 3 3 1.06-1.061-3-3zm-.22-.031V16h1.5V9.25zM13.5 6.5A1.5 1.5 0 0 1 12 8v1.5a3 3 0 0 0 3-3zm-6.044-5a2.31 2.31 0 0 1 2.226 1.695l1.446-.398A3.81 3.81 0 0 0 7.456 0zM5.29 3.012A2.31 2.31 0 0 1 7.456 1.5V0a3.81 3.81 0 0 0-3.574 2.495zm6.58 1.729c.9 0 1.63.73 1.63 1.63H15a3.13 3.13 0 0 0-3.13-3.13zM2.5 6.018a1.98 1.98 0 0 1 1.408-1.896l-.434-1.436A3.48 3.48 0 0 0 1 6.018zM4 8a1.5 1.5 0 0 1-1.5-1.5H1a3 3 0 0 0 3 3z"/>
    </svg>
    <svg v-else class="sync-status-glyph sync-status-glyph--spin" viewBox="0 0 16 16" width="16" height="16" fill="none" aria-hidden="true">
      <path stroke="currentcolor" stroke-linejoin="round" stroke-width="1.5" d="M6.25 6V1.75H2m5.5 12.48c-3.218-.254-5.75-2.447-5.75-5.73 0-3.368 2.42-4.921 4-6.29m4 7.77v4.25H14M8.5 1.75c3.218.255 5.75 2.447 5.75 5.73 0 3.352-2.397 4.906-3.977 6.27"/>
    </svg>
    <span v-if="open" class="sync-status-tip" role="tooltip" data-testid="sync-status-tooltip">
      <span class="sync-status-tip-title">{{ copied ? SYNC_COPY.copied : tooltip.title }}</span>
      <span v-if="tooltip.body" class="sync-status-tip-body">{{ tooltip.body }}</span>
    </span>
  </span>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue';
import { SYNC_COPY, syncStatus, syncTooltip, type SyncStatus } from '@/model/sync/syncStatus';

const props = defineProps<{ status?: SyncStatus }>();
const status = computed(() => props.status ?? syncStatus);
const tooltip = computed(() => syncTooltip(status.value));
const open = ref(false);
const copied = ref(false);

// #1604: the kept copy cannot be synced (no edit permission), so the person
// can copy its source and paste it somewhere they can edit.
async function runAction() {
  if (tooltip.value?.action !== 'copy-source') return;
  const text = status.value.source ?? '';
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    try { document.execCommand('copy'); } catch { /* nothing more to try */ }
    area.remove();
  }
  copied.value = true;
  open.value = true;
  setTimeout(() => { copied.value = false; }, 2000);
}
</script>

<style scoped>
.sync-status {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 24px;
  height: 24px;
  margin-left: 4px;
  border-radius: 4px;
  outline: none;
}
.sync-status[data-sync-state="no_edit_permission"] { cursor: pointer; }
.sync-status:focus-visible { box-shadow: 0 0 0 2px var(--ds-border-focused, #4688EC); }
.sync-status--not-synced { color: var(--ds-icon-danger, #C9372C); background: var(--ds-background-danger, #FFECEB); }
.sync-status--syncing { color: var(--ds-icon-subtle, #505258); }
.sync-status-glyph--spin { animation: sync-status-spin 1s linear infinite; }
@keyframes sync-status-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .sync-status-glyph--spin { animation: none; } }
.sync-status-tip {
  position: absolute;
  top: calc(100% + 4px);
  /* Left-anchored: the icon sits near the macro's left edge, and a centred
     tooltip was clipped by the iframe (Graph, staging 2026-12-05). */
  left: 0;
  z-index: 50;
  display: flex;
  flex-direction: column;
  width: max-content;
  max-width: 240px;
  padding: 2px 6px;
  border-radius: 3px;
  background: var(--ds-background-neutral-bold, #292A2E);
  color: var(--ds-text-inverse, #FFFFFF);
  font-size: 12px;
  line-height: 16px;
  font-weight: 400;
  white-space: normal;
  text-align: left;
  pointer-events: none;
}
/* A short macro frame clips the tooltip (a one-line flowchart is 112px tall),
   so the longer copy gets fewer, wider lines where the frame has the room. */
@media (min-width: 560px) {
  .sync-status-tip { max-width: 340px; }
}
</style>
