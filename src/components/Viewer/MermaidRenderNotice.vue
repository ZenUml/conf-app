<template>
  <div class="render-notice" role="alert" data-testid="diagram-render-error">
    <div class="render-notice-icon-wrap">
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" class="render-notice-icon" aria-hidden="true">
        <path stroke-linecap="round" stroke-linejoin="round" d="M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.45 10.45 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88" />
      </svg>
    </div>
    <h3 class="render-notice-heading">This diagram can't be shown</h3>
    <p class="render-notice-body">{{ reason }}, or ask someone who can edit this page.</p>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import type { RenderFailure } from '@/utils/mermaid/renderFailure';

const props = defineProps<{ kind: RenderFailure['kind']; line?: number }>();

// Fullscreen has no Edit button: the reader has to close it first.
const isFullscreen = window.forgeGlobal?.forgeContext?.extension?.modal?.macroMode === 'fullscreen';
const action = (verb: 'fix' | 'simplify') => isFullscreen
  ? `Close this view and select Edit on the page to ${verb} it`
  : `Select Edit to ${verb} it`;

const reason = computed(() => {
  if (props.kind === 'syntax') return `Mermaid found an error on line ${props.line}. ${action('fix')}`;
  if (props.kind === 'too_large') return `This diagram is too large for Mermaid to draw. ${action('simplify')}`;
  return `Mermaid couldn't draw this diagram. ${action('fix')}`;
});
</script>

<style scoped>
/* Same look as the "This diagram isn't available" panel in GenericViewer. */
.render-notice {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 32px 24px;
  text-align: center;
}
.render-notice-icon-wrap {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  margin-bottom: 16px;
  border-radius: 50%;
  background: #F3F4F6;
  color: #6B7280;
}
.render-notice-icon {
  width: 22px;
  height: 22px;
}
.render-notice-heading {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.3;
  color: #111827;
}
.render-notice-body {
  max-width: 420px;
  margin: 8px 0 0;
  font-size: 14px;
  line-height: 1.55;
  color: #4B5563;
}
</style>
