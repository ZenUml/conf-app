// What the viewer shows now, for the diagram comments (#1047, pins): whether a
// Mermaid diagram shows its Refined layout, and which draw.io page is open.
//
// The viewer writes this as soon as it changes; the comments start later
// (after the flag, permissions and the diagram's identity) and read the value
// that is current then. An event would be lost: GenericViewer turns Refined on
// before anyone listens. This module is tiny and loaded with the viewer.
import { reactive, watch, watchEffect } from 'vue';

export const viewerView = reactive({
  refined: false,
  graphPage: 0,
  /** A draw.io page the comments ask the viewer to show (a back-link to a pin on that page). */
  requestedGraphPage: null as number | null,
});

/**
 * Ask the draw.io viewer to show page `index`. Resolves true once it does,
 * false when it does not within `timeoutMs` (no such page, or not a draw.io macro).
 */
export function requestGraphPage(index: number, timeoutMs = 4000): Promise<boolean> {
  if (viewerView.graphPage === index) return Promise.resolve(true);
  viewerView.requestedGraphPage = index;
  return new Promise(resolve => {
    const stop = watch(() => viewerView.graphPage, page => {
      if (page !== index) return;
      clearTimeout(timer);
      stop();
      resolve(true);
    }, { flush: 'sync' });
    const timer = setTimeout(() => {
      stop();
      if (viewerView.requestedGraphPage === index) viewerView.requestedGraphPage = null;
      resolve(false);
    }, timeoutMs);
  });
}

/** Keep `setup.refined` and `setup.graphPage` equal to what the viewer shows, now and later. */
export function followViewerView<T extends { refined?: boolean; graphPage?: number }>(setup: T): T {
  watchEffect(() => {
    setup.refined = viewerView.refined;
    setup.graphPage = viewerView.graphPage;
  }, { flush: 'sync' });
  return setup;
}
