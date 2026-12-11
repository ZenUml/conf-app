<template>
  <div class="comment-entry" :class="{ 'comment-entry--on': active, 'comment-entry--compact': compact }" data-testid="comment-entry">
    <button
      v-if="store.canComment"
      data-testid="comment-trigger"
      class="comment-trigger"
      type="button"
      :aria-label="label"
      :aria-pressed="store.setup.pins ? (store.state.placing ? 'true' : 'false') : undefined"
      title="Comment (C)"
      @click="onComment"
    >
      <ChatBubbleLeftRightIcon aria-hidden="true" />
      <span v-if="!compact" class="comment-label">Comment</span>
    </button>
    <button
      v-if="count > 0 && !hideCount"
      type="button"
      class="comment-count"
      data-testid="comment-count"
      :aria-label="`${count} open ${count === 1 ? 'comment' : 'comments'}: show all`"
      :aria-pressed="store.state.listOpen ? 'true' : 'false'"
      @click="store.state.listOpen = !store.state.listOpen"
    >
      {{ count }}
    </button>
  </div>
</template>

<script setup lang="ts">
// The Comment button at the end of the viewer header row (Figma Conf App 07.10,
// F15 group). It never covers the diagram, never grows on hover and stays
// visible at rest. Pinned types: it starts and leaves comment mode (or press
// C); the count beside it opens the list. OpenAPI and AsyncAPI: it opens the list.
// F26 (Figma 07.08 panel H): a reader who cannot comment gets no Comment
// button; only the count, which opens the list.
import { computed, onMounted } from 'vue';
import ChatBubbleLeftRightIcon from '@heroicons/vue/24/outline/ChatBubbleLeftRightIcon';
import type { CommentsStore } from './commentsStore';

// compact: icon-only, from header stage 2 on narrow macros (like Fullscreen).
// hideCount: the entry stands in for More (Comment moved into More, comment mode) at one icon's width.
const props = defineProps<{ store: CommentsStore; compact?: boolean; hideCount?: boolean }>();
// This component is loaded on demand. The header measures its row before the
// button exists; `ready` tells it the button is in the row now.
const emit = defineEmits<{ ready: [] }>();
onMounted(() => emit('ready'));

const count = computed(() => props.store.open.value.length);
const active = computed(() => props.store.state.placing || props.store.state.listOpen);
const label = computed(() => {
  const base = props.store.setup.pins ? (props.store.state.placing ? 'Leave comment mode' : 'Comment (C)') : 'Comments';
  return count.value > 0 ? `${base}, ${count.value} open` : base;
});

function onComment() {
  if (props.store.setup.pins) props.store.togglePlacing();
  else props.store.state.listOpen = !props.store.state.listOpen;
}
</script>

<style scoped>
/* Fixed size: the same width at rest, on hover and in comment mode. */
.comment-entry { display: inline-flex; flex: none; align-items: stretch; height: 28px; white-space: nowrap; }
.comment-trigger, .comment-count { box-sizing: border-box; height: 28px; margin: 0; border: 1px solid #dcdfe4; background: #fff; color: #44546f; font: 500 13px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; cursor: pointer; }
.comment-trigger { display: inline-flex; align-items: center; gap: 6px; padding: 0 10px 0 8px; border-radius: 6px; }
.comment-entry--compact .comment-trigger { padding: 0 5px; }
.comment-trigger svg { width: 16px; height: 16px; flex: none; }
.comment-count { min-width: 28px; padding: 0 8px; border-left: 0; border-radius: 0 6px 6px 0; font-weight: 700; font-size: 12px; }
.comment-entry:has(.comment-count) .comment-trigger { border-radius: 6px 0 0 6px; }
/* F26: read-only, the count stands alone. */
.comment-count:first-child { border-left: 1px solid #dcdfe4; border-radius: 6px; }
.comment-trigger:hover, .comment-count:hover { background: #f1f2f4; }
.comment-entry--on .comment-trigger[aria-pressed="true"], .comment-count[aria-pressed="true"] { background: #0c66e4; border-color: #0c66e4; color: #fff; }
.comment-trigger:focus-visible, .comment-count:focus-visible { outline: 2px solid #0c66e4; outline-offset: 1px; }
</style>
