<template>
  <section class="dc-card" :class="{ 'dc-card--flat': flat }" data-testid="diagram-comment-card" :aria-label="cardLabel" @click.stop>
    <header class="dc-card-head">
      <h3>{{ title }}</h3>
      <template v-if="thread">
        <button
          v-if="store.canResolve && !thread.resolved"
          type="button"
          class="dc-text-btn"
          data-testid="diagram-comment-resolve"
          :disabled="store.state.busy"
          @click="store.resolve(thread.root.id)"
        >
          <CheckIcon aria-hidden="true" />Resolve
        </button>
        <button
          v-if="store.canResolve && thread.resolved"
          type="button"
          class="dc-text-btn"
          data-testid="diagram-comment-reopen"
          :disabled="store.state.busy"
          @click="store.reopen(thread.root.id)"
        >
          Reopen
        </button>
      </template>
      <button v-if="closable" type="button" class="dc-icon-btn" aria-label="Close" data-testid="diagram-comment-close" @click="$emit('close')">
        <XMarkIcon aria-hidden="true" />
      </button>
    </header>
    <p v-if="keyPlaced && !thread" class="dc-key-hint" role="status" data-testid="diagram-comment-key-hint">Arrow keys move the pin (Shift: faster). Enter or Tab to write.</p>

    <p v-if="thread?.resolution" class="dc-resolution" data-testid="diagram-comment-resolution">
      <span class="dc-tag">Resolved</span>
      <span>
        by {{ nameOf(thread.resolution.by) }}<template v-if="thread.resolution.at">
          · <time :datetime="thread.resolution.at" :title="new Date(thread.resolution.at).toLocaleString()">{{ timeAgo(thread.resolution.at) }}</time></template>
      </span>
    </p>

    <div v-if="thread?.stale && store.setup.pins" class="dc-stale" role="note" data-testid="diagram-comment-stale">
      <template v-if="thread.staleReason === 'element'">
        <strong>The pinned element changed or is gone</strong>
        The pin stays where it was placed.
      </template>
      <template v-else-if="thread.staleReason === 'twin'">
        <strong>Diagram edited after this comment</strong>
        The pinned element appears more than once; the pin may be on another copy.
      </template>
      <template v-else-if="thread.staleReason === 'layout'">
        <strong>Placed in the {{ thread.pin?.refined ? 'Refined' : 'Original' }} layout</strong>
        Switch layout to see where this pin points.
      </template>
      <template v-else>
        <strong>Diagram edited after this comment</strong>
        The pin may no longer point at the same place.
      </template>
    </div>

    <ol v-if="thread" class="dc-comments" data-testid="diagram-comment-thread">
      <li v-for="item in [thread.root, ...thread.replies]" :key="item.id" class="dc-comment" data-testid="diagram-comment">
        <span class="dc-avatar" :style="{ background: avatarColour(item.authorId) }" aria-hidden="true">{{ initials(nameOf(item.authorId)) }}</span>
        <div class="dc-comment-body">
          <div class="dc-meta">
            <span class="dc-author">{{ nameOf(item.authorId) }}</span>
            <time :datetime="item.createdAt" :title="new Date(item.createdAt).toLocaleString()">{{ timeAgo(item.createdAt) }}</time>
          </div>
          <p class="dc-text">{{ item.text }}</p>
        </div>
      </li>
    </ol>

    <form v-if="showComposer" class="dc-compose" data-testid="diagram-comment-composer" @submit.prevent="submit">
      <div class="dc-input" :class="{ 'dc-input--focus': focused }">
        <span v-if="!thread && mention" class="dc-chip" data-testid="diagram-comment-mention">
          @{{ mention.displayName }}
          <button type="button" class="dc-chip-x" :aria-label="`Don't mention ${mention.displayName}`" data-testid="diagram-comment-mention-remove" @click="mentionRemoved = true">
            <XMarkIcon aria-hidden="true" />
          </button>
        </span>
        <textarea
          ref="input"
          v-model="draft"
          :rows="thread ? 1 : 2"
          :aria-label="thread ? 'Reply' : 'Comment'"
          :placeholder="thread ? 'Reply…' : 'Ask a question or leave a note'"
          data-testid="diagram-comment-input"
          :disabled="store.state.busy"
          @focus="focused = true"
          @blur="focused = false"
          @keydown.enter.exact.meta.prevent="submit"
          @keydown.enter.exact.ctrl.prevent="submit"
          @keydown.esc.stop.prevent="onEscape"
        ></textarea>
      </div>
      <div v-if="!thread || draft.trim()" class="dc-compose-actions">
        <button v-if="!thread" type="button" class="dc-secondary" data-testid="diagram-comment-cancel" @click="$emit('close')">Cancel</button>
        <button type="submit" class="dc-primary" data-testid="diagram-comment-post" :disabled="store.state.busy || !draft.trim()">
          {{ store.state.busy ? 'Posting…' : thread ? 'Reply' : 'Post' }}
        </button>
      </div>
    </form>

    <p v-if="notice" class="dc-notice" role="alert" data-testid="diagram-comment-notice">{{ notice }}</p>

    <footer v-if="thread" class="dc-card-foot">
      <button type="button" class="dc-link" data-testid="diagram-comment-open-confluence" @click="$emit('openInConfluence', thread.root.id)">Open in Confluence ↗</button>
      <button v-if="store.canMove(thread) && !thread.resolved" type="button" class="dc-link" data-testid="diagram-comment-move" @click="$emit('move')">
        {{ store.state.moving ? 'Click the new spot…' : 'Move pin' }}
      </button>
      <span class="dc-spacer"></span>
      <button type="button" class="dc-link" data-testid="diagram-comment-copy-link" @click="copyLink">{{ copied ? 'Copied' : 'Copy link' }}</button>
    </footer>
  </section>
