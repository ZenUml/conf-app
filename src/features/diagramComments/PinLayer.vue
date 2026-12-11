<template>
  <div class="dc-layer" data-testid="diagram-comments-layer" :style="layerClip">
    <!-- B: comment mode frames the diagram window; zoom and pan still work.
         The hint is in the viewer header, off the drawing (Figma 07.10). -->
    <div v-if="framing && clipBox" class="dc-frame" data-testid="diagram-comments-frame" :style="boxStyle(clipBox)"></div>

    <template v-if="contentBox && clipBox">
      <CommentPin
        v-for="pin in settling ? [] : visiblePins"
        :key="pin.thread.root.id"
        :thread-id="pin.thread.root.id"
        :x="pin.x"
        :y="pin.y"
        :text="initials(nameOf(pin.thread.root.authorId))"
        :colour="avatarColour(pin.thread.root.authorId)"
        :count="1 + pin.thread.replies.length"
        :label="`Comment by ${nameOf(pin.thread.root.authorId)}: ${pin.thread.root.text}`"
        :selected="store.state.selectedId === pin.thread.root.id"
        :highlight="store.state.highlightId === pin.thread.root.id"
        :stale="pin.thread.stale"
        :dim="framing && store.state.selectedId !== pin.thread.root.id"
        :dot="small"
        @select="openThread(pin.thread.root.id)"
        @hover="on => (store.state.highlightId = on ? pin.thread.root.id : null)"
      />
      <CommentPin
        v-if="draftPoint"
        thread-id="draft"
        :x="draftPoint.x"
        :y="draftPoint.y"
        :text="initials(nameOf(store.setup.me))"
        colour="#0c66e4"
        :count="0"
        label="New comment"
        draft
        :dot="small"
      />
    </template>

    <div
      v-if="cardPlace"
      ref="cardEl"
      class="dc-card-place"
      :style="{ left: `${cardPlace.left}px`, top: `${cardPlace.top}px`, width: `${cardPlace.width}px` }"
    >
      <ThreadCard
        class="dc-card-scroll"
        :style="{ maxHeight: `${room.height}px` }"
        :key="cardThread?.root.id ?? 'new'"
        :store="store"
        :thread="cardThread"
        :key-placed="keyPlaced && !cardThread"
        closable
        @close="closeCard"
        @move="store.state.moving = true"
        @open-in-confluence="openInConfluence"
      />
    </div>

    <Teleport v-if="sidebar && store.state.listOpen" :to="sidebar">
      <CommentsList ref="listEl" class="dc-list-docked" :store="store" closable @close="store.state.listOpen = false" @move="store.state.moving = true" @open-in-confluence="openInConfluence" />
    </Teleport>
  </div>
</template>

<script setup lang="ts">
// The comments on the diagram in a viewer macro (#1047, pins): panels A-E.
// Pins sit over the drawing in fixed position, recomputed whenever the
// drawing moves (zoom, pan, re-fit, re-render). Nothing here is inside the
// capture root, so Export PNG and Report a bug pictures carry no pins.
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import CommentPin from './CommentPin.vue';
import CommentsList from './CommentsList.vue';
import ThreadCard from './ThreadCard.vue';
import type { CommentsStore, ViewThread } from './commentsStore';
import { CARD_SIZE, COMMENTS_SIDEBAR_ID, LIST_MIN_MACRO_WIDTH, SMALL_MACRO } from './constants';
import { boxOf, contains, drawingBox, findDiagramSurface, placeCard, toClient, toPercent, type Box, type DiagramSurface } from './pinGeometry';
import { anchorOf, pointOn, type ElementAnchors } from './elementAnchor';
import { avatarColour, initials } from './ui';
import { bringIntoView, unlessFullyVisible } from './bringIntoView';
import type { ModalView } from './commentsModal';

const props = defineProps<{
  store: CommentsStore;
  /** The diagram type's element anchors; without them every pin is a position pin. */
  anchors?: ElementAnchors;
  /** Open panel F (the Forge modal). Supplied by the mount so stories can stub it. */
  openModal: (view: ModalView) => void;
  openInConfluence: (commentId: string | null) => void;
}>();

