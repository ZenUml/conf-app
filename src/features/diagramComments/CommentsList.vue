<template>
  <aside class="dc-list" data-testid="diagram-comments-list" aria-label="Comments on this diagram">
    <header class="dc-list-head">
      <button v-if="inlineThread" type="button" class="dc-icon-btn" aria-label="Back to all comments" data-testid="diagram-comments-back" @click="store.select(null)">
        <ArrowLeftIcon aria-hidden="true" />
      </button>
      <h2>Comments</h2>
      <button v-if="closable" type="button" class="dc-icon-btn" aria-label="Close comments" data-testid="diagram-comments-list-close" @click="$emit('close')">
        <XMarkIcon aria-hidden="true" />
      </button>
    </header>

    <ThreadCard
      v-if="inlineThread"
      :store="store"
      :thread="inlineThread"
      flat
      @open-in-confluence="id => $emit('openInConfluence', id)"
      @move="$emit('move')"
    />
    <template v-else>
      <div class="dc-tabs" role="tablist">
        <button
          v-for="tab in tabs"
          :key="tab.id"
          type="button"
          role="tab"
          class="dc-tab"
          :class="{ 'dc-tab--on': store.state.listTab === tab.id }"
          :aria-selected="store.state.listTab === tab.id ? 'true' : 'false'"
          :data-testid="`diagram-comments-tab-${tab.id}`"
          @click="store.state.listTab = tab.id"
        >
          {{ tab.label }} <span class="dc-tab-count">{{ tab.count }}</span>
        </button>
      </div>

      <p v-if="store.state.status === 'loading'" class="dc-empty" role="status">Loading comments…</p>
      <div v-else-if="store.state.status === 'error'" class="dc-empty" role="alert" data-testid="diagram-comments-load-error">
        <p>Couldn't load the comments from Confluence.</p>
        <button type="button" class="dc-secondary" @click="store.load()">Try again</button>
      </div>
      <p v-else-if="!rows.length" class="dc-empty" data-testid="diagram-comments-empty">
        {{ store.state.listTab === 'open' ? 'No open comments on this diagram.' : 'No resolved comments.' }}
      </p>
      <ol v-else class="dc-rows">
        <li v-for="thread in rows" :key="thread.root.id">
          <button
            type="button"
            class="dc-row"
            data-testid="diagram-comments-row"
            :data-thread-id="thread.root.id"
            :class="{ 'dc-row--hl': store.state.highlightId === thread.root.id || store.state.selectedId === thread.root.id }"
            @mouseenter="store.state.highlightId = thread.root.id"
            @mouseleave="store.state.highlightId = null"
            @focus="store.state.highlightId = thread.root.id"
            @blur="store.state.highlightId = null"
            @click="threadsInline ? store.select(thread.root.id) : store.reveal(thread.root.id)"
          >
            <span class="dc-avatar" :style="{ background: avatarColour(thread.root.authorId) }" aria-hidden="true">{{ initials(nameOf(thread.root.authorId)) }}</span>
            <span class="dc-row-body">
              <span class="dc-meta"><span class="dc-author">{{ nameOf(thread.root.authorId) }}</span><span>{{ timeAgo(thread.root.createdAt) }}</span></span>
              <span class="dc-snippet">{{ thread.root.text }}</span>
              <span class="dc-replies">
                {{ thread.replies.length ? plural(thread.replies.length, 'reply', 'replies') : 'No replies' }}
                <template v-if="store.setup.pins && !thread.pin"> · not pinned</template>
                <template v-else-if="thread.elsewhere"> · on page {{ (thread.pin?.graphPage ?? 0) + 1 }}</template>
              </span>
            </span>
          </button>
        </li>
      </ol>

      <ThreadCard
        v-if="!store.setup.pins && store.canComment && store.state.status === 'ready'"
        :store="store"
        :thread="null"
        flat
        class="dc-list-compose"
        @close="() => {}"
      />
    </template>

    <footer class="dc-list-foot">
      <button type="button" class="dc-link" data-testid="diagram-comments-page-comments" @click="$emit('openInConfluence', null)">Open page comments in Confluence ↗</button>
    </footer>
  </aside>
</template>

