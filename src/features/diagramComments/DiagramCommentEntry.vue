<template>
  <div class="comment-edge" :class="{ 'comment-edge--on': active }" data-testid="comment-edge">
    <button
      data-testid="comment-trigger"
      class="comment-trigger"
      type="button"
      :aria-label="store.setup.pins ? (store.state.placing ? 'Leave comment mode' : 'Comment (C)') : 'Comments'"
      :aria-pressed="store.setup.pins ? (store.state.placing ? 'true' : 'false') : undefined"
      @click="onComment"
    >
      <ChatBubbleLeftRightIcon aria-hidden="true" />
      <span class="comment-label">Comment</span>
    </button>
    <button
      v-if="count > 0"
      type="button"
      class="comment-count"
      data-testid="comment-count"
      :aria-label="`${count} open ${count === 1 ? 'comment' : 'comments'}: show all`"
      @click="store.state.listOpen = !store.state.listOpen"
    >
      {{ count }}
    </button>
  </div>
</template>

<script setup lang="ts">
// The Comment button on the viewer's right edge, above "Report a bug" (#1047).
// Pinned types: it starts and leaves comment mode (or press C); the count
// beside it opens the list. OpenAPI and AsyncAPI: it opens the list.
import { computed } from 'vue';
import ChatBubbleLeftRightIcon from '@heroicons/vue/24/outline/ChatBubbleLeftRightIcon';
import type { CommentsStore } from './commentsStore';

const props = defineProps<{ store: CommentsStore }>();

const count = computed(() => props.store.open.value.length);
const active = computed(() => props.store.state.placing || props.store.state.listOpen);

function onComment() {
  if (props.store.setup.pins) props.store.togglePlacing();
  else props.store.state.listOpen = !props.store.state.listOpen;
}
</script>

<style scoped>
/* Same shape as the feedback edge (FeedbackHost.vue), one button above it. */
.comment-edge { position: fixed; z-index: 10002; right: 0; top: calc(50% - 68px); height: 40px; display: flex; justify-content: flex-end; align-items: center; }
.comment-trigger { width: 32px; height: 40px; padding: 0 0 0 8px; border: 0; border-radius: 6px 0 0 6px; background: #4b5563; color: #fff; font: 600 13px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; overflow: hidden; transition: width 150ms ease; cursor: pointer; display: flex; flex: none; align-items: center; gap: 8px; box-shadow: 0 2px 8px rgba(0,0,0,.20); }
.comment-trigger svg { width: 16px; height: 16px; flex: none; }
.comment-label { white-space: nowrap; opacity: 0; transition: opacity 150ms ease; }
.comment-edge:hover .comment-trigger, .comment-trigger:focus-visible { width: 108px; }
.comment-edge:hover .comment-label, .comment-trigger:focus-visible .comment-label { opacity: 1; }
.comment-edge--on .comment-trigger { background: #0c66e4; }
.comment-count { position: absolute; left: -10px; top: -6px; min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; border: 2px solid #fff; border-radius: 9px; background: #0c66e4; color: #fff; font: 700 10px/14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; cursor: pointer; transition: left 150ms ease; }
.comment-edge:hover .comment-count { left: -86px; }
.comment-trigger:focus-visible, .comment-count:focus-visible { outline: 0; box-shadow: 0 2px 8px rgba(0,0,0,.20), inset 0 0 0 2px #fff, inset 0 0 0 4px #2563eb; }
@media (prefers-reduced-motion: reduce) { .comment-trigger, .comment-label, .comment-count { transition: none; } }
</style>