const store = props.store;
const contentBox = ref<Box | null>(null);
const clipBox = ref<Box | null>(null);
const room = ref({ width: window.innerWidth, height: window.innerHeight });
const sidebar = ref<HTMLElement | null>(null);
/** The collapsed width of the feedback host's "Report a bug" tab (FeedbackHost.vue). */
const EDGE_TAB_WIDTH = 32;
/** The narrowest card that still holds the composer's text box and buttons (R2). */
const CARD_MIN_WIDTH = 300;
const edgeTab = ref(false);
let surface: DiagramSurface | null = null;
let frame = 0;
let mutation: MutationObserver | null = null;
let resize: ResizeObserver | null = null;

const framing = computed(() => store.state.placing || store.state.moving);
// Pins and the card belong to the drawing: nothing paints above the top of the
// drawing's window, so a pin near the top stays at its point but does not
// cover the header strip (Conf App division, 2026-12-11).
const layerClip = computed(() => {
  const top = clipBox.value?.top ?? 0;
  return top > 0 ? { clipPath: `inset(${Math.round(top)}px 0px 0px 0px)` } : undefined;
});
const small = computed(() => placeRoom.value.width < SMALL_MACRO.width || placeRoom.value.height < SMALL_MACRO.height);

function measure() {
  frame = 0;
  // findDiagramSurface returns a new object each call: compare its elements.
  // Re-observing every frame made the observer call back every frame, so the
  // layer measured forever with no input.
  const found = findDiagramSurface();
  if (found?.content !== surface?.content || found?.clip !== surface?.clip) {
    if (surface && surface.clip !== found?.clip) resize?.unobserve(surface.clip);
    const clipChanged = found?.clip !== surface?.clip;
    surface = found;
    if (surface && clipChanged) {
      resize?.observe(surface.clip);
      mutation?.observe(surface.clip, { attributes: true, childList: true, subtree: true, attributeFilter: ['transform', 'style', 'width', 'height', 'viewBox'] });
    }
  }
  contentBox.value = surface ? (surface.byShapes ? drawingBox(surface) : boxOf(surface.content)) : null;
  clipBox.value = surface ? boxOf(surface.clip) : null;
  if (contentBox.value) locateElementPins(contentBox.value);
  room.value = { width: window.innerWidth, height: window.innerHeight };
  sidebar.value = room.value.width >= LIST_MIN_MACRO_WIDTH ? document.getElementById(COMMENTS_SIDEBAR_ID) : null;
  edgeTab.value = !!document.querySelector('#zenuml-feedback-host .feedback-edge');
}

/** Find the element of each element pin on a newer diagram version, as a share of the drawing. */
function locateElementPins(content: Box) {
  if (!props.anchors || content.width <= 0 || content.height <= 0) return;
  for (const thread of store.view.value) {
    if (!thread.follow || thread.resolved || thread.elsewhere) continue;
    const anchor = thread.pin!.anchor!;
    const found = props.anchors.find(anchor);
    const point = found && pointOn(found.element, anchor);
    const next = found && point
      ? { x: ((point.x - content.left) / content.width) * 100, y: ((point.y - content.top) / content.height) * 100, certain: found.certain }
      : null;
    const id = thread.root.id;
    if (JSON.stringify(store.state.located[id] ?? null) !== JSON.stringify(next) || !(id in store.state.located)) store.state.located[id] = next;
  }
}

function schedule() {
  if (!frame) frame = requestAnimationFrame(measure);
}

/** A pointer move moves the drawing only while a button is held (a pan or a drag). */
function onPointerMove(event: PointerEvent) {
  stillAfterCard = false;
  if (event.buttons) schedule();
}

const visiblePins = computed(() => {
  const content = contentBox.value;
  const clip = clipBox.value;
  if (!content || !clip) return [];
  return store.pinned.value
    .map(thread => ({ thread, ...toClient(content, thread.at!) }))
    .filter(pin => contains(clip, pin));
});

const draftPoint = computed(() => {
  const pin = store.state.draftPin;
  return pin && contentBox.value ? toClient(contentBox.value, pin) : null;
});

/** The thread at a drawn pin, when one is selected. */
const cardThread = computed<ViewThread | null>(() => {
  const thread = store.selected.value;
  return thread && !thread.resolved && thread.pin && !thread.elsewhere ? thread : null;
});

const anchor = computed(() => {
  if (store.state.draftPin) return draftPoint.value;
  const thread = cardThread.value;
  return thread && contentBox.value ? toClient(contentBox.value, thread.at!) : null;
});

// The real card height: a stale notice or a long thread makes it taller than CARD_SIZE.
const PIN_HALF = 14;
const DOT_HALF = 8;
const cardEl = ref<HTMLElement | null>(null);
const cardHeight = ref(0);
const cardResize = new ResizeObserver(() => { cardHeight.value = cardEl.value?.offsetHeight ?? 0; });
watch(cardEl, (el, old) => {
  if (old) cardResize.unobserve(old);
  if (el) cardResize.observe(el);
});