<script setup lang="ts">
// All comments on this diagram (panel D), beside it or in the Forge modal.
// A thread that cannot open at a pin here (resolved, list-only, another draw.io
// page, or no room beside its pin) opens inside the list instead.
import { computed } from 'vue';
import ArrowLeftIcon from '@heroicons/vue/24/outline/ArrowLeftIcon';
import XMarkIcon from '@heroicons/vue/24/outline/XMarkIcon';
import ThreadCard from './ThreadCard.vue';
import type { CommentsStore, ViewThread } from './commentsStore';
import { avatarColour, initials, plural, timeAgo } from './ui';

const props = defineProps<{
  store: CommentsStore;
  closable?: boolean;
  /** Open every selected thread in the list, not at its pin (the modal list). */
  threadsInline?: boolean;
}>();
defineEmits<{ close: []; move: []; openInConfluence: [commentId: string | null] }>();

const tabs = computed(() => [
  { id: 'open' as const, label: 'Open', count: props.store.open.value.length },
  { id: 'resolved' as const, label: 'Resolved', count: props.store.resolved.value.length },
]);
const rows = computed(() => (props.store.state.listTab === 'open' ? props.store.open.value : props.store.resolved.value));
const inlineThread = computed<ViewThread | null>(() => {
  const thread = props.store.selected.value;
  if (!thread) return null;
  const atPin = !props.threadsInline && !thread.resolved && !!thread.pin && !thread.elsewhere;
  return atPin ? null : thread;
});

function nameOf(accountId: string) {
  return props.store.state.users.get(accountId)?.displayName ?? 'Unknown user';
}
</script>

<style scoped>
.dc-list { box-sizing: border-box; width: 300px; height: 100%; min-height: 320px; display: flex; flex-direction: column; background: #fff; color: #172b4d; border-left: 1px solid #dcdfe4; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
.dc-list-head { display: flex; align-items: center; gap: 4px; padding: 10px 8px 6px 14px; flex: none; }
.dc-list-head h2 { flex: 1; margin: 0; font-size: 14px; font-weight: 600; }
.dc-icon-btn { width: 28px; height: 28px; padding: 0; border: 0; border-radius: 4px; display: flex; align-items: center; justify-content: center; background: transparent; color: #626f86; cursor: pointer; }
.dc-icon-btn:hover { background: #f1f2f4; }
.dc-icon-btn svg { width: 16px; height: 16px; }
.dc-tabs { display: flex; gap: 16px; padding: 0 14px; border-bottom: 1px solid #dcdfe4; flex: none; }
.dc-tab { padding: 6px 0; border: 0; border-bottom: 2px solid transparent; background: none; color: #44546f; font: 500 13px/1.2 inherit; cursor: pointer; }
.dc-tab--on { color: #0c66e4; border-bottom-color: #0c66e4; }
.dc-tab-count { color: inherit; opacity: .8; }
.dc-empty { margin: 24px 14px; color: #626f86; text-align: center; }
.dc-empty p { margin: 0 0 12px; }
.dc-rows { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1 1 auto; min-height: 0; }
.dc-row { width: 100%; display: flex; gap: 8px; padding: 10px 14px; border: 0; border-bottom: 1px solid #f1f2f4; background: #fff; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.dc-row:hover, .dc-row--hl { background: #e9f2ff; box-shadow: inset 3px 0 0 #0c66e4; }
.dc-avatar { flex: none; width: 24px; height: 24px; border-radius: 50%; color: #fff; font-size: 10px; font-weight: 600; display: flex; align-items: center; justify-content: center; }
.dc-row-body { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.dc-meta { display: flex; gap: 6px; font-size: 11px; color: #626f86; }
.dc-author { font-weight: 600; color: #172b4d; font-size: 12px; }
.dc-snippet { overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow-wrap: anywhere; }
.dc-replies { font-size: 11px; color: #0c66e4; }
.dc-list .dc-list-compose { flex: none; height: auto; border-top: 1px solid #dcdfe4; }
.dc-list-foot { padding: 8px 14px; border-top: 1px solid #f1f2f4; flex: none; margin-top: auto; }
.dc-link { padding: 0; border: 0; background: none; color: #0c66e4; font: inherit; font-size: 12px; cursor: pointer; }
.dc-link:hover { text-decoration: underline; }
.dc-secondary { border: 1px solid #dcdfe4; border-radius: 4px; padding: 6px 12px; background: #fff; color: #44546f; font: 500 13px/1.2 inherit; cursor: pointer; }
.dc-row:focus-visible, .dc-tab:focus-visible, .dc-icon-btn:focus-visible, .dc-link:focus-visible { outline: 0; box-shadow: inset 0 0 0 2px #2563eb; }
</style>
