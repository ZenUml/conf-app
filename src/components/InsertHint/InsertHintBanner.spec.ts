import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import InsertHintBanner from './InsertHintBanner.vue';

enableAutoUnmount(afterEach);

function selectedTitle(wrapper: ReturnType<typeof mount>) {
  return wrapper.find('[role="tab"][aria-selected="true"] .ih-tab-title').text();
}

function command(wrapper: ReturnType<typeof mount>) {
  return wrapper.find('[data-testid="insert-hint-command"]').text();
}

function typed(wrapper: ReturnType<typeof mount>) {
  return wrapper.find('[data-testid="insert-hint-typed"]').text();
}

function keyCap(wrapper: ReturnType<typeof mount>) {
  const el = wrapper.find('[data-testid="insert-hint-key"]');
  return el.exists() ? el.text() : null;
}

function menuRows(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('.ih-menu-title').map((r) => r.text());
}

function chip(wrapper: ReturnType<typeof mount>) {
  const el = wrapper.find('[data-testid="insert-hint-chip"]');
  return el.exists() ? el.text() : null;
}

function bar(wrapper: ReturnType<typeof mount>) {
  return wrapper.find('[data-testid="insert-hint-progress"]').attributes('style');
}

async function advance(ms: number) {
  // rAF runs every 16 ms under fake timers.
  await vi.advanceTimersByTimeAsync(ms);
}

