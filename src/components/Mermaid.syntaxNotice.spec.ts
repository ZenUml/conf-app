import { mount, enableAutoUnmount } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Mermaid from '@/components/Mermaid.vue';
import { createStore } from 'vuex';
import store from '@/model/store2';
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram';

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  trackAnalyticsEventBeforeUnload: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/model/globals', () => ({
  default: { apWrapper: { isDisplayMode: () => true, initializeContext: vi.fn(() => Promise.resolve()) } },
}));

const renderMock = vi.hoisted(() => vi.fn());
const parseMock = vi.hoisted(() => vi.fn());
vi.mock('@/utils/mermaid/loadMermaid', () => ({
  loadMermaid: vi.fn(() => Promise.resolve({ render: renderMock, parse: parseMock })),
}));

enableAutoUnmount(afterEach);

const notice = '[data-testid="diagram-render-error"]';
const askSomeone = 'or ask someone who can edit this page.';

function failWith(message: string) {
  renderMock.mockRejectedValue(new Error(message));
  parseMock.mockRejectedValue(new Error(message));
}

async function noticeText() {
  const wrapper = mount(Mermaid, { global: { plugins: [store] } });
  await vi.waitFor(() => expect(wrapper.find(notice).exists()).toBe(true));
  return wrapper.find(notice).text().replace(/\s+/g, ' ');
}

describe('Mermaid viewer with code that does not render', () => {
  beforeEach(() => {
    failWith('Parse error on line 3:\n...\nExpecting ...');
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD\nA-->B\nB--[' };
  });

  it('names the line of a syntax error and says who can fix it', async () => {
    const text = await noticeText();
    expect(text).toContain("This diagram can't be shown");
    expect(text).toContain(`Mermaid found an error on line 3. Select Edit to fix it, ${askSomeone}`);
  });

  it('says the diagram is too large when Mermaid hits its link limit', async () => {
    failWith('Edge limit exceeded. 500 edges found, but the limit is 500.\n\nInitialize mermaid with maxEdges set to a higher number.');
    const text = await noticeText();
    expect(text).toContain(`This diagram is too large for Mermaid to draw. Select Edit to simplify it, ${askSomeone}`);
    expect(text).not.toMatch(/line \d|error/);
  });

  it('does not invent a line or a syntax error for any other failure', async () => {
    failWith('mermaid boom');
    const text = await noticeText();
    expect(text).toContain(`Mermaid couldn't draw this diagram. Select Edit to fix it, ${askSomeone}`);
    expect(text).not.toMatch(/line \d|error/);
  });

  describe('in fullscreen, which has no Edit button', () => {
    beforeEach(() => {
      window.forgeGlobal = { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } } as any;
    });
    afterEach(() => {
      window.forgeGlobal = undefined as any;
    });

    const leave = 'Close this view and select Edit on the page to';

    it.each([
      ['a syntax error', 'Parse error on line 3:', `Mermaid found an error on line 3. ${leave} fix it`],
      ['too many links', 'Edge limit exceeded.', `This diagram is too large for Mermaid to draw. ${leave} simplify it`],
      ['any other failure', 'mermaid boom', `Mermaid couldn't draw this diagram. ${leave} fix it`],
    ])('tells the reader to close the view first for %s', async (_case, message, expected) => {
      failWith(message);
      expect(await noticeText()).toContain(`${expected}, ${askSomeone}`);
    });
  });

  it('stays out of the editor, which has its own syntax error box', async () => {
    // A store of its own: Vuex caches the shared store's getter across tests.
    const editorStore = createStore({
      state: { diagram: store.state.diagram },
      getters: { isDisplayMode: () => false },
    });
    const wrapper = mount(Mermaid, { global: { plugins: [editorStore] } });
    await vi.waitFor(() => expect(renderMock).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(wrapper.find(notice).exists()).toBe(false);
  });

  it('removes the notice once the code renders again', async () => {
    const wrapper = mount(Mermaid, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(wrapper.find(notice).exists()).toBe(true));
    renderMock.mockResolvedValue({ svg: '<svg>ok</svg>' });
    parseMock.mockResolvedValue(true);
    store.state.diagram.mermaidCode = 'graph TD\nA-->B';
    await vi.waitFor(() => expect(wrapper.find(notice).exists()).toBe(false));
  });
});
