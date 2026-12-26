<template>
  <div class="dcm" data-testid="diagram-comments-modal">
    <header class="dcm-head">
      <h2>{{ store.setup.diagramTitle }} · comments</h2>
      <button type="button" class="dcm-x" aria-label="Close" data-testid="diagram-comments-modal-close" @click="close">
        <XMarkIcon aria-hidden="true" />
      </button>
    </header>
    <div class="dcm-body">
      <div v-if="store.setup.pins" class="dcm-picture" data-testid="diagram-comments-modal-picture">
        <p v-if="!snapshot && !snapshotFailed" class="dcm-status" role="status">Loading the diagram…</p>
        <p v-else-if="snapshotFailed" class="dcm-status">The diagram picture is not available here. The comments are on the right.</p>
        <div v-else class="dcm-frame" :class="{ 'dcm-frame--placing': placing }" :style="{ aspectRatio: `${snapshot!.width} / ${snapshot!.height}` }" @click="onPictureClick">
          <img :src="snapshot!.dataUrl" alt="" draggable="false" />
          <button
            v-for="pin in pins"
            :key="pin.id"
            type="button"
            class="dcm-pin"
            data-testid="diagram-comment-pin"
            :data-thread-id="pin.id"
            :class="{ 'dcm-pin--on': pin.on, 'dcm-pin--stale': pin.stale, 'dcm-pin--draft': pin.draft }"
            :style="{ left: `${pin.left}%`, top: `${pin.top}%`, background: pin.colour }"
            :aria-label="pin.label"
            @click.stop="pin.draft ? undefined : store.select(pin.id)"
          >{{ pin.text }}</button>
          <div v-if="placing" class="dcm-hint" role="status">{{ store.state.moving ? 'Click the new spot for this pin' : 'Click a point on the diagram to comment' }}</div>
        </div>
      </div>
      <div class="dcm-side">
        <ThreadCard
          v-if="composing"
          :store="store"
          :thread="null"
          flat
          @close="cancelCompose"
          @posted="composing = false"
        />
        <ThreadCard
          v-else-if="selectedAtPin"
          :key="selectedAtPin.root.id"
          :store="store"
          :thread="selectedAtPin"
          flat
          @move="store.state.moving = true"
          @open-in-confluence="openThreadInConfluence"
        />
        <CommentsList v-else :store="store" threads-inline @move="store.state.moving = true" @open-in-confluence="openThreadInConfluence" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// Panel F: a thread, the composer or the list in a Forge modal, for a macro too
// small to show them beside the diagram. Left: the picture the macro sent, with
// the pins. Right: the thread.
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import XMarkIcon from '@heroicons/vue/24/outline/XMarkIcon';
import { getView } from '@/model/globals/forgeGlobal';
import CommentsList from './CommentsList.vue';
import ThreadCard from './ThreadCard.vue';
import { createCommentsStore } from './commentsStore';
import { requestSnapshot, type CommentsModalContext, type DiagramSnapshot } from './commentsModal';
import { openInConfluence } from './mountDiagramComments';
import { avatarColour, initials } from './ui';

const props = defineProps<{ context: CommentsModalContext; requestPicture?: typeof requestSnapshot }>();

const store = createCommentsStore(props.context.setup, 'modal');
store.state.located = props.context.located ?? {};
const snapshot = ref<DiagramSnapshot | null>(null);
const snapshotFailed = ref(false);
const composing = ref(props.context.view.kind === 'compose' && store.canComment);
// The composer owns the pin the macro sent from the moment it shows: a Post
// before the first read of the comments ends still carries px/py (round 10).
if (composing.value && props.context.view.kind === 'compose') {
  store.startPlacing();
  if (props.context.view.pin) store.placeAt(props.context.view.pin);
}

const placing = computed(() => store.state.placing || store.state.moving);
const selectedAtPin = computed(() => {
  const thread = store.selected.value;
  return thread && !thread.resolved && store.setup.pins ? thread : null;
});

const pins = computed(() => {
  const shot = snapshot.value;
  if (!shot) return [];
  const at = (x: number, y: number) => ({
    left: (shot.drawing.left + (x / 100) * shot.drawing.width) * 100,
    top: (shot.drawing.top + (y / 100) * shot.drawing.height) * 100,
  });
  const name = (id: string) => store.state.users.get(id)?.displayName ?? '';
  const list = store.pinned.value.map(thread => ({
    id: thread.root.id,
    ...at(thread.at!.x, thread.at!.y),
    text: initials(name(thread.root.authorId)),
    colour: avatarColour(thread.root.authorId),
    label: `Comment by ${name(thread.root.authorId)}`,
    on: store.state.selectedId === thread.root.id || store.state.highlightId === thread.root.id,
    stale: thread.stale,
    draft: false,
  }));
  const draft = store.state.draftPin;
  if (draft) list.push({ id: 'draft', ...at(draft.x, draft.y), text: '+', colour: '#0c66e4', label: 'New comment', on: true, stale: false, draft: true });
  return list.filter(p => p.left >= 0 && p.left <= 100 && p.top >= 0 && p.top <= 100);
});

