import { mount, enableAutoUnmount } from '@vue/test-utils';
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import SequencePlayback from '@/components/SequencePlayback.vue';

// Same shape @zenuml/core renders: each message is an .interaction with a
// direct .message child; a sync call nests its callee's messages.
function diagram() {
  const root = document.createElement('div');
  root.className = 'zenuml sequence-diagram';
  root.innerHTML = `
    <div class="message-layer">
      <div class="interaction sync" data-source="A" data-target="B">
        <div class="message"><div class="name">login()</div></div>
        <div class="occurrence">
          <div class="interaction sync" data-source="B" data-target="C">
            <div class="message"><div class="name">check()</div></div>
            <div class="occurrence"></div>
          </div>
        </div>
      </div>
      <div class="interaction async" data-source="B" data-target="C">
        <div class="message"><div class="name">notify</div></div>
      </div>
    </div>`;
  document.body.appendChild(root);
  return root;
}

const messageStates = (root: Element) =>
  Array.from(root.querySelectorAll('.interaction > .message')).map((m) => m.getAttribute('data-playback'));
const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key }));

describe('SequencePlayback', () => {
  enableAutoUnmount(afterEach);
  let root: HTMLElement;
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ''; root = diagram(); });
  afterEach(() => vi.useRealTimers());

  const mountIt = () => mount(SequencePlayback, { props: { getRoot: () => root, intervalMs: 1000 }, attachTo: document.body });

  it('plays one message at a time and stops at the last one', async () => {
    mountIt();
    (document.querySelector('[data-testid="sequence-playback-start"]') as HTMLButtonElement).click();
    expect(messageStates(root)).toEqual(['current', 'future', 'future']);
    vi.advanceTimersByTime(1000);
    expect(messageStates(root)).toEqual(['done', 'current', 'future']);
    vi.advanceTimersByTime(5000);
    expect(messageStates(root)).toEqual(['done', 'done', 'current']);
  });

  it('steps with the keyboard and Esc restores the diagram', async () => {
    const wrapper = mountIt();
    (wrapper.vm as unknown as { start(): void }).start();
    press(' ');            // pause the autoplay
    press('ArrowRight');
    expect(messageStates(root)).toEqual(['done', 'current', 'future']);
    press('ArrowLeft');
    expect(messageStates(root)).toEqual(['current', 'future', 'future']);
    press('End');
    expect(messageStates(root)).toEqual(['done', 'done', 'current']);
    press('Escape');
    expect(root.querySelectorAll('[data-playback]').length).toBe(0);
  });

  it('ignores keys until playback starts', () => {
    mountIt();
    press('ArrowRight');
    expect(root.querySelectorAll('[data-playback]').length).toBe(0);
  });

  it('ends playback when the diagram source changes', async () => {
    const wrapper = mountIt();
    (wrapper.vm as unknown as { start(): void }).start();
    await wrapper.setProps({ code: 'A->B: changed' });
    expect(root.querySelectorAll('[data-playback]').length).toBe(0);
  });
});
