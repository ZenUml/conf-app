import EventBus from '@/EventBus';
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetLocalFirstSyncFlagForTests } from '@/apis/aiTitleFeatureFlag';
import Header from '@/components/Header/Header.vue';
import { DiagramType } from '@/model/Diagram/Diagram';
import store from '@/model/store2/';

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }));

enableAutoUnmount(afterEach);

// ADR-0013 batch 1 (G3 / B5): Publish is never refused for a missing title.
// Like the Graph editor's ensureTitle, the diagram is named automatically.
describe('Header — Publish without a title (local-first-sync-enabled ON)', () => {
  beforeEach(() => {
    localStorage.setItem('zenuml.localFirstSync', 'on');
    resetLocalFirstSyncFlagForTests();
  });
  afterEach(() => localStorage.removeItem('zenuml.localFirstSync'));

  it('enables Publish, names the diagram from its content, and saves', async () => {
    store.commit('updateDiagramType', DiagramType.Sequence);
    store.dispatch('updateTitle', '');
    store.dispatch('updateCode2', 'Client -> OrderService: POST /orders\nOrderService -> DB: insert');
    const saves: unknown[] = [];
    const onSave = () => saves.push(store.state.diagram.title);
    EventBus.$on('save', onSave);
    const w = mount(Header, { global: { plugins: [store] } });
    await flushPromises();
    const publish = w.find('[data-testid="publish-button"], button.publish-button, button[aria-label="Publish"]');
    expect(publish.exists()).toBe(true);
    expect(publish.attributes('disabled')).toBeUndefined();
    await publish.trigger('click');
    await flushPromises();
    EventBus.$off('save', onSave);
    expect(saves).toEqual(['Client → OrderService']);
  });

  it('falls back to "Untitled diagram" when the content names nothing', async () => {
    store.commit('updateDiagramType', DiagramType.Sequence);
    store.dispatch('updateTitle', '');
    store.dispatch('updateCode2', '');
    const saves: unknown[] = [];
    const onSave = () => saves.push(store.state.diagram.title);
    EventBus.$on('save', onSave);
    const w = mount(Header, { global: { plugins: [store] } });
    await flushPromises();
    await w.find('[data-testid="publish-button"], button.publish-button, button[aria-label="Publish"]').trigger('click');
    await flushPromises();
    EventBus.$off('save', onSave);
    expect(saves).toEqual(['Untitled diagram']);
  });
});
