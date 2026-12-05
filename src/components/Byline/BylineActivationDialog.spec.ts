import { flushPromises, shallowMount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import BylineActivationDialog from './BylineActivationDialog.vue';

const h = vi.hoisted(() => ({
  fetchPreparedDiagram: vi.fn(),
  trackAnalyticsEvent: vi.fn(),
  createCustomContentV2: vi.fn(),
  openModal: vi.fn(),
}));

vi.mock('@/model/Attachment', () => ({
  capturePng: vi.fn().mockResolvedValue(undefined),
  blobToBase64: vi.fn(),
}));

vi.mock('@/model/saveFailureDiagnosis', () => ({
  GENERIC_SAVE_FAILED_MESSAGE: 'Failed to save. Please try again.',
  diagnoseSaveFailure: vi.fn().mockResolvedValue('Failed to save. Please try again.'),
}));

vi.mock('@/utils/requestUtil', () => ({ callRemote: vi.fn() }));

vi.mock('@/services/ActivationPrepared', () => ({
  fetchPreparedDiagram: h.fetchPreparedDiagram,
  preparedToDiagram: (payload: any) => ({
    diagramType: payload.diagramType,
    mermaidCode: payload.diagramSource,
  }),
  preparedAgeDays: () => 0,
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      currentPageId: 'page-1',
      createCustomContentV2: h.createCustomContentV2,
    },
  },
}));

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { cloudId: 'cloud-1', extension: { content: { id: 'page-1' } } } },
  openModal: h.openModal,
}));

vi.mock('@forge/bridge', () => ({ view: { close: vi.fn() } }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: h.trackAnalyticsEvent,
}));

describe('BylineActivationDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    h.fetchPreparedDiagram.mockResolvedValue({
      diagramType: 'mermaid',
      diagramSource: 'flowchart TD\nA --> B',
      title: 'Prepared by AI',
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens the AI-prepared preview', async () => {
    const wrapper = shallowMount(BylineActivationDialog, {
      global: { stubs: { DiagramPortal: true } },
    });

    await flushPromises();
    await vi.advanceTimersByTimeAsync(1_800);
    await flushPromises();

    expect(wrapper.text()).toContain('This page, as a diagram');
    expect(wrapper.text()).not.toContain('Diagrams on this page');
    wrapper.unmount();
  });

  async function mountPreview() {
    const wrapper = shallowMount(BylineActivationDialog, {
      global: { stubs: { DiagramPortal: true } },
    });
    await flushPromises();
    await vi.advanceTimersByTimeAsync(1_800);
    await flushPromises();
    return wrapper;
  }

  function button(wrapper: any, label: string) {
    const b = wrapper.findAll('button').find((x: any) => x.text() === label);
    if (!b) throw new Error(`no button "${label}" in: ${wrapper.text()}`);
    return b;
  }

  it('Edit diagram: a failed save does not show "Your diagram is ready"; the preview stays with Retry', async () => {
    h.createCustomContentV2.mockRejectedValue(new Error('500'));
    const wrapper = await mountPreview();

    await button(wrapper, 'Edit diagram').trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain('Your diagram is ready');
    expect(h.openModal).not.toHaveBeenCalled();
    expect(wrapper.text()).toContain('The diagram wasn’t saved');
    expect(wrapper.findComponent({ name: 'DiagramPortal' }).exists()).toBe(true);

    h.createCustomContentV2.mockResolvedValue({ id: 'cc-1' });
    await button(wrapper, 'Retry').trigger('click');
    await flushPromises();
    expect(h.createCustomContentV2).toHaveBeenCalledTimes(2);
    expect(h.openModal).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  it('Edit diagram: a saved diagram whose editor fails to open still reaches the completion page', async () => {
    h.createCustomContentV2.mockResolvedValue({ id: 'cc-1' });
    h.openModal.mockRejectedValue(new Error('nested modal'));
    const wrapper = await mountPreview();

    await button(wrapper, 'Edit diagram').trigger('click');
    await flushPromises();

    expect(wrapper.text()).toContain('Your diagram is ready');
    wrapper.unmount();
  });

  it('Use this diagram: a failed save says the save did not complete, keeps the preview and offers Retry', async () => {
    h.createCustomContentV2.mockRejectedValue(new Error('500'));
    const wrapper = await mountPreview();

    await button(wrapper, 'Use this diagram').trigger('click');
    await flushPromises();

    expect(wrapper.text()).not.toContain("Couldn't load a diagram");
    expect(wrapper.text()).toContain('The diagram wasn’t saved');
    expect(wrapper.findComponent({ name: 'DiagramPortal' }).exists()).toBe(true);

    h.createCustomContentV2.mockResolvedValue({ id: 'cc-1' });
    await button(wrapper, 'Retry').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain('Your diagram is ready');
    wrapper.unmount();
  });
});
