import { mount, enableAutoUnmount } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Mermaid from '@/components/Mermaid.vue';
import store from '@/model/store2';
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram';

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  trackAnalyticsEventBeforeUnload: vi.fn(() => Promise.resolve()),
}));

const isDisplayMode = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/model/globals', () => ({
  default: { apWrapper: { isDisplayMode, initializeContext: vi.fn(() => Promise.resolve()) } },
}));

const renderMock = vi.hoisted(() => vi.fn());
vi.mock('@/utils/mermaid/loadMermaid', () => ({
  loadMermaid: vi.fn(() => Promise.resolve({ render: renderMock })),
}));

enableAutoUnmount(afterEach);

const notice = '[data-testid="diagram-render-error"]';

describe('Mermaid viewer with code that does not render', () => {
  beforeEach(() => {
    isDisplayMode.mockReturnValue(true);
    renderMock.mockRejectedValue(new Error('Parse error on line 3:\n...\nExpecting ...'));
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD\nA-->B\nB--[' };
  });

  it('tells the reader why there is no diagram and who can fix it', async () => {
    const wrapper = mount(Mermaid, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(wrapper.find(notice).exists()).toBe(true));
    const text = wrapper.find(notice).text();
    expect(text).toContain("This diagram can't be shown");
    expect(text).toContain('line 3');
    expect(text).toContain('Edit');
  });

  it('stays out of the editor, which has its own syntax error box', async () => {
    isDisplayMode.mockReturnValue(false);
    const wrapper = mount(Mermaid, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(renderMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(wrapper.find(notice).exists()).toBe(false);
  });

  it('removes the notice once the code renders again', async () => {
    const wrapper = mount(Mermaid, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(wrapper.find(notice).exists()).toBe(true));
    renderMock.mockResolvedValue({ svg: '<svg>ok</svg>' });
    store.state.diagram.mermaidCode = 'graph TD\nA-->B';
    await vi.waitFor(() => expect(wrapper.find(notice).exists()).toBe(false));
  });
});
