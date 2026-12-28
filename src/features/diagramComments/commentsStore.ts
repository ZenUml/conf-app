// The comments of one diagram in one macro (#1047, pins): what is loaded, what
// the reader is doing (placing a pin, reading a thread, browsing the list), and
// the writes. The pin layer, the list and the Forge modal all render from it.
import { computed, reactive } from 'vue';
import { diagramLink, type PinPosition } from '@/features/diagramLink/linkReveal';
import { revealThread } from './revealLinkedThread';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import type { AnalyticsProperties } from '@/utils/analytics/types';
import type { MacroTypeValue } from '@/utils/analytics/catalog';
import { buildCommentAdf, buildReplyAdf, newNonce } from './commentBody';
import {
  ConfluenceStatusError,
  postDiagramComment,
  postReply,
  readPageThreads,
  readUsers,
  setResolved,
  type CommentHost,
  type CommentPermissions,
  type ConfluenceUser,
  type DiagramThread,
  type PostOutcome,
  type Resolution,
} from './confluenceComments';
import { readThreadState, updateThreadEntry, type ThreadState } from './threadState';
import type { ElementAnchor } from './elementAnchor';
import type { Percent } from './pinGeometry';

/** Everything a macro knows about its diagram and reader. Serialisable: the Forge modal gets a copy. */
export interface CommentsSetup {
  host: CommentHost;
  /** The host page's url (forgeContext.extension.location). */
  pageUrl: string;
  localId: string;
  /** The diagram's custom content id. For an Embed, the embedded diagram's. */
  diagramId: string;
  diagramTitle: string;
  /** The version the reader sees; a pin placed on another version is "stale". */
  diagramVersion?: number;
  creatorAccountId?: string;
  macroType: MacroTypeValue;
  /** The reader's accountId. */
  me: string;
  /** False for OpenAPI and AsyncAPI: list only. */
  pins: boolean;
  permissions: CommentPermissions;
  /** draw.io / Graph page shown now (0-based). */
  graphPage?: number;
  /** Mermaid Refined layout shown now. */
  refined?: boolean;
}

export interface ViewThread extends Omit<DiagramThread, 'resolved'> {
  /** The stored pin: moved position, else the link's. Null: list only. */
  pin: PinPosition | null;
  /** Where the pin is drawn: on its element when the element was found, else the stored position. */
  at: Percent | null;
  /** An element pin on a newer diagram version: its element is looked up in the render. */
  follow: boolean;
  resolved: boolean;
  /** Who resolved it in Confluence, and when; null while open. */
  resolution: Resolution | null;
  /** Placed on another diagram version or layout: drawn amber and dashed, with a notice. */
  stale: boolean;
  /**
   * Why it is amber. version: the diagram changed since a position pin was placed.
   * layout: placed in the other Mermaid layout. element: its element changed or is gone.
   * twin: identical elements, it may be on another one.
   */
  staleReason: 'version' | 'layout' | 'element' | 'twin' | null;
  /** Placed on another draw.io page: listed, not drawn here. */
  elsewhere: boolean;
}

export type Notice = { threadId: string | null; text: string } | null;

/** An element pin's element in the current render: a share of the drawing, or null when not found. */
export type Located = (Percent & { certain: boolean }) | null;

