// What the viewer shows now, for the diagram comments (#1047, pins): whether a
// Mermaid diagram shows its Refined layout, and which draw.io page is open.
//
// The viewer writes this as soon as it changes; the comments start later
// (after the flag, permissions and the diagram's identity) and read the value
// that is current then. An event would be lost: GenericViewer turns Refined on
// before anyone listens. This module is tiny and loaded with the viewer.
import { reactive, watchEffect } from 'vue';

export const viewerView = reactive({ refined: false, graphPage: 0 });

/** Keep `setup.refined` and `setup.graphPage` equal to what the viewer shows, now and later. */
export function followViewerView<T extends { refined?: boolean; graphPage?: number }>(setup: T): T {
  watchEffect(() => {
    setup.refined = viewerView.refined;
    setup.graphPage = viewerView.graphPage;
  }, { flush: 'sync' });
  return setup;
}
