<template>
  <div class="lli-banner" role="status" aria-live="polite" data-testid="lite-licence-inactive-banner">
    <svg class="lli-banner__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M12 9v4M12 17h.01" />
      <path d="M10.3 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
    </svg>
    <div class="lli-banner__text">
      <div class="lli-banner__title">{{ BANNER_TITLE }}</div>
      <div class="lli-banner__body" data-testid="lite-licence-inactive-body">{{ bannerBody(phrase) }}</div>
      <textarea
        v-if="copyState === 'failed'"
        class="lli-banner__message"
        readonly
        rows="3"
        aria-label="Message for your site admin"
        data-testid="lite-licence-inactive-message"
        :value="message"
        @focus="($event.target as HTMLTextAreaElement).select()"
      />
    </div>
    <!-- No purchase control: the Forge pageBanner guideline forbids upsell, and
         reactivating the free subscription costs nothing. -->
    <button
      type="button"
      class="lli-banner__copy"
      data-testid="lite-licence-inactive-copy"
      @click="emit('copy')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true">
        <rect x="5" y="5" width="8.5" height="8.5" rx="1.5" />
        <path d="M3 10.5V3.5A1 1 0 0 1 4 2.5h6.5" />
      </svg>
      <span>{{ copyLabel }}</span>
    </button>
    <button
      type="button"
      class="lli-banner__close"
      aria-label="Dismiss for 3 days"
      title="Dismiss for 3 days"
      data-testid="lite-licence-inactive-dismiss"
      @click="emit('dismiss')"
    >
      <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
        <path d="M4 4l8 8M12 4l-8 8" />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { BANNER_TITLE, bannerBody } from '@/features/liteLicenceInactive/state'

/**
 * Presentation only (item 236, Figma Conf App 06.22). The host
 * (LiteLicenceInactiveBanner.vue) owns analytics, the clipboard and Forge.
 */
const props = withDefaults(defineProps<{
  /** "around 13 December" or "at any time". */
  phrase: string
  /** The admin message; shown for manual copy when the clipboard failed. */
  message?: string
  copyState?: 'idle' | 'copied' | 'failed'
}>(), { message: '', copyState: 'idle' })

const emit = defineEmits<{ copy: []; dismiss: [] }>()

const copyLabel = computed(() => {
  if (props.copyState === 'copied') return 'Copied ✓'
  if (props.copyState === 'failed') return 'Select the text to copy'
  return 'Copy message for admin'
})
</script>

<style scoped>
.lli-banner {
  display: flex;
  align-items: flex-start;
  flex-wrap: wrap;
  gap: 8px 12px;
  padding: 10px 16px 12px;
  background: var(--ds-background-warning, #FFFAE6);
  border-bottom: 1px solid var(--ds-border-warning, #F5CD47);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 12px;
  line-height: 16px;
  color: var(--ds-text, #172B4D);
  width: 100%;
  box-sizing: border-box;
}

.lli-banner__icon {
  width: 16px;
  height: 16px;
  margin-top: 1px;
  flex-shrink: 0;
  color: var(--ds-icon-warning, #974F0C);
}

.lli-banner__text {
  flex: 1 1 320px;
  min-width: 0;
}

.lli-banner__title {
  font-size: 13px;
  font-weight: 600;
  line-height: 18px;
}

.lli-banner__body {
  margin-top: 2px;
  color: var(--ds-text-subtle, #44546F);
}

.lli-banner__message {
  display: block;
  width: 100%;
  margin-top: 6px;
  padding: 4px 6px;
  box-sizing: border-box;
  font: inherit;
  color: var(--ds-text, #172B4D);
  background: var(--ds-surface, #fff);
  border: 1px solid var(--ds-border, #DCDFE4);
  border-radius: 3px;
  resize: none;
}

.lli-banner__copy {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  padding: 5px 10px;
  border: 1px solid var(--ds-border-warning, #F5CD47);
  border-radius: 4px;
  background: var(--ds-surface, #fff);
  color: var(--ds-text-warning, #974F0C);
  font: inherit;
  font-weight: 500;
  white-space: nowrap;
  cursor: pointer;
}

.lli-banner__copy:hover {
  background: var(--ds-background-warning-hovered, #FFF7D6);
}

.lli-banner__copy svg {
  width: 14px;
  height: 14px;
}

.lli-banner__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 3px;
  background: transparent;
  color: var(--ds-icon-subtle, #626F86);
  cursor: pointer;
}

.lli-banner__close:hover {
  background: var(--ds-background-neutral-subtle-hovered, rgba(9, 30, 66, 0.06));
}

.lli-banner__close svg {
  width: 14px;
  height: 14px;
}
</style>