export function createCommentsStore(setup: CommentsSetup, surface: 'viewer' | 'modal' = 'viewer') {
  const state = reactive({
    status: 'loading' as 'loading' | 'ready' | 'error',
    threads: [] as DiagramThread[],
    /** Every diagram thread id on the page (all diagrams), from the last complete read. */
    liveIds: null as Set<string> | null,
    threadState: { threads: {} } as ThreadState,
    users: new Map<string, ConfluenceUser>(),
    /** Comment mode: the next click on the diagram drops a pin. */
    placing: false,
    /** The pin dropped in comment mode, waiting for its first comment. */
    draftPin: null as PinPosition | null,
    selectedId: null as string | null,
    /** The selected thread's pin is being moved: the next click places it. */
    moving: false,
    listOpen: false,
    listTab: 'open' as 'open' | 'resolved',
    /** Hovered or focused in the list or on the diagram: highlighted in both. */
    highlightId: null as string | null,
    busy: false,
    notice: null as Notice,
    /** Element pins on a newer version, by thread id, as the pin layer last found them. */
    located: {} as Record<string, Located>,
  });

  const base = (): AnalyticsProperties => ({ feature_area: 'diagram_comments', surface, macro_type: setup.macroType });
  const statusOf = (error: unknown) => (error instanceof ConfluenceStatusError ? { http_status: error.status } : {});

  const view = computed<ViewThread[]>(() =>
    state.threads.map(thread => {
      const entry = state.threadState.threads[thread.root.id] ?? {};
      const pin = setup.pins ? (entry.pin ?? thread.root.pin) : null;
      const elsewhere = !!pin && (pin.graphPage ?? 0) !== (setup.graphPage ?? 0);
      const edited = !!pin && pin.dv !== undefined && setup.diagramVersion !== undefined && pin.dv !== setup.diagramVersion;
      // An element pin that finds its element follows it, even on a newer version.
      const follow = edited && !!pin.anchor;
      const located = follow ? state.located[thread.root.id] : undefined;
      const staleReason = !pin ? null
        : follow ? (located === undefined || located?.certain ? null : located ? 'twin' : 'element') // undefined: not looked up
          : edited ? 'version'
            : !!pin.refined !== !!setup.refined ? 'layout'
              : null;
      const at = located ? { x: located.x, y: located.y } : pin && { x: pin.x, y: pin.y };
      return { ...thread, pin, at, follow, resolved: !!thread.resolved, resolution: thread.resolved, stale: !!staleReason, staleReason, elsewhere };
    }),
  );
  const open = computed(() => view.value.filter(t => !t.resolved));
  const resolved = computed(() => view.value.filter(t => t.resolved));
  /** Pins drawn on the diagram: open threads with a position on this page. */
  const pinned = computed(() => open.value.filter(t => t.pin && !t.elsewhere));
  const selected = computed(() => view.value.find(t => t.root.id === state.selectedId) ?? null);

  const creator = computed(() => (setup.creatorAccountId ? state.users.get(setup.creatorAccountId) : undefined));
  /** Auto-mention on a new thread: the creator, unless an app made the diagram or the reader is the creator. */
  const suggestedMention = computed(() => {
    const user = creator.value;
    if (!user || user.accountType === 'app' || user.accountId === setup.me) return null;
    return user;
  });
  // F26: a reader without comment permission reads only. A setup without
  // permissions (an older modal context) is read-only too, never writable.
  const mayComment = setup.permissions?.comment === true;
  const canReply = mayComment;
  // Conf App division, 2026-12-10: Confluence lets anyone who can comment resolve
  // and reopen a footer comment, so the diagram does too (one rule, one state).
  const canResolve = mayComment;
  /** Move a pin: page editors who may also comment (the thread author too, when they can edit the page). */
  const canMove = (thread: ViewThread) => setup.pins && mayComment && setup.permissions?.edit === true && !!thread.pin;

  // Bumped by every write: a read that started before a write must not overwrite
  // what the write stored (a refresh on select racing a Move pin, for example).
  let writes = 0;

  /** Read the threads, their state and authors. Throws on failure; `load` reports it. */
  async function fetchAll() {
    const started = writes;
    const [all, threadState] = await Promise.all([
      readPageThreads(setup.host, root => root.diagramId === setup.diagramId),
      readThreadState(setup.host),
    ]);
    const mine = all.filter(t => t.root.diagramId === setup.diagramId);
    const ids = mine.flatMap(t => [t.root.authorId, ...t.replies.map(r => r.authorId), ...(t.resolved?.by ? [t.resolved.by] : [])]);
    const users = await readUsers([setup.me, ...(setup.creatorAccountId ? [setup.creatorAccountId] : []), ...ids]);
    if (started !== writes && state.status === 'ready') return;
    state.users = users;
    state.threads = mine;
    state.liveIds = new Set(all.map(t => t.root.id));
    state.threadState = threadState;
    state.status = 'ready';
  }

  /** Read again without the loading state: an open card picks up replies posted meanwhile (F11). */
  async function refresh() {
    try {
      await fetchAll();
    } catch (error) {
      console.warn('[diagram comments] refresh failed', error);
    }
  }

  async function load() {
    state.status = 'loading';
    try {
      await fetchAll();
    } catch (error) {
      console.error('[diagram comments] load failed', error);
      state.status = 'error';
      trackAnalyticsEvent('diagram_comment_load_failed', { ...base(), ...statusOf(error) });
    }
  }

  function startPlacing() {
    if (!mayComment) return;
    state.placing = true;
    state.draftPin = null;
    state.selectedId = null;
    state.moving = false;
    state.notice = null;
  }

  function stopPlacing() {
    state.placing = false;
    state.draftPin = null;
  }

  function togglePlacing() {
    if (state.placing) stopPlacing();
    else startPlacing();
  }

  /** A click in comment mode (or with Move pin armed) at this share of the diagram, on an element or not. */
  function placeAt(at: { x: number; y: number; anchor?: ElementAnchor }) {
    if (!mayComment) return;
    const pin: PinPosition = {
      x: at.x,
      y: at.y,
      ...(at.anchor ? { anchor: at.anchor } : {}),
      ...(setup.diagramVersion !== undefined ? { dv: setup.diagramVersion } : {}),
      ...(setup.graphPage ? { graphPage: setup.graphPage } : {}),
      ...(setup.refined ? { refined: true } : {}),
    };
    if (state.moving && state.selectedId) {
      void movePin(state.selectedId, pin);
      return;
    }
    if (state.placing) state.draftPin = pin;
  }

  /**
   * Show a thread (or none). `counted`: the reader's action was already counted
   * elsewhere, e.g. the small-macro modal showing the thread whose pin the
   * viewer just counted, so one click is one diagram_comment_thread_opened.
   */
  function select(id: string | null, options: { counted?: boolean } = {}) {
    state.selectedId = id;
    state.moving = false;
    state.notice = null;
    if (id) {
      stopPlacing();
      if (!options.counted) trackAnalyticsEvent('diagram_comment_thread_opened', base());
      // Show replies posted since the page loaded (F11).
      if (state.status === 'ready') void refresh();
    }
  }

  function noticeFor(outcome: PostOutcome, threadId: string | null): Notice {
    if (outcome.kind === 'rejected') {
      return {
        threadId,
        text: outcome.status === 403
          ? "You don't have permission to comment on this page."
          : `Confluence didn't accept this comment (HTTP ${outcome.status}). Your text is kept.`,
      };
    }
    return { threadId, text: 'Your comment was not posted. Your text is kept; try again.' };
  }

  function failed(outcome: PostOutcome, kind: 'thread' | 'reply') {
    trackAnalyticsEvent('diagram_comment_post_failed', {
      ...base(),
      comment_kind: kind,
      failure_reason: outcome.kind,
      ...('status' in outcome && outcome.status ? { http_status: outcome.status } : {}),
    });
  }

  function unconfirmed(error: unknown, kind: 'thread' | 'reply', threadId: string | null): Notice {
    console.error('[diagram comments] could not confirm the post', error);
    trackAnalyticsEvent('diagram_comment_post_failed', { ...base(), comment_kind: kind, failure_reason: 'unconfirmed', ...statusOf(error) });
    return {
      threadId,
      text: "We couldn't confirm whether your comment was posted. Check the page comments in Confluence before posting again.",
    };
  }

  /** Post a new thread at the draft pin (or without a pin: list only). True when posted. */
  async function postThread(text: string, mention: ConfluenceUser | null): Promise<boolean> {
    const body = text.trim();
    if (!mayComment || !body || state.busy) return false;
    state.busy = true;
    state.notice = null;
    const nonce = newNonce();
    const pin = setup.pins ? state.draftPin : null;
    const adf = buildCommentAdf({
      text: body,
      mention,
      link: {
        href: diagramLink(setup.pageUrl, { diagramId: setup.diagramId, localId: setup.localId, nonce, pin }),
        label: `On diagram: ${setup.diagramTitle}${pin ? ' · view at pin' : ''}`,
      },
    });
    // The modal's composer is live before its first read ends: a slower first
    // read must not replace the read that shows this comment.
    writes++;
    try {
      const outcome = await postDiagramComment(setup.host, setup.diagramId, nonce, adf);
      if (outcome.kind !== 'posted') {
        failed(outcome, 'thread');
        state.notice = noticeFor(outcome, null);
        return false;
      }
      trackAnalyticsEvent('diagram_comment_posted', {
        ...base(),
        comment_kind: 'thread',
        has_pin: !!pin,
        has_element_anchor: !!pin?.anchor,
        has_creator_mention: !!mention,
        is_read_back: outcome.readBack,
      });
      await load();
      const posted = state.threads.find(t => t.root.nonce === nonce);
      state.placing = false;
      state.draftPin = null;
      if (posted) state.selectedId = posted.root.id;
      return true;
    } catch (error) {
      state.notice = unconfirmed(error, 'thread', null);
      return false;
    } finally {
      state.busy = false;
    }
  }

  async function reply(threadId: string, text: string): Promise<boolean> {
    const body = text.trim();
    if (!mayComment || !body || state.busy) return false;
    state.busy = true;
    state.notice = null;
    const known = new Set(state.threads.find(t => t.root.id === threadId)?.replies.map(r => r.id) ?? []);
    try {
      const outcome = await postReply(setup.host, threadId, setup.me, buildReplyAdf(body), known);
      if (outcome.kind !== 'posted') {
        failed(outcome, 'reply');
        state.notice = noticeFor(outcome, threadId);
        return false;
      }
      trackAnalyticsEvent('diagram_comment_posted', { ...base(), comment_kind: 'reply', is_read_back: outcome.readBack });
      await load();
      return true;
    } catch (error) {
      state.notice = unconfirmed(error, 'reply', threadId);
      return false;
    } finally {
      state.busy = false;
    }
  }

  async function changeEntry(threadId: string, change: 'pin_moved', apply: Parameters<typeof updateThreadEntry>[2]) {
    if (state.busy) return;
    state.busy = true;
    state.notice = null;
    try {
      // Prune with the comments that exist now, read after the property in each
      // attempt: a thread posted since (by anyone, on any diagram) keeps its entry.
      const readLive = () => readPageThreads(setup.host).then(all => {
        state.liveIds = new Set(all.map(t => t.root.id));
        return state.liveIds;
      }, () => null);
      writes++;
      state.threadState = await updateThreadEntry(setup.host, threadId, apply, readLive);
      trackAnalyticsEvent('diagram_comment_state_changed', { ...base(), state_change: change });
    } catch (error) {
      console.error('[diagram comments] could not save', change, error);
      trackAnalyticsEvent('diagram_comment_state_change_failed', { ...base(), state_change: change, ...statusOf(error) });
      state.notice = { threadId, text: "Couldn't save this change in Confluence. Try again." };
    } finally {
      state.busy = false;
    }
  }

  /**
   * Resolve or reopen with Confluence's own resolve (F10). Before resolving, read
   * the thread again: when replies came in since the reader last saw it, show
   * them and wait for the next click instead of resolving unseen (F11).
   */
  async function setThreadResolved(threadId: string, resolved: boolean) {
    if (!mayComment || state.busy) return;
    state.busy = true;
    state.notice = null;
    const change = resolved ? 'resolved' : 'reopened';
    try {
      if (resolved) {
        const seen = state.threads.find(t => t.root.id === threadId)?.replies.length ?? 0;
        await fetchAll();
        const now = state.threads.find(t => t.root.id === threadId);
        if (now && now.replies.length > seen) {
          state.notice = { threadId, text: 'New replies came in. Read them, then resolve.' };
          return;
        }
      }
      writes++;
      await setResolved(threadId, resolved);
      trackAnalyticsEvent('diagram_comment_state_changed', { ...base(), state_change: change });
      await refresh();
    } catch (error) {
      console.error('[diagram comments] could not save', change, error);
      trackAnalyticsEvent('diagram_comment_state_change_failed', { ...base(), state_change: change, ...statusOf(error) });
      state.notice = { threadId, text: "Couldn't save this change in Confluence. Try again." };
    } finally {
      state.busy = false;
    }
  }

  async function resolve(threadId: string) {
    await setThreadResolved(threadId, true);
    if (!state.notice && state.selectedId === threadId && !state.listOpen) state.selectedId = null;
  }

  async function reopen(threadId: string) {
    await setThreadResolved(threadId, false);
  }

  async function movePin(threadId: string, pin: PinPosition) {
    state.moving = false;
    if (!mayComment) return;
    await changeEntry(threadId, 'pin_moved', entry => ({ ...entry, pin }));
  }

  function threadLink(thread: ViewThread): string {
    return diagramLink(setup.pageUrl, {
      diagramId: setup.diagramId,
      localId: setup.localId,
      nonce: thread.root.nonce,
      pin: thread.pin,
    });
  }

  return {
    setup,
    state,
    view,
    open,
    resolved,
    pinned,
    selected,
    suggestedMention,
    canComment: mayComment,
    canReply,
    canResolve,
    canMove,
    load,
    refresh,
    /** Open a thread at its pin the way a back-link does: switch the draw.io page first (F22). */
    reveal: (id: string) => revealThread({ view, state, select, refresh }, id),
    startPlacing,
    stopPlacing,
    togglePlacing,
    placeAt,
    select,
    postThread,
    reply,
    resolve,
    reopen,
    movePin,
    threadLink,
  };
}

export type CommentsStore = ReturnType<typeof createCommentsStore>;