describe('InsertHintBanner', () => {
  let visible = true;
  beforeEach(() => {
    visible = true;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {}
        observe() {
          if (visible) this.cb([{ isIntersecting: true }]);
        }
        disconnect() {}
      },
    );
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'setTimeout'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('rotates once with 4 s per tab: Mermaid, draw.io, Swagger, back to Mermaid at rest', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    expect(command(wrapper)).toBe('/mermaid');

    await advance(3900);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    await advance(200);
    expect(selectedTitle(wrapper)).toBe('draw.io');
    expect(command(wrapper)).toBe('/drawio');

    await advance(4000);
    expect(selectedTitle(wrapper)).toBe('Swagger');
    expect(command(wrapper)).toBe('/swagger');

    await advance(4000);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    // Rest state: chip, no overlay, full bar.
    expect(chip(wrapper)).toBe('Mermaid');
    expect(keyCap(wrapper)).toBeNull();
    expect(bar(wrapper)).toContain('width: 100%');

    await advance(10000);
    expect(selectedTitle(wrapper)).toBe('Mermaid');

    const changes = wrapper.emitted('tab-change')!.map(([p]) => p);
    expect(changes).toEqual([
      { tab: 'drawio', source: 'auto' },
      { tab: 'swagger', source: 'auto' },
      { tab: 'mermaid', source: 'auto' },
    ]);
  });

  it('types the Mermaid command in sync with the design keyframes', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    // 0.0 s: empty line with caret, no menu, no key.
    expect(typed(wrapper)).toBe('');
    expect(keyCap(wrapper)).toBeNull();
    expect(wrapper.find('[data-testid="insert-hint-menu"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="insert-hint-skeleton"]').exists()).toBe(true);

    await advance(320);
    expect(typed(wrapper)).toBe('/');
    expect(keyCap(wrapper)).toBe('/');
    expect(menuRows(wrapper)).toEqual(['Diagram (Mermaid, PlantUML & ZenUML)', 'Embed a Diagram, Graph or API Spec']);
    expect(wrapper.find('.ih-menu-row-hl').exists()).toBe(false);
    // The skeleton lines are hidden while the menu is open.
    expect(wrapper.find('[data-testid="insert-hint-skeleton"]').exists()).toBe(false);

    await advance(500); // 0.82 s
    expect(typed(wrapper)).toBe('/mer');
    expect(keyCap(wrapper)).toBe('R');
    expect(wrapper.find('.ih-menu-row-hl').exists()).toBe(true);

    await advance(400); // 1.22 s
    expect(typed(wrapper)).toBe('/mermaid');
    expect(keyCap(wrapper)).toBe('D');

    await advance(300); // 1.52 s
    expect(keyCap(wrapper)).toBe('Enter ↵');
    expect(wrapper.find('.ih-menu-row-pressed').exists()).toBe(true);

    await advance(300); // 1.82 s
    expect(wrapper.find('[data-testid="insert-hint-menu"]').exists()).toBe(false);
    expect(keyCap(wrapper)).toBeNull();
    expect(chip(wrapper)).toBe('Mermaid');
    expect(wrapper.find('[data-testid="insert-hint-skeleton"]').exists()).toBe(true);
  });

  it('types per character between the keyframes', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await advance(500);
    expect(typed(wrapper)).toBe('/m');
    await advance(200);
    expect(typed(wrapper)).toBe('/me');
  });

  it('uses the real macro titles and keys on draw.io and Swagger', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false, initialTab: 'drawio' }, attachTo: document.body });
    await advance(820);
    expect(typed(wrapper)).toBe('/dra');
    expect(keyCap(wrapper)).toBe('A');
    expect(menuRows(wrapper)).toEqual(['Graph (DrawIO)']);
    await advance(400);
    expect(typed(wrapper)).toBe('/drawio');
    expect(keyCap(wrapper)).toBe('O');
    await advance(600);
    expect(chip(wrapper)).toBe('draw.io');

    const swagger = mount(InsertHintBanner, { props: { reducedMotion: false, initialTab: 'swagger' }, attachTo: document.body });
    await advance(820);
    expect(typed(swagger)).toBe('/swa');
    expect(menuRows(swagger)).toEqual(['OpenAPI / Swagger']);
    await advance(400);
    expect(typed(swagger)).toBe('/swagger');
    expect(keyCap(swagger)).toBe('R');
  });

  it('keeps the preview empty until 1.8 s, then builds it to full by 4.0 s', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    const bt = () => wrapper.find('svg.ih-preview').attributes('style');
    await advance(1700);
    expect(bt()).toContain('--bt: 0');
    await advance(1000); // 2.7 s: partway
    expect(bt()).toMatch(/--bt: [89]\d\d/);
    await advance(1250); // 3.95 s
    expect(bt()).toMatch(/--bt: 2[01]\d\d/);
  });

  it('does not rotate while the banner is off screen', async () => {
    visible = false;
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await advance(10000);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    expect(typed(wrapper)).toBe('');
    expect(wrapper.emitted('tab-change')).toBeUndefined();
  });

  it('pauses typing, build and bar while the pointer is over the banner', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await advance(820);
    await wrapper.find('.ih-banner').trigger('mouseenter');
    expect(wrapper.find('[data-testid="insert-hint-paused"]').exists()).toBe(true);
    const before = bar(wrapper);
    await advance(6000);
    expect(typed(wrapper)).toBe('/mer');
    expect(bar(wrapper)).toBe(before);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    await wrapper.find('.ih-banner').trigger('mouseleave');
    await advance(3300);
    expect(selectedTitle(wrapper)).toBe('draw.io');
  });

  it('the progress bar is t / 4 s', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await advance(2000);
    expect(bar(wrapper)).toContain('width: 50%');
  });

  it('a click plays that tab once, then no further rotation, source "click"', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await wrapper.findAll('[role="tab"]')[2].trigger('click');
    expect(selectedTitle(wrapper)).toBe('Swagger');
    expect(typed(wrapper)).toBe('');
    await advance(320);
    expect(typed(wrapper)).toBe('/');
    await advance(10000);
    expect(selectedTitle(wrapper)).toBe('Swagger');
    expect(chip(wrapper)).toBe('Swagger');
    expect(wrapper.emitted('tab-change')).toEqual([[{ tab: 'swagger', source: 'click' }]]);
  });

  it('Arrow Down shows the next tab at rest at once, source "keyboard"', async () => {
    const wrapper = mount(InsertHintBanner, { props: { autoRotate: false }, attachTo: document.body });
    await wrapper.find('[role="tablist"]').trigger('keydown', { key: 'ArrowDown' });
    expect(selectedTitle(wrapper)).toBe('draw.io');
    expect(chip(wrapper)).toBe('draw.io');
    expect(keyCap(wrapper)).toBeNull();
    expect(bar(wrapper)).toContain('width: 100%');
    expect(wrapper.emitted('tab-change')).toEqual([[{ tab: 'drawio', source: 'keyboard' }]]);
  });

  it('with reduced motion it shows the rest state: chip, no overlay, full bar, no rotation', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: true }, attachTo: document.body });
    await advance(10000);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    expect(chip(wrapper)).toBe('Mermaid');
    expect(keyCap(wrapper)).toBeNull();
    expect(bar(wrapper)).toContain('width: 100%');
    await wrapper.findAll('[role="tab"]')[1].trigger('click');
    expect(chip(wrapper)).toBe('draw.io');
    expect(wrapper.emitted('tab-change')).toEqual([[{ tab: 'drawio', source: 'click' }]]);
  });

  it('Replay plays the current tab again and reports it; dismiss reports dismiss', async () => {
    const wrapper = mount(InsertHintBanner, { props: { autoRotate: false, initialTab: 'drawio' }, attachTo: document.body });
    expect(chip(wrapper)).toBe('draw.io');
    await wrapper.find('.ih-replay').trigger('click');
    expect(wrapper.emitted('replay')).toEqual([[{ tab: 'drawio' }]]);
    expect(typed(wrapper)).toBe('');
    await advance(320);
    expect(typed(wrapper)).toBe('/');
    await advance(5000);
    expect(chip(wrapper)).toBe('draw.io');
    await wrapper.find('.ih-close').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
    expect(wrapper.emitted('shown')).toHaveLength(1);
  });
});