</template>

<script setup lang="ts">
// A thread beside its pin (panel C), the composer for a new pin (panel B), or
// the same content in the Forge modal (panel F, `flat`).
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import CheckIcon from '@heroicons/vue/24/outline/CheckIcon';
import XMarkIcon from '@heroicons/vue/24/outline/XMarkIcon';
import type { CommentsStore, ViewThread } from './commentsStore';
import { avatarColour, initials, plural, timeAgo } from './ui';

const props = defineProps<{
  store: CommentsStore;
  /** Null: the composer for a new thread. */
  thread: ViewThread | null;
  flat?: boolean;
  closable?: boolean;
  /** The pin was placed by keyboard: focus stays on the pin and the card says how to move it (N2). */
  keyPlaced?: boolean;
}>();
const emit = defineEmits<{ close: []; move: []; openInConfluence: [commentId: string]; posted: [] }>();

const draft = ref('');
const focused = ref(false);
const mentionRemoved = ref(false);
const copied = ref(false);
const input = ref<HTMLTextAreaElement | null>(null);

/** The composer grows with the text up to this height, then scrolls (F3). */
const MAX_INPUT_PX = 200;
function fitInput() {
  const box = input.value;
  if (!box) return;
  box.style.height = 'auto';
  const wanted = box.scrollHeight;
  box.style.height = `${Math.min(wanted, MAX_INPUT_PX)}px`;
  box.style.overflowY = wanted > MAX_INPUT_PX ? 'auto' : 'hidden';
}
watch(draft, () => { void nextTick(fitInput); }, { flush: 'post' });

const title = computed(() =>
  props.thread ? plural(1 + props.thread.replies.length, 'comment', 'comments') : 'New comment',
);
// F26: a reader who cannot comment hears that the thread is read-only.
const cardLabel = computed(() => (props.thread && !props.store.canReply ? `${title.value}, read only` : title.value));
const mention = computed(() => (mentionRemoved.value ? null : props.store.suggestedMention.value));
const showComposer = computed(() => props.store.canReply && (!props.thread || !props.thread.resolved));
const notice = computed(() => {
  const n = props.store.state.notice;
  return n && n.threadId === (props.thread?.root.id ?? null) ? n.text : '';
});

function nameOf(accountId: string) {
  return props.store.state.users.get(accountId)?.displayName ?? 'Unknown user';
}

async function submit() {
  const ok = props.thread
    ? await props.store.reply(props.thread.root.id, draft.value)
    : await props.store.postThread(draft.value, mention.value);
  if (!ok) return;
  draft.value = '';
  if (!props.thread) emit('posted');
}

function onEscape() {
  if (draft.value.trim() && props.thread) {
    draft.value = '';
    return;
  }
  emit('close');
}

async function copyLink() {
  if (!props.thread) return;
  try {
    await navigator.clipboard.writeText(props.store.threadLink(props.thread));
    copied.value = true;
    window.setTimeout(() => { copied.value = false; }, 1500);
  } catch (error) {
    console.warn('[diagram comments] copy failed', error);
  }
}

onMounted(async () => {
  if (!props.thread && !props.keyPlaced) {
    await nextTick();
    input.value?.focus();
  }
});
</script>

