import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import InsertHintStrip from './InsertHintStrip.vue';

enableAutoUnmount(afterEach);

const strip = (w: ReturnType<typeof mount>) => w.find('[data-testid="insert-hint-strip"]');
const word = (w: ReturnType<typeof mount>) => w.find('[data-testid="insert-hint-strip-word"]').text();
const links = (w: ReturnType<typeof mount>) => w.findAll('[data-testid="insert-hint-strip-link"]').map((l) => l.text());
const link = (w: ReturnType<typeof mount>, name: string) =>
  w.findAll('[data-testid="insert-hint-strip-link"]').find((l) => l.text() === name)!;
const toggle = (w: ReturnType<typeof mount>) => w.find('[data-testid="insert-hint-strip-toggle"]');

describe('InsertHintStrip', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(private cb: (e: Array<{ isIntersecting: boolean }>) => void) {}
        observe() { this.cb([{ isIntersecting: true }]); }
        disconnect() {}
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('default: one sentence with the / and mermaid chips and no animation', () => {
    const w = mount(InsertHintStrip, { props: { reducedMotion: true } });
    expect(strip(w).text()).toContain('Type');
    expect(strip(w).text()).toContain('in your page. Press Enter.');
    expect(w.find('[data-testid="insert-hint-strip-key"]').text()).toBe('/');
    expect(word(w)).toBe('mermaid');
    expect(links(w)).toEqual(['draw.io', 'Swagger']);
    expect(toggle(w).text()).toContain('Show me');
    expect(strip(w).attributes('data-expanded')).toBe('false');
    expect(w.find('.ih-banner').exists()).toBe(false);
    expect(w.find('svg.ih-preview').exists()).toBe(false);
  });

  it('emits shown once on mount', () => {
    const w = mount(InsertHintStrip);
    expect(w.emitted('shown')).toHaveLength(1);
  });

  it('a link swaps the chip word, lists the other two names and emits tab-change click', async () => {
    const w = mount(InsertHintStrip);
    await link(w, 'draw.io').trigger('click');
    expect(word(w)).toBe('drawio');
    expect(links(w)).toEqual(['Mermaid', 'Swagger']);
    expect(w.emitted('tab-change')).toEqual([[{ tab: 'drawio', source: 'click' }]]);
    await link(w, 'Swagger').trigger('click');
    expect(word(w)).toBe('swagger');
    expect(links(w)).toEqual(['Mermaid', 'draw.io']);
  });

  it('Show me expands to the animated banner on the matching tab, without its own close', async () => {
    const w = mount(InsertHintStrip, { props: { reducedMotion: true } });
    await link(w, 'draw.io').trigger('click');
    await toggle(w).trigger('click');
    expect(strip(w).attributes('data-expanded')).toBe('true');
    expect(toggle(w).text()).toContain('Hide');
    expect(w.find('.ih-banner').exists()).toBe(true);
    expect(w.find('[role="tab"][aria-selected="true"] .ih-tab-title').text()).toBe('draw.io');
    expect(w.find('.ih-banner .ih-close').exists()).toBe(false);
    expect(w.findAll('[aria-label="Dismiss"]')).toHaveLength(1);
    expect(w.emitted('expand')).toEqual([[{ tab: 'drawio' }]]);
  });

  it('the inner banner mounting does not emit a second shown', async () => {
    const w = mount(InsertHintStrip, { props: { reducedMotion: true } });
    await toggle(w).trigger('click');
    expect(w.emitted('shown')).toHaveLength(1);
  });

  it('a tab click in the expanded view updates the chip word and re-emits tab-change', async () => {
    const w = mount(InsertHintStrip, { props: { reducedMotion: true } });
    await toggle(w).trigger('click');
    await w.findAll('[role="tab"]')[2].trigger('click');
    expect(word(w)).toBe('swagger');
    expect(w.emitted('tab-change')).toEqual([[{ tab: 'swagger', source: 'click' }]]);
  });

  it('Replay inside the expanded view is re-emitted', async () => {
    const w = mount(InsertHintStrip, { props: { reducedMotion: true } });
    await toggle(w).trigger('click');
    await w.find('.ih-replay').trigger('click');
    expect(w.emitted('replay')).toEqual([[{ tab: 'mermaid' }]]);
  });

  it('Hide collapses and emits nothing', async () => {
    const w = mount(InsertHintStrip, { props: { reducedMotion: true } });
    await toggle(w).trigger('click');
    const before = Object.keys(w.emitted()).length;
    const expandCount = w.emitted('expand')!.length;
    await toggle(w).trigger('click');
    expect(strip(w).attributes('data-expanded')).toBe('false');
    expect(w.find('.ih-banner').exists()).toBe(false);
    expect(toggle(w).text()).toContain('Show me');
    expect(w.emitted('expand')).toHaveLength(expandCount);
    expect(Object.keys(w.emitted()).length).toBe(before);
    expect(w.emitted('dismiss')).toBeUndefined();
  });

  it('x emits dismiss', async () => {
    const w = mount(InsertHintStrip);
    await w.find('[aria-label="Dismiss"]').trigger('click');
    expect(w.emitted('dismiss')).toHaveLength(1);
  });

  it('height follows state: a 64 px bar, plus the 192 px banner when expanded', async () => {
    const w = mount(InsertHintStrip, { props: { reducedMotion: true } });
    expect(w.find('[data-testid="insert-hint-strip-bar"]').classes()).toContain('ihs-bar');
    expect(strip(w).attributes('data-height')).toBe('64');
    await toggle(w).trigger('click');
    expect(strip(w).attributes('data-height')).toBe('256');
    await toggle(w).trigger('click');
    expect(strip(w).attributes('data-height')).toBe('64');
  });
});
