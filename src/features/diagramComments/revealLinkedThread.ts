// One way to open a thread at its pin (F22, PR #1575 user test), used by the
// back-link (the "On diagram" line of the Confluence comment, or Copy link)
// and by a list row. A pin on another draw.io page first switches the viewer
// to that page; only when that fails, or the thread has no pin or is resolved,
// does it open in the list.
import type { ComputedRef } from 'vue';
import { requestGraphPage } from './viewerView';

interface LinkedThread {
  root: { id: string; nonce?: string | null };
  pin: { graphPage?: number } | null;
  resolved: boolean;
  elsewhere: boolean;
}

interface RevealTarget {
  view: ComputedRef<readonly LinkedThread[]>;
  state: { listOpen: boolean; listTab: string };
  select: (id: string) => void;
  /** Read the comments again: a back-link can name a thread posted after this page loaded. */
  refresh?: () => Promise<void>;
}

type ShowGraphPage = (index: number) => Promise<boolean>;

async function reveal(
  comments: RevealTarget,
  find: () => LinkedThread | undefined,
  showGraphPage: ShowGraphPage,
): Promise<void> {
  let thread = find();
  if (!thread && comments.refresh) {
    await comments.refresh();
    thread = find();
  }
  if (!thread) return;
  if (!thread.resolved && thread.elsewhere && thread.pin) {
    await showGraphPage(thread.pin.graphPage ?? 0);
    thread = find() ?? thread;
  }
  if (thread.resolved || !thread.pin || thread.elsewhere) comments.state.listOpen = true;
  if (thread.resolved) comments.state.listTab = 'resolved';
  comments.select(thread.root.id);
}

/** Open the thread a back-link names, by the nonce in the link. */
export function revealLinkedThread(
  comments: RevealTarget,
  nonce: string,
  showGraphPage: ShowGraphPage = requestGraphPage,
): Promise<void> {
  return reveal(comments, () => comments.view.value.find(t => t.root.nonce === nonce), showGraphPage);
}

/** Open a thread by its comment id (a list row). */
export function revealThread(
  comments: RevealTarget,
  id: string,
  showGraphPage: ShowGraphPage = requestGraphPage,
): Promise<void> {
  return reveal(comments, () => comments.view.value.find(t => t.root.id === id), showGraphPage);
}