<style scoped>
.dc-key-hint { margin: 0; padding: 6px 12px; background: #e9f2ff; color: #0055cc; font-size: 12px; border-bottom: 1px solid #dcdfe4; }
.dc-card { box-sizing: border-box; width: 360px; max-height: min(480px, calc(100vh - 16px)); display: flex; flex-direction: column; background: #fff; color: #172b4d; border-radius: 8px; box-shadow: 0 8px 24px rgba(9,30,66,.25), 0 0 1px rgba(9,30,66,.31); font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; overflow: hidden; }
.dc-card--flat { width: auto; max-height: none; height: 100%; box-shadow: none; border-radius: 0; }
.dc-card-head { display: flex; align-items: center; gap: 6px; padding: 10px 8px 8px 14px; border-bottom: 1px solid #f1f2f4; flex: none; }
.dc-card-head h3 { flex: 1; margin: 0; font-size: 13px; font-weight: 600; }
.dc-text-btn { display: inline-flex; align-items: center; gap: 4px; padding: 4px 8px; border: 0; border-radius: 4px; background: transparent; color: #44546f; font: 500 12px/1 inherit; cursor: pointer; }
.dc-text-btn:hover { background: #f1f2f4; }
.dc-text-btn svg { width: 14px; height: 14px; }
.dc-resolution { display: flex; align-items: center; gap: 6px; margin: 0 12px 4px; color: #626f86; font-size: 12px; }
.dc-tag { padding: 2px 6px; border-radius: 3px; background: #dcfff1; color: #216e4e; font-size: 11px; font-weight: 600; }
.dc-icon-btn { width: 28px; height: 28px; padding: 0; border: 0; border-radius: 4px; display: flex; align-items: center; justify-content: center; background: transparent; color: #626f86; cursor: pointer; }
.dc-icon-btn:hover { background: #f1f2f4; }
.dc-icon-btn svg { width: 16px; height: 16px; }
.dc-stale { margin: 10px 14px 0; padding: 8px 10px; border-radius: 4px; background: #fff7d6; color: #7f5f01; font-size: 12px; }
.dc-stale strong { display: block; color: #533f04; }
.dc-comments { list-style: none; margin: 0; padding: 4px 14px; overflow-y: auto; flex: 1 1 auto; min-height: 0; }
.dc-comment { display: flex; gap: 8px; padding: 8px 0; }
.dc-avatar { flex: none; width: 24px; height: 24px; border-radius: 50%; color: #fff; font-size: 10px; font-weight: 600; display: flex; align-items: center; justify-content: center; }
.dc-comment-body { min-width: 0; flex: 1; }
.dc-meta { display: flex; gap: 6px; align-items: baseline; font-size: 11px; color: #626f86; }
.dc-author { font-weight: 600; color: #172b4d; font-size: 12px; }
.dc-text { margin: 2px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.dc-compose { padding: 8px 14px 10px; flex: none; }
.dc-input { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 4px; padding: 6px 8px; border: 1px solid #8590a2; border-radius: 4px; }
.dc-input--focus { border-color: #388bff; box-shadow: inset 0 0 0 1px #388bff; }
.dc-input textarea { flex: 1 1 160px; min-width: 120px; border: 0; padding: 2px 0; resize: none; font: inherit; color: inherit; background: transparent; }
.dc-input textarea:focus { outline: 0; }
.dc-chip { display: inline-flex; align-items: center; gap: 2px; padding: 1px 2px 1px 6px; border-radius: 10px; background: #e9f2ff; color: #0055cc; font-size: 12px; white-space: nowrap; }
.dc-chip-x { width: 16px; height: 16px; padding: 0; border: 0; border-radius: 8px; background: transparent; color: inherit; cursor: pointer; display: flex; align-items: center; justify-content: center; }
.dc-chip-x:hover { background: #cce0ff; }
.dc-chip-x svg { width: 12px; height: 12px; }
.dc-compose-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 8px; }
.dc-primary, .dc-secondary { border-radius: 4px; padding: 6px 12px; font: 500 13px/1.2 inherit; cursor: pointer; }
.dc-primary { border: 0; background: #0c66e4; color: #fff; }
.dc-primary:hover { background: #0055cc; }
.dc-primary:disabled { background: #e2e3e5; color: #8590a2; cursor: not-allowed; }
.dc-secondary { border: 0; background: transparent; color: #44546f; }
.dc-secondary:hover { background: #f1f2f4; }
.dc-notice { margin: 0 14px 8px; color: #ae2e24; font-size: 12px; }
.dc-card-foot { display: flex; align-items: center; gap: 12px; padding: 8px 14px; border-top: 1px solid #f1f2f4; flex: none; }
.dc-spacer { flex: 1; }
.dc-link { padding: 0; border: 0; background: none; color: #0c66e4; font: inherit; font-size: 12px; cursor: pointer; }
.dc-link:hover { text-decoration: underline; }
.dc-text-btn:focus-visible, .dc-icon-btn:focus-visible, .dc-link:focus-visible, .dc-primary:focus-visible, .dc-secondary:focus-visible, .dc-chip-x:focus-visible { outline: 0; box-shadow: 0 0 0 2px #fff, 0 0 0 4px #2563eb; }
</style>
