// Follow the page url of the page this macro is on (F1, PR #1575 user test).
//
// A same-tab click on a link to this page (the "view at pin" line of a
// Confluence comment, or a pasted Copy link) is an in-app Confluence
// navigation: the macro iframe is NOT reloaded and receives no message,
// postMessage, popstate, hashchange, focus or visibility event. Only the Forge
// context changes: getContext() returns the new `extension.location`
// (checked on staging 2026-12-10, about 0.06 ms per call, no network request).
// So the macro reads it again once a second while the tab is visible.

const INTERVAL_MS = 1000;

/**
 * Call `changed(location)` each time `read()` returns a location other than the
 * last one seen (starting from `initial`). Reads only while the tab is visible,
 * never two at once. Returns a function that stops the watch.
 */
export function watchPageLocation(
  initial: string | undefined,
  read: () => Promise<string | undefined>,
  changed: (location: string) => void,
): () => void {
  let last = initial;
  let reading = false;
  const tick = async () => {
    if (reading || document.visibilityState !== 'visible') return;
    reading = true;
    try {
      const location = await read();
      if (location && location !== last) {
        last = location;
        changed(location);
      }
    } catch {
      // The bridge can be gone while the page navigates away; the next tick reads again.
    } finally {
      reading = false;
    }
  };
  const timer = setInterval(() => { void tick(); }, INTERVAL_MS);
  return () => clearInterval(timer);
}

type Listener = (location: string) => void;
const listeners = new Set<Listener>();

/** Listen for a new page location seen by `followPageLocation`. Returns the unsubscribe. */
export function onPageLocation(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let stopFollowing: (() => void) | null = null;

/** Start the one watch of this macro iframe; listeners get every new location. */
export function followPageLocation(initial: string | undefined, read: () => Promise<string | undefined>): void {
  if (stopFollowing) return;
  stopFollowing = watchPageLocation(initial, read, location => {
    for (const listener of listeners) listener(location);
  });
}
