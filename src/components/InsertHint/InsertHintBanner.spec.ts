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

function previewOpacity(wrapper: ReturnType<typeof mount>) {
  const style = wrapper.find('svg.ih-preview').attributes('style') ?? '';
  const m = /opacity:\s*([\d.]+)/.exec(style);
  return m ? Number(m[1]) : null;
}

function noOverlays(wrapper: ReturnType<typeof mount>) {
  expect(wrapper.find('.ih-keycap').exists()).toBe(false);
  expect(wrapper.find('[data-testid="insert-hint-key"]').exists()).toBe(false);
  expect(wrapper.find('.ih-progress').exists()).toBe(false);
  expect(wrapper.find('[data-testid="insert-hint-progress"]').exists()).toBe(false);
  expect(wrapper.find('.ih-paused').exists()).toBe(false);
  expect(wrapper.find('[data-testid="insert-hint-paused"]').exists()).toBe(false);
  expect(wrapper.find('.ih-menu-row-pressed').exists()).toBe(false);
}

function menuRows(wrapper: ReturnType<typeof mount>) {
  return wrapper.findAll('.ih-menu-title').map((r) => r.text());
}

function chip(wrapper: ReturnType<typeof mount>) {
  const el = wrapper.find('[data-testid="insert-hint-chip"]');
  return el.exists() ? el.text() : null;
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

  it('showClose=false renders no dismiss button', () => {
    const wrapper = mount(InsertHintBanner, { props: { showClose: false, autoRotate: false } });
    expect(wrapper.find('.ih-close').exists()).toBe(false);
    expect(mount(InsertHintBanner, { props: { autoRotate: false } }).find('.ih-close').exists()).toBe(true);
  });

  it('rotates once with 6 s per tab: Mermaid, draw.io, Swagger, back to Mermaid at rest', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    expect(command(wrapper)).toBe('/mermaid');

    await advance(5900);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    await advance(200);
    expect(selectedTitle(wrapper)).toBe('draw.io');
    expect(command(wrapper)).toBe('/drawio');

    await advance(6000);
    expect(selectedTitle(wrapper)).toBe('Swagger');
    expect(command(wrapper)).toBe('/swagger');

    await advance(6000);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    // Rest state: chip, full preview.
    expect(chip(wrapper)).toBe('Mermaid');
    expect(previewOpacity(wrapper)).toBe(1);
    noOverlays(wrapper);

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
    // 0.0 s: empty line with caret, no menu.
    expect(typed(wrapper)).toBe('');
    noOverlays(wrapper);
    expect(wrapper.find('[data-testid="insert-hint-menu"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="insert-hint-skeleton"]').exists()).toBe(true);

    await advance(320);
    expect(typed(wrapper)).toBe('/');
    expect(menuRows(wrapper)).toEqual(['Diagram (Mermaid, PlantUML & ZenUML)', 'Embed a Diagram, Graph or API Spec']);
    expect(wrapper.find('.ih-menu-row-hl').exists()).toBe(false);
    // The skeleton lines are hidden while the menu is open.
    expect(wrapper.find('[data-testid="insert-hint-skeleton"]').exists()).toBe(false);

    await advance(500); // 0.82 s
    expect(typed(wrapper)).toBe('/mer');
    expect(wrapper.find('.ih-menu-row-hl').exists()).toBe(true);

    await advance(400); // 1.22 s
    expect(typed(wrapper)).toBe('/mermaid');

    await advance(300); // 1.52 s: Enter, no pressed flash, row stays highlighted
    expect(wrapper.find('.ih-menu-row-pressed').exists()).toBe(false);
    expect(wrapper.find('.ih-menu-row-hl').exists()).toBe(true);
    noOverlays(wrapper);

    await advance(300); // 1.82 s
    expect(wrapper.find('[data-testid="insert-hint-menu"]').exists()).toBe(false);
    expect(chip(wrapper)).toBe('Mermaid');
    expect(wrapper.find('[data-testid="insert-hint-skeleton"]').exists()).toBe(true);
  });

  it('draws the left card as a page body: title and text lines stay above the typed line', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    const pageLines = () => wrapper.findAll('[data-testid="insert-hint-page-line"]').length;
    expect(pageLines()).toBe(2);
    await advance(820); // menu open
    expect(pageLines()).toBe(2);
    await advance(1000); // chip
    expect(chip(wrapper)).toBe('Mermaid');
    expect(pageLines()).toBe(2);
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
    expect(menuRows(wrapper)).toEqual(['Graph (DrawIO)']);
    await advance(400);
    expect(typed(wrapper)).toBe('/drawio');
    await advance(600);
    expect(chip(wrapper)).toBe('draw.io');

    const swagger = mount(InsertHintBanner, { props: { reducedMotion: false, initialTab: 'swagger' }, attachTo: document.body });
    await advance(820);
    expect(typed(swagger)).toBe('/swa');
    expect(menuRows(swagger)).toEqual(['OpenAPI / Swagger']);
    await advance(400);
    expect(typed(swagger)).toBe('/swagger');
  });

  it('fades the whole preview in as one piece over 600 ms from the chip', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await advance(1700);
    expect(previewOpacity(wrapper)).toBe(0);
    await advance(400); // 2.1 s
    expect(previewOpacity(wrapper)).toBeGreaterThan(0.4);
    expect(previewOpacity(wrapper)).toBeLessThan(0.6);
    await advance(400); // 2.5 s
    expect(previewOpacity(wrapper)).toBe(1);
    // No per-element stagger.
    expect(wrapper.find('svg.ih-preview').attributes('style')).not.toContain('--st');
    expect(wrapper.find('svg.ih-preview').attributes('style')).not.toContain('--bt');
  });

  it('shows the trademark footer and keeps Replay outside the preview card', () => {
    const wrapper = mount(InsertHintBanner, { props: { autoRotate: false }, attachTo: document.body });
    expect(wrapper.find('.ih-trademark').text()).toBe('Logos are trademarks of their owners. Not affiliated with ZenUML.');
    const replay = wrapper.find('.ih-replay');
    expect(replay.text()).toBe('Replay');
    expect(replay.attributes('aria-label')).toBe('Replay the demo');
    expect(wrapper.find('[role="tabpanel"] .ih-replay').exists()).toBe(false);
  });

  it('does not rotate while the banner is off screen', async () => {
    visible = false;
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await advance(10000);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    expect(typed(wrapper)).toBe('');
    expect(wrapper.emitted('tab-change')).toBeUndefined();
  });

  it('pauses typing and build while hovered, with no Paused pill', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: false }, attachTo: document.body });
    await advance(820);
    await wrapper.find('.ih-banner').trigger('mouseenter');
    noOverlays(wrapper);
    await advance(8000);
    expect(typed(wrapper)).toBe('/mer');
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    noOverlays(wrapper);
    await wrapper.find('.ih-banner').trigger('mouseleave');
    await advance(5300);
    expect(selectedTitle(wrapper)).toBe('draw.io');
  });

  it('Replay and a tab click play at once while the pointer is still on the banner', async () => {
    const wrapper = mount(InsertHintBanner, { props: { autoRotate: false }, attachTo: document.body });
    // The pointer has to be on the banner to click Replay or a tab.
    await wrapper.find('.ih-banner').trigger('mouseenter');
    await wrapper.find('.ih-replay').trigger('click');
    await advance(320);
    expect(typed(wrapper)).toBe('/');
    await advance(1600);
    expect(chip(wrapper)).toBe('Mermaid');
    await wrapper.findAll('[role="tab"]')[1].trigger('click');
    await advance(320);
    expect(typed(wrapper)).toBe('/');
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
    expect(previewOpacity(wrapper)).toBe(1);
    expect(wrapper.emitted('tab-change')).toEqual([[{ tab: 'drawio', source: 'keyboard' }]]);
  });

  it('with reduced motion it shows the rest state: chip, full preview, no rotation', async () => {
    const wrapper = mount(InsertHintBanner, { props: { reducedMotion: true }, attachTo: document.body });
    await advance(10000);
    expect(selectedTitle(wrapper)).toBe('Mermaid');
    expect(chip(wrapper)).toBe('Mermaid');
    expect(previewOpacity(wrapper)).toBe(1);
    noOverlays(wrapper);
    await wrapper.findAll('[role="tab"]')[1].trigger('click');
    expect(chip(wrapper)).toBe('draw.io');
    expect(wrapper.emitted('tab-change')).toEqual([[{ tab: 'drawio', source: 'click' }]]);
  });

  it('Replay (in the footer) plays the current tab again and reports it; dismiss reports dismiss', async () => {
    const wrapper = mount(InsertHintBanner, { props: { autoRotate: false, initialTab: 'drawio' }, attachTo: document.body });
    expect(chip(wrapper)).toBe('draw.io');
    await wrapper.find('.ih-replay').trigger('click');
    expect(wrapper.emitted('replay')).toEqual([[{ tab: 'drawio' }]]);
    expect(typed(wrapper)).toBe('');
    await advance(320);
    expect(typed(wrapper)).toBe('/');
    await advance(7000);
    expect(chip(wrapper)).toBe('draw.io');
    await wrapper.find('.ih-close').trigger('click');
    expect(wrapper.emitted('dismiss')).toHaveLength(1);
    expect(wrapper.emitted('shown')).toHaveLength(1);
  });
});
