// Bring an open card into the reader's view (F9, PR #1575 user test).
//
// A macro cannot scroll the Confluence page: it is a cross-origin iframe, and
// scrollIntoView stops at the iframe's own document. Focusing an element does
// cross that boundary: the browser scrolls every ancestor to show it. The
// reveal after "Add to page" uses the same trick (utils/byline/revealDiagram.ts).
import type { Box } from './pinGeometry';

/** Scroll the page so `box` (client coordinates in this iframe) is in view; focus stays where it was. */
export function bringIntoView(box: Box, doc: Document = document): void {
  const before = doc.activeElement;
  const anchor = doc.createElement('div');
  anchor.tabIndex = -1;
  anchor.setAttribute('aria-hidden', 'true');
  const scrollTop = doc.defaultView?.scrollY ?? 0;
  anchor.style.cssText = `position: absolute; left: ${Math.round(box.left)}px; top: ${Math.round(box.top + scrollTop)}px; width: ${Math.max(1, Math.round(box.width))}px; height: ${Math.max(1, Math.round(box.height))}px; outline: none; pointer-events: none;`;
  doc.body.appendChild(anchor);
  try {
    anchor.focus();
  } finally {
    anchor.blur();
    anchor.remove();
    if (before instanceof HTMLElement && before !== doc.body) before.focus({ preventScroll: true });
  }
}

/**
 * Call `then` once if `el` is not entirely inside the page viewport. With no
 * root, an IntersectionObserver in an iframe measures against the top page.
 */
export function unlessFullyVisible(el: Element, then: () => void): () => void {
  if (typeof IntersectionObserver !== 'function') return () => {};
  const observer = new IntersectionObserver(entries => {
    observer.disconnect();
    if ((entries[entries.length - 1]?.intersectionRatio ?? 1) < 0.99) then();
  }, { threshold: [0, 0.5, 0.99, 1] });
  observer.observe(el);
  return () => observer.disconnect();
}
