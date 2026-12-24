import EventBus, { type EventMap } from '@/EventBus';
import type { MacroTypeValue } from '@/utils/analytics/catalog';

const READY_EVENT = 'viewerContentReady';
const PAINTED_EVENT = 'viewerContentPainted';
type Receipt = EventMap[typeof PAINTED_EVENT][0];

/**
 * The renderer has put something on screen, an error message included. Only the
 * author row waits for this. It is not a ready receipt: that one also sends
 * `fullscreen_view_ready` and starts a Fullscreen grant.
 */
export function reportContentPainted(element: HTMLElement | undefined | null, macroType: MacroTypeValue): void {
  if (element instanceof HTMLElement) EventBus.$emit(PAINTED_EVENT, { element, macroType });
}

/** Call only after a renderer successfully applied non-empty content. No telemetry here. */
export function reportDiagramReady(element: HTMLElement | undefined | null, macroType: MacroTypeValue, source?: string): void {
  if (element instanceof HTMLElement) EventBus.$emit(READY_EVENT, { element, macroType, source });
  reportContentPainted(element, macroType);
}

/** A render receipt plus visible, connected content; never a click or timeout fallback. */
export function onVisibleDiagramReady(root: () => HTMLElement | null, callback: (macroType: MacroTypeValue) => void): () => void {
  const { receive, stop } = watchVisible(root, callback);
  EventBus.$on(READY_EVENT, receive);
  return () => { stop(); EventBus.$off(READY_EVENT, receive); };
}

export function onVisibleContentPainted(root: () => HTMLElement | null, callback: () => void): () => void {
  const { receive, stop } = watchVisible(root, callback);
  EventBus.$on(PAINTED_EVENT, receive);
  return () => { stop(); EventBus.$off(PAINTED_EVENT, receive); };
}

function watchVisible(root: () => HTMLElement | null, callback: (macroType: MacroTypeValue) => void): { receive: (value: Receipt) => void; stop: () => void } {
  let receipt: Receipt | null = null;
  let stopped = false;
  let complete = false;
  let observer: IntersectionObserver | undefined;
  function check() {
    if (stopped || complete || !receipt || document.visibilityState === 'hidden') return;
    const { element, macroType } = receipt;
    if (!element.isConnected || !root()?.contains(element)) return;
    const r = element.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.bottom <= 0 || r.right <= 0
      || r.top >= window.innerHeight || r.left >= window.innerWidth) return;
    complete = true;
    observer?.disconnect();
    callback(macroType);
  }
  function scheduleCheck() { requestAnimationFrame(() => requestAnimationFrame(check)); }
  function receive(value: Receipt) {
    if (stopped || complete || !root()?.contains(value.element)) return;
    receipt = value;
    observer?.disconnect();
    if (typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(scheduleCheck);
      observer.observe(value.element);
    }
    scheduleCheck();
  }
  document.addEventListener('visibilitychange', scheduleCheck);
  window.addEventListener('resize', scheduleCheck);
  const stop = () => {
    stopped = true; observer?.disconnect();
    document.removeEventListener('visibilitychange', scheduleCheck);
    window.removeEventListener('resize', scheduleCheck);
  };
  return { receive, stop };
}
