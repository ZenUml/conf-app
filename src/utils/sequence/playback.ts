/**
 * Step-by-step playback for ZenUML sequence diagrams (prototype).
 *
 * @zenuml/core renders every message as an `.interaction` element in the
 * message layer, in source order, with the arrow and label in a direct
 * `.message` child. A sync call nests its callee's messages inside its own
 * `.occurrence`, so fading a whole `.interaction` would also fade the messages
 * inside it. Playback therefore marks only each step's own parts:
 *
 *   - the `.message` child (arrow + label), and
 *   - the `.occurrence` child (activation bar) of the current step and of steps not reached yet,
 *   - the header of a fragment (alt, loop, ...) whose first step is not reached.
 *
 * The state is a `data-playback` attribute (done | current | future); the CSS
 * that reads it lives with the component that mounts playback. Nothing here
 * changes the diagram source or the rendered layout, so leaving playback is
 * just `clearPlayback`.
 */

export type StepState = 'done' | 'current' | 'future';

export const PLAYBACK_ATTR = 'data-playback';
export const PLAYBACK_ACTIVE_ATTR = 'data-playback-active';

function directChild(el: Element, className: string): HTMLElement | null {
  for (const child of Array.from(el.children)) {
    if (child.classList.contains(className)) return child as HTMLElement;
  }
  return null;
}

/** Every message of the diagram, in the order the diagram reads. */
export function collectSteps(root: Element | null | undefined): HTMLElement[] {
  if (!root) return [];
  const layer = root.querySelector('.message-layer') ?? root;
  return Array.from(layer.querySelectorAll<HTMLElement>('.interaction'))
    .filter((el) => directChild(el, 'message') !== null);
}

export function stepState(stepIndex: number, current: number): StepState {
  if (stepIndex < current) return 'done';
  if (stepIndex === current) return 'current';
  return 'future';
}

/** The words of a step's label, for the playback bar and screen readers. */
export function stepLabel(step: HTMLElement | undefined): string {
  if (!step) return '';
  const message = directChild(step, 'message');
  const name = message?.querySelector('.name');
  const text = (name?.textContent ?? message?.textContent ?? '').replace(/\s+/g, ' ').trim();
  // Core names the implicit caller of a first message `_STARTER_`; it has no label.
  const shown = (name: string | undefined) => (name && name !== '_STARTER_' ? name : '');
  const from = shown(step.dataset.source ?? step.dataset.origin);
  const to = shown(step.dataset.target ?? step.dataset.to);
  const route = from && to ? `${from} → ${to}` : to ? `→ ${to}` : '';
  return [route, text].filter(Boolean).join(': ');
}

function setState(el: Element | null, state: StepState | null) {
  if (!el) return;
  if (state === null) el.removeAttribute(PLAYBACK_ATTR);
  else el.setAttribute(PLAYBACK_ATTR, state);
}

/**
 * Show the diagram as it stands at step `current` (0-based). Steps before it
 * read as done, the step itself is highlighted, later steps are faded.
 */
export function applyStep(root: Element, steps: HTMLElement[], current: number) {
  root.setAttribute(PLAYBACK_ACTIVE_ATTR, 'true');
  steps.forEach((step, index) => {
    const state = stepState(index, current);
    setState(directChild(step, 'message'), state);
    // The current call's activation bar is marked too, so it can grow in as the message arrives.
    setState(directChild(step, 'occurrence'), state === 'done' ? null : state);
  });
  // A fragment frame (alt, loop, opt, ...) fades with its first message.
  root.querySelectorAll<HTMLElement>('.fragment').forEach((fragment) => {
    const first = steps.findIndex((step) => fragment.contains(step));
    const header = directChild(fragment, 'header');
    const state = first === -1 ? null : stepState(first, current);
    setState(header, state === 'future' ? 'future' : null);
  });
}

/** Leave playback: the diagram looks exactly as it did before. */
export function clearPlayback(root: Element | null | undefined) {
  if (!root) return;
  root.removeAttribute(PLAYBACK_ACTIVE_ATTR);
  root.querySelectorAll(`[${PLAYBACK_ATTR}]`).forEach((el) => el.removeAttribute(PLAYBACK_ATTR));
}