/** The macro's own height while an open card has made it taller; null when it has not. */
const naturalHeight = ref<number | null>(null);
// With the list docked beside the diagram the card stays left of it: its room
// ends where the drawing's window ends, not at the macro's edge.
// The "Report a bug" tab at the right edge is an existing control drawn above
// the comments layer: the card keeps clear of it too.
const placeRoom = computed(() => {
  const docked = !!sidebar.value && store.state.listOpen && clipBox.value;
  const besideList = docked ? Math.min(room.value.width, clipBox.value!.left + clipBox.value!.width) : room.value.width;
  const clear = Math.min(besideList, edgeTab.value ? room.value.width - EDGE_TAB_WIDTH : besideList);
  // Narrower than the card: the card narrows to that room (R2: in a 360-392 px
  // macro the tab covered Post, the close button or the text box). Below
  // CARD_MIN_WIDTH it may cover the list or the tab, as before, rather than
  // leave for the modal.
  // A macro narrower than the card still uses the modal (the threshold is unchanged).
  const fits = room.value.width >= CARD_SIZE.width && clear >= CARD_MIN_WIDTH;
  const width = fits ? clear : room.value.width;
  const cardWidth = fits ? Math.min(CARD_SIZE.width, clear) : CARD_SIZE.width;
  return { width, height: naturalHeight.value ?? room.value.height, cardWidth };
});

const cardPlace = computed(() => {
  if (!anchor.value || (!store.state.draftPin && !cardThread.value)) return null;
  // Measure from the pin's centre (the pin is 28 px, drawn up and right of its point) so the card never covers it.
  // Placed in the macro's own height, not the grown one, so growing never changes the placement.
  const centre = { x: anchor.value.x + PIN_HALF, y: anchor.value.y - PIN_HALF };
  // The card's real height once it is drawn (a composer is about 158 px, a long
  // thread more); CARD_SIZE only until then. A 240 px floor kept a card that
  // fits above the pin from opening there, and the macro grew instead (N13).
  const card = { width: placeRoom.value.cardWidth, height: cardHeight.value || CARD_SIZE.height };
  // A pin under the card cannot be clicked: prefer a side that covers no other pin.
  const half = small.value ? DOT_HALF : PIN_HALF;
  const openId = store.state.draftPin ? null : cardThread.value?.root.id;
  const others = visiblePins.value
    .filter(pin => pin.thread.root.id !== openId)
    .map(pin => ({ x: pin.x + half, y: pin.y - half }));
  // Never over the macro's title bar and toolbar, above the drawing's window (F17).
  const minTop = Math.max(0, clipBox.value?.top ?? 0);
  const place = placeCard(centre, card, placeRoom.value, PIN_HALF + 8, others, half, minTop);
  return place && { ...place, width: card.width };
});

// Owner's rule (2026-12-10): a macro too short for the card grows while the
// card is open (the Forge frame follows the document height; checked on the
// product) and returns to its own height when the card closes or moves to a
// pin that needs no extra height.
watch(() => cardPlace.value?.height ?? null, need => {
  const own = naturalHeight.value ?? room.value.height;
  if (need !== null && need > own) {
    naturalHeight.value = own;
    document.body.style.minHeight = `${Math.ceil(need)}px`;
  } else if (naturalHeight.value !== null) {
    naturalHeight.value = null;
    document.body.style.minHeight = '';
  }
});

// F9: a card that opens partly outside the page viewport (after a back-link,
// or the composer near the bottom of the screen) is brought into view with its
// pin. Wait for a grown macro: the Forge frame takes its new height a moment
// later, and before that the browser would scroll inside the frame instead.
const BRING_DELAY_MS = 350;
const openKey = computed(() => {
  if (!cardPlace.value) return null;
  return store.state.draftPin ? `draft:${store.state.draftPin.x},${store.state.draftPin.y}` : cardThread.value?.root.id ?? null;
});
let bringTimer: number | undefined;
let stopWatching = () => {};
watch(openKey, key => {
  window.clearTimeout(bringTimer);
  stopWatching();
  if (!key) return;
  bringTimer = window.setTimeout(() => {
    const el = cardEl.value;
    const at = anchor.value;
    if (!el || !at || openKey.value !== key) return;
    stopWatching = unlessFullyVisible(el, () => {
      const card = boxOf(el);
      const top = Math.min(card.top, at.y - PIN_HALF * 2);
      const bottom = Math.max(card.top + card.height, at.y);
      const left = Math.min(card.left, at.x);
      const right = Math.max(card.left + card.width, at.x + PIN_HALF * 2);
      bringIntoView({ left, top, width: right - left, height: bottom - top });
    });
  }, BRING_DELAY_MS);
}, { flush: 'post' });

