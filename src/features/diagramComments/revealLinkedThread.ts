// A back-link to one thread (the "On diagram" line of the Confluence comment,
// or Copy link) opens that thread at its pin. A pin on another draw.io page
// first switches the viewer to that page; only when that fails, or the thread
// has no pin or is resolved, does it open in the list.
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
}

export async function revealLinkedThread(
  comments: RevealTarget,
  nonce: string,
  showGraphPage: (index: number) => Promise<boolean> = requestGraphPage,
): Promise<void> {
  const find = () => comments.view.value.find(t => t.root.nonce === nonce);
  let linked = find();
  if (!linked) return;
  if (!linked.resolved && linked.elsewhere && linked.pin) {
    await showGraphPage(linked.pin.graphPage ?? 0);
    linked = find() ?? linked;
  }
  if (linked.resolved || !linked.pin || linked.elsewhere) comments.state.listOpen = true;
  if (linked.resolved) comments.state.listTab = 'resolved';
  comments.select(linked.root.id);
}