function onPictureClick(event: MouseEvent) {
  const shot = snapshot.value;
  if (!shot || !placing.value) return;
  const frame = (event.currentTarget as HTMLElement).getBoundingClientRect();
  const fx = (event.clientX - frame.left) / frame.width;
  const fy = (event.clientY - frame.top) / frame.height;
  const x = ((fx - shot.drawing.left) / shot.drawing.width) * 100;
  const y = ((fy - shot.drawing.top) / shot.drawing.height) * 100;
  if (x < 0 || x > 100 || y < 0 || y > 100) return;
  store.placeAt({ x, y });
}

async function openThreadInConfluence(commentId: string | null) {
  await openInConfluence(props.context.setup.pageUrl, commentId);
  await close();
}

async function close() {
  await (await getView()).close();
}

// The modal opened to write one comment: Cancel ends that, back to the diagram
// (N14). An empty list here was a dead end.
function cancelCompose() {
  composing.value = false;
  store.stopPlacing();
  void close();
}

// Forge closes the modal on Esc only while focus is in the host page; focus is
// in here after any click (N10). A pin move in progress is cancelled first.
function onKey(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  if (store.state.moving) { store.state.moving = false; return; }
  void close();
}
window.addEventListener('keydown', onKey);
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));

// The macro that takes the picture shares this frame's thread (same origin):
// asked at mount, its capture ran before this modal's first paint, and the
// modal stayed plain white (N10). Ask after the frame with the loading state.
const afterFirstPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

onMounted(async () => {
  if (store.setup.pins) {
    afterFirstPaint()
      .then(() => (props.requestPicture ?? requestSnapshot)(props.context.token))
      .then(shot => { snapshot.value = shot; })
      .catch(error => {
        console.warn('[diagram comments] no diagram picture for the modal', error);
        snapshotFailed.value = true;
      });
  }
  await store.load();
  const view = props.context.view;
  // The viewer counted the click that opened this modal.
  if (view.kind === 'thread') store.select(view.threadId, { counted: true });
});
</script>

<style scoped>
.dcm { box-sizing: border-box; height: 100vh; display: flex; flex-direction: column; background: #fff; color: #172b4d; font: 13px/1.4 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif; }
.dcm-head { height: 48px; padding: 0 10px 0 20px; display: flex; align-items: center; gap: 10px; border-bottom: 1px solid #dcdfe4; flex: none; }
.dcm-head h2 { flex: 1; min-width: 0; margin: 0; font-size: 14px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dcm-x { width: 32px; height: 32px; padding: 0; border: 0; border-radius: 4px; display: flex; align-items: center; justify-content: center; background: transparent; color: #626f86; cursor: pointer; }
.dcm-x:hover { background: #f1f2f4; }
.dcm-x svg { width: 16px; height: 16px; }
.dcm-body { flex: 1; min-height: 0; display: flex; }
.dcm-picture { flex: 1 1 auto; min-width: 0; padding: 16px; display: flex; align-items: center; justify-content: center; background: #f7f8f9; overflow: auto; }
.dcm-status { color: #626f86; }
.dcm-frame { position: relative; max-width: 100%; max-height: 100%; background: #fff; box-shadow: 0 0 0 1px #dcdfe4; }
.dcm-frame--placing { box-shadow: 0 0 0 2px #0c66e4; cursor: crosshair; }
.dcm-frame img { display: block; width: 100%; height: 100%; user-select: none; }
.dcm-pin { position: absolute; width: 24px; height: 24px; margin: -24px 0 0 0; padding: 0; border: 2px solid #fff; border-radius: 12px 12px 12px 2px; color: #fff; font: 600 10px/1 inherit; box-shadow: 0 1px 4px rgba(9,30,66,.35); cursor: pointer; }
.dcm-pin--on { box-shadow: 0 0 0 2px #fff, 0 0 0 4px #0c66e4; }
.dcm-pin--stale { border-style: dashed; border-color: #f5cd47; }
.dcm-hint { position: absolute; left: 50%; bottom: 8px; transform: translateX(-50%); padding: 6px 12px; border-radius: 14px; background: #172b4d; color: #fff; font-size: 12px; white-space: nowrap; pointer-events: none; }
.dcm-side { width: 340px; flex: none; display: flex; flex-direction: column; border-left: 1px solid #dcdfe4; min-height: 0; }
.dcm-side > * { flex: 1; min-height: 0; }
.dcm-side :deep(.dc-list) { width: auto; border-left: 0; }
</style>