// N4: a thread that opens inside the docked list (resolved, unpinned, another
// draw.io page) is brought into view the same way, the list for the card.
const listEl = ref<{ $el: HTMLElement } | null>(null);
const listThreadKey = computed(() => (sidebar.value && store.state.listOpen && !cardPlace.value ? store.state.selectedId : null));
watch(listThreadKey, key => {
  if (!key) return;
  window.setTimeout(() => {
    const el = listEl.value?.$el;
    if (!el || listThreadKey.value !== key) return;
    unlessFullyVisible(el, () => bringIntoView(boxOf(el)));
  }, BRING_DELAY_MS);
}, { flush: 'post' });

// Panel F: the macro is narrower than the card, so the thread or the composer opens in the modal.
watch(
  () => [store.state.draftPin, store.state.selectedId, cardPlace.value] as const,
  () => {
    if (!anchor.value || cardPlace.value) return;
    if (store.state.draftPin) {
      const pin = store.state.draftPin;
      store.stopPlacing();
      props.openModal({ kind: 'compose', pin: { x: pin.x, y: pin.y, ...(pin.anchor ? { anchor: pin.anchor } : {}) } });
    } else if (cardThread.value) {
      const id = cardThread.value.root.id;
      store.select(null);
      props.openModal({ kind: 'thread', threadId: id });
    }
  },
);

function openThread(id: string) {
  if (store.state.moving) return;
  store.select(store.state.selectedId === id ? null : id);
}

function closeCard() {
  if (store.state.draftPin) store.stopPlacing();
  else store.select(null);
}

/** Comment mode and Move pin: a click (not a drag) on the drawing places the pin. */
let downAt: { x: number; y: number } | null = null;

function isOurs(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('.dc-layer, #zenuml-feedback-host, [data-testid="diagram-comments-list"]');
}

/** The diagram itself (Mermaid, PlantUML, ZenUML, draw.io), where comment mode places pins. */
function inDiagram(target: EventTarget | null) {
  return target instanceof Element && !isOurs(target) && !!target.closest('.diagram-viewport, .transform-viewport, .graph-viewport');
}

/**
 * Comment mode and Move pin: the diagram is only a place to put the pin, so
 * hover and click do not reach it. A Mermaid node traced its connections on
 * hover and showed its toast over the new pin (F16).
 */
function holdFromDiagram(event: Event) {
  if ((framing.value || stillAfterCard) && inDiagram(event.target)) event.stopPropagation();
}
/**
 * A card that closes (Resolve, ×, Post) leaves the pointer over the diagram;
 * the browser then re-runs hover there with no pointer move, and a Mermaid node
 * under Resolve started "Highlighting connections" (N3). Until the pointer
 * moves, that hover is the card's, not the reader's.
 */
let stillAfterCard = false;
watch(() => !!cardPlace.value, (open, was) => { if (was && !open) stillAfterCard = true; });
const HELD_EVENTS = ['pointerover', 'pointerenter', 'mouseover', 'mouseenter'] as const;

function onPointerDown(event: PointerEvent) {
  downAt = framing.value && !isOurs(event.target) ? { x: event.clientX, y: event.clientY } : null;
}

function onClick(event: MouseEvent) {
  if (!framing.value || isOurs(event.target)) {
    if (!framing.value && cardPlace.value && !isOurs(event.target) && !store.state.draftPin) store.select(null);
    return;
  }
  // In comment mode a click on the diagram is ours, a drag's too: keep it from
  // the diagram (a ZenUML name would start editing, a Mermaid node its trace).
  if (inDiagram(event.target)) {
    event.preventDefault();
    event.stopPropagation();
  }
  if (!downAt) return;
  const moved = Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y);
  downAt = null;
  if (moved > 4 || !clipBox.value || !contains(clipBox.value, { x: event.clientX, y: event.clientY })) return;
  event.preventDefault();
  event.stopPropagation();
  const at = contentBox.value && toPercent(contentBox.value, event.clientX, event.clientY);
  if (!at) return;
  // On an element the pin also keeps the element, so it can follow it after an edit.
  const hit = event.target instanceof Element ? props.anchors?.anchorAt(event.target) : null;
  store.placeAt(hit ? { ...at, anchor: anchorOf(hit, boxOf(hit.element), event.clientX, event.clientY) } : at);
}

