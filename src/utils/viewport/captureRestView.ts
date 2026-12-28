/**
 * A capture photographs the live DOM, so a zoomed or panned diagram would be
 * exported as is: only the part on screen. Each pan/zoom viewport registers how
 * to show its opening view (the whole diagram) and how to put the reader's view
 * back; a capture holds the opening view while it reads the DOM.
 */

/** Show the opening view and return the function that restores the current one. */
type EnterRestView = () => () => void;

const ATTRIBUTE = 'data-rest-view';
const providers = new WeakMap<Element, EnterRestView>();
/** Captures can overlap (preview and download), so the view is restored by the last one out. */
const held = new WeakMap<Element, { count: number; restore: () => void }>();

export function provideRestView(element: Element, enter: EnterRestView): void {
  element.setAttribute(ATTRIBUTE, '');
  providers.set(element, enter);
}

function hold(element: Element): (() => void) | null {
  let entry = held.get(element);
  if (!entry) {
    const enter = providers.get(element);
    if (!enter) return null;
    entry = { count: 0, restore: enter() };
    held.set(element, entry);
  }
  entry.count += 1;
  return () => {
    entry.count -= 1;
    if (entry.count > 0) return;
    held.delete(element);
    entry.restore();
  };
}

export async function withRestView<T>(node: Element | null | undefined, capture: () => Promise<T>): Promise<T> {
  const releases = node
    ? [node, ...node.querySelectorAll(`[${ATTRIBUTE}]`)].map(hold)
    : [];
  try {
    return await capture();
  } finally {
    releases.forEach((release) => release?.());
  }
}
