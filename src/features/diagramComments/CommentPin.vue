<template>
  <button
    type="button"
    class="dc-pin"
    data-testid="diagram-comment-pin"
    :data-thread-id="threadId"
    :class="{
      'dc-pin--selected': selected,
      'dc-pin--highlight': highlight,
      'dc-pin--stale': stale,
      'dc-pin--dim': dim,
      'dc-pin--dot': dot,
      'dc-pin--draft': draft,
    }"
    :style="{ left: `${x}px`, top: `${y}px`, '--dc-avatar': colour }"
    :aria-label="label"
    :aria-pressed="selected ? 'true' : 'false'"
    @click.stop="$emit('select')"
    @mouseenter="$emit('hover', true)"
    @mouseleave="$emit('hover', false)"
    @focus="$emit('hover', true)"
    @blur="$emit('hover', false)"
  >
    <span v-if="!dot" class="dc-pin-face" aria-hidden="true">{{ text }}</span>
    <span v-if="count > 1" class="dc-pin-count" aria-hidden="true">{{ count }}</span>
  </button>
</template>

<script setup lang="ts">
// One open thread on the diagram (panel A): the first commenter's initials and
// the number of comments. The point of the pin (its bottom-left corner) is the
// stored position.
defineProps<{
  threadId: string;
  x: number;
  y: number;
  text: string;
  colour: string;
  count: number;
  label: string;
  selected?: boolean;
  highlight?: boolean;
  stale?: boolean;
  dim?: boolean;
  /** Macro under 480 x 320 px: a 16 px dot with the count (panel F). */
  dot?: boolean;
  /** The pin being placed, before its first comment is posted. */
  draft?: boolean;
}>();
defineEmits<{ select: []; hover: [on: boolean] }>();
</script>

<style scoped>
.dc-pin { position: fixed; z-index: 10003; width: 28px; height: 28px; margin: -28px 0 0 0; padding: 0; border: 2px solid #fff; border-radius: 14px 14px 14px 2px; background: var(--dc-avatar, #5e4db2); color: #fff; font: 600 11px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; box-shadow: 0 1px 4px rgba(9,30,66,.35); cursor: pointer; pointer-events: auto; display: flex; align-items: center; justify-content: center; transition: transform 120ms ease, opacity 120ms ease; }
.dc-pin:hover, .dc-pin--highlight { transform: scale(1.15); transform-origin: bottom left; }
.dc-pin--selected { background: #0c66e4; box-shadow: 0 0 0 2px #fff, 0 0 0 4px #0c66e4; }
.dc-pin--stale { border: 2px dashed #f5cd47; background: #a54800; }
.dc-pin--stale.dc-pin--selected { background: #a54800; box-shadow: 0 0 0 2px #fff, 0 0 0 4px #e2b203; }
.dc-pin--dim { opacity: .45; }
.dc-pin--draft { background: #0c66e4; }
.dc-pin--dot { width: 16px; height: 16px; margin-top: -16px; border-width: 1.5px; border-radius: 8px 8px 8px 2px; }
.dc-pin-count { position: absolute; top: -7px; right: -9px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; border-radius: 8px; background: #172b4d; color: #fff; font-size: 10px; line-height: 16px; text-align: center; }
.dc-pin:focus-visible { outline: 0; box-shadow: 0 0 0 2px #fff, 0 0 0 4px #2563eb; }
@media (prefers-reduced-motion: reduce) { .dc-pin { transition: none; } }
</style>