function isTyping(target: EventTarget | null) {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

function onKey(event: KeyboardEvent) {
  if (isTyping(event.target)) return;
  if (event.key === 'Escape') {
    if (store.state.moving) store.state.moving = false;
    else if (store.state.placing) store.stopPlacing();
    else if (store.state.selectedId) store.select(null);
    return;
  }
  if ((event.key === 'c' || event.key === 'C') && !event.metaKey && !event.ctrlKey && !event.altKey && store.canComment && store.setup.pins) {
    event.preventDefault();
    store.togglePlacing();
    return;
  }
  if (store.state.placing && !store.state.moving) placeByKey(event);
}

/**
 * N2: comment mode without a pointer. Enter puts the pin at the centre of the
 * part of the drawing in view; the arrow
 * keys then move it, 2% a step, 10% with Shift.
 */
function placeByKey(event: KeyboardEvent) {
  const draft = store.state.draftPin;
  // A pin placed by keyboard: Enter or Tab goes on to the text box.
  if (draft && keyPlaced.value && (event.key === 'Enter' || (event.key === 'Tab' && !event.shiftKey))) {
    const box = cardEl.value?.querySelector('textarea');
    if (!box) return;
    event.preventDefault();
    keyPlaced.value = false;
    box.focus();
    return;
  }
  // A focused button keeps its own Enter, except the Comment button that just
  // started comment mode: a second Enter there places the pin, not leaves.
  const control = event.target instanceof Element ? event.target.closest('button, a, [role="button"]') : null;
  if (event.key === 'Enter' && !draft && (!control || control.matches('[data-testid="comment-trigger"]'))) {
    const seen = clipBox.value && contentBox.value && overlap(clipBox.value, contentBox.value);
    const at = seen && toPercent(contentBox.value!, seen.left + seen.width / 2, seen.top + seen.height / 2);
    if (!at) return;
    event.preventDefault();
    store.placeAt(at);
    keyPlaced.value = true;
    return;
  }
  const step = ARROWS[event.key];
  if (!step || !draft) return;
  event.preventDefault();
  const by = event.shiftKey ? 10 : 2;
  const clamp = (n: number) => Math.min(100, Math.max(0, n));
  store.placeAt({ x: clamp(draft.x + step[0] * by), y: clamp(draft.y + step[1] * by) });
}
// N5 leftover: while the list docks or undocks, the drawing re-lays out over a
// few frames (draw.io for up to 2 s on a slow machine), and pins measured on the
// way were drawn off their node. The pins wait until the drawing's box holds
// still for STILL_FRAMES frames (at most SETTLE_MAX_MS), then draw once.
const STILL_FRAMES = 3;
const SETTLE_MAX_MS = 2000;
const settling = ref(false);
let settleFrame = 0;
let settleTimer: number | undefined;
function endSettle() {
  cancelAnimationFrame(settleFrame);
  window.clearTimeout(settleTimer);
  settling.value = false;
}
watch(() => !!sidebar.value && store.state.listOpen, () => {
  endSettle();
  settling.value = true;
  let last = '';
  let still = 0;
  const step = () => {
    measure();
    const now = JSON.stringify(contentBox.value);
    still = now === last ? still + 1 : 0;
    last = now;
    if (still >= STILL_FRAMES) endSettle();
    else settleFrame = requestAnimationFrame(step);
  };
  settleFrame = requestAnimationFrame(step);
  settleTimer = window.setTimeout(endSettle, SETTLE_MAX_MS);
});

/** The draft pin was placed by Enter and the text box does not have focus yet (N2). */
const keyPlaced = ref(false);
watch(() => store.state.draftPin === null, gone => { if (gone) keyPlaced.value = false; });
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function overlap(a: Box, b: Box): Box | null {
  const left = Math.max(a.left, b.left), top = Math.max(a.top, b.top);
  const width = Math.min(a.left + a.width, b.left + b.width) - left, height = Math.min(a.top + a.height, b.top + b.height) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : null;
}

watch(framing, on => document.documentElement.classList.toggle('dc-placing', on));
// New comments or a moved pin: find their elements again.
watch(() => [store.state.threads, store.state.threadState], schedule);
// While the list is open beside the diagram, the edge buttons (Comment, Report
// a bug) stay narrow: widened on hover they covered the list's right side.
watch(() => !!sidebar.value && store.state.listOpen, on => document.documentElement.classList.toggle('dc-list-open', on), { immediate: true });

onMounted(() => {
  mutation = new MutationObserver(schedule);
  resize = new ResizeObserver(schedule);
  resize.observe(document.body);
  mutation.observe(document.body, { childList: true, subtree: false });
  window.addEventListener('resize', schedule);
  window.addEventListener('scroll', schedule, true);
  window.addEventListener('wheel', schedule, { passive: true, capture: true });
  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, true);
  window.addEventListener('click', onClick, true);
  for (const type of HELD_EVENTS) window.addEventListener(type, holdFromDiagram, true);
  window.addEventListener('keydown', onKey);
  measure();
});

