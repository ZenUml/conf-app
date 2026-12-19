import { describe, it, expect, beforeAll } from 'vitest';
import { applyStep, clearPlayback, collectSteps, stepLabel, stepState, PLAYBACK_ACTIVE_ATTR } from './playback';

// Rendered by the real @zenuml/core, so the selectors are checked against the
// DOM the viewer actually shows, not a hand-written copy of it.
const SOURCE = `A B C
A->B.login() {
  B->C.check()
  return token
}
B->C: notify`;

let root: HTMLElement;

beforeAll(async () => {
  const ZenUml = (await import('@zenuml/core')).default as unknown as new (el: Element) => { render(code: string, opts: object): Promise<unknown> };
  const host = document.createElement('div');
  document.body.appendChild(host);
  await new ZenUml(host).render(SOURCE, { theme: 'theme-default' });
  await new Promise((resolve) => setTimeout(resolve, 500));
  root = host.querySelector<HTMLElement>('.sequence-diagram')!;
}, 20000);

const states = () => collectSteps(root).map((step) =>
  step.querySelector(':scope > .message')?.getAttribute('data-playback'));

describe('sequence playback', () => {
  it('finds every message in reading order', () => {
    const steps = collectSteps(root);
    expect(steps.map((s) => s.dataset.signature?.trim())).toEqual(['login()', 'check()', 'token', 'notify']);
  });

  it('labels a step with its route and words', () => {
    expect(stepLabel(collectSteps(root)[1])).toBe('B → C: check()');
  });

  it('marks done, current and future steps without fading nested messages', () => {
    const steps = collectSteps(root);
    applyStep(root, steps, 1);
    expect(states()).toEqual(['done', 'current', 'future', 'future']);
    // The parent call's whole element is never faded, so its nested messages keep their own state.
    expect(steps[0].hasAttribute('data-playback')).toBe(false);
    expect(root.getAttribute(PLAYBACK_ACTIVE_ATTR)).toBe('true');
  });

  it('marks the activation bar of the current call and of calls not reached yet', () => {
    const steps = collectSteps(root);
    const bar = () => steps[1].querySelector(':scope > .occurrence')?.getAttribute('data-playback') ?? null;
    applyStep(root, steps, 0);
    expect(bar()).toBe('future');
    applyStep(root, steps, 1);
    expect(bar()).toBe('current');
    applyStep(root, steps, 2);
    expect(bar()).toBeNull();
  });

  it('leaves the diagram as it was', () => {
    applyStep(root, collectSteps(root), 2);
    clearPlayback(root);
    expect(root.querySelectorAll('[data-playback]').length).toBe(0);
    expect(root.hasAttribute(PLAYBACK_ACTIVE_ATTR)).toBe(false);
  });

  it('leaves out the implicit starter participant', () => {
    const step = document.createElement('div');
    step.dataset.source = '_STARTER_';
    step.dataset.target = 'Client';
    step.innerHTML = '<div class="message"><div class="name">createOrder()</div></div>';
    expect(stepLabel(step)).toBe('→ Client: createOrder()');
  });

  it('computes step state', () => {
    expect([0, 1, 2].map((i) => stepState(i, 1))).toEqual(['done', 'current', 'future']);
  });

  it('returns no steps without a diagram', () => {
    expect(collectSteps(null)).toEqual([]);
  });
});