onBeforeUnmount(() => {
  endSettle();
  window.clearTimeout(bringTimer);
  stopWatching();
  mutation?.disconnect();
  resize?.disconnect();
  cardResize.disconnect();
  cancelAnimationFrame(frame);
  window.removeEventListener('resize', schedule);
  window.removeEventListener('scroll', schedule, true);
  window.removeEventListener('wheel', schedule, true);
  window.removeEventListener('pointermove', onPointerMove);
  window.removeEventListener('pointerdown', onPointerDown, true);
  window.removeEventListener('click', onClick, true);
  for (const type of HELD_EVENTS) window.removeEventListener(type, holdFromDiagram, true);
  window.removeEventListener('keydown', onKey);
  document.documentElement.classList.remove('dc-placing', 'dc-list-open');
  if (naturalHeight.value !== null) document.body.style.minHeight = '';
});

// The list goes beside the diagram; in a macro narrower than 640 px (or a
// viewer without the column) it opens in the modal instead (panel D, F).
// Either way the diagram re-fits, so measure again.
watch(() => store.state.listOpen, open => {
  if (open) {
    measure();
    if (!sidebar.value) {
      store.state.listOpen = false;
      // A back-link to a resolved (or unpinned) thread opens that thread (N4).
      const id = store.state.selectedId;
      if (id) store.select(null);
      props.openModal(id ? { kind: 'thread', threadId: id } : { kind: 'list' });
      return;
    }
  }
  requestAnimationFrame(schedule);
});

function nameOf(accountId: string) {
  return store.state.users.get(accountId)?.displayName ?? '';
}

function boxStyle(box: Box) {
  return { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` };
}

</script>

<style scoped>
/* Just above the diagram, the header (2) and the zoom hint (3); below the
   floating pills and the Source panel (5), dialogs (6), menus (20) and the
   "Report a bug" overlay. The layer is a stacking context: pins and the card
   order inside it. */
.dc-layer { position: fixed; inset: 0; z-index: 4; pointer-events: none; }
.dc-frame { position: fixed; box-sizing: border-box; border: 2px solid #0c66e4; border-radius: 4px; pointer-events: none; }
.dc-card-place { position: fixed; z-index: 2; pointer-events: auto; }
.dc-list-docked { margin-right: 32px; } /* clear of the Comment and Report a bug edge buttons */
.dc-card-scroll { overflow-y: auto; box-sizing: border-box; }
.dc-card-place > .dc-card-scroll { width: 100%; }
</style>

<style>
/* The list is open beside the diagram: the edge buttons keep their 32 px width (no label on hover). Not scoped: it styles the edge. */
html.dc-list-open .comment-edge .comment-trigger,
html.dc-list-open .feedback-edge:not(.round) .edge-trigger { width: 32px !important; }
html.dc-list-open .comment-edge .comment-label,
html.dc-list-open .feedback-edge:not(.round) .edge-trigger span { opacity: 0 !important; }
html.dc-list-open .comment-edge .comment-count { left: -10px !important; }

/* Comment mode: the pointer becomes a pin over the diagram (B). Not scoped: it styles the viewer. */
html.dc-placing .diagram-viewport,
html.dc-placing .transform-viewport,
html.dc-placing .graph-viewport,
html.dc-placing .diagram-viewport *,
html.dc-placing .transform-viewport *,
html.dc-placing .graph-viewport * {
  cursor: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24'%3E%3Cpath d='M2 22V12a10 10 0 1 1 10 10z' fill='%230c66e4' stroke='white' stroke-width='2'/%3E%3C/svg%3E") 2 22, crosshair;
}
</style>
