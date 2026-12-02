/**
 * New-macro drafts are scoped to the page the macro is on.
 *
 * Tests the full autosave-draft flow without needing a Forge tunnel or staging
 * deployment. The global test-setup.ts already provides a base @forge/bridge
 * mock; we override view.onClose per-describe to capture the registered handler.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Override @forge/bridge BEFORE any module under test is imported.
// The global test-setup mock already wires a stub; here we replace view.onClose
// with a version that captures the handler so individual tests can invoke it.
const capturedCloseHandlers: Array<() => void | Promise<void>> = [];

vi.mock('@forge/bridge', () => ({
  view: {
    onClose: vi.fn(async (handler: () => void | Promise<void>) => {
      capturedCloseHandlers.push(handler);
    }),
    getContext: vi.fn(async () => ({ cloudId: 'test-cloud', extension: { content: { id: 'P2' } } })),
    close: vi.fn(async () => {}),
    submit: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    open: vi.fn(async () => {}),
    theme: { enable: vi.fn(async () => {}) },
    changeWindowTitle: vi.fn(async () => {}),
    emitReadyEvent: vi.fn(async () => {}),
  },
  invoke: vi.fn(async () => null),
  invokeRemote: vi.fn(async () => null),
  requestConfluence: vi.fn(async () => ({ json: async () => ({}) })),
  router: { navigate: vi.fn(async () => {}) },
  events: { emit: vi.fn(), on: vi.fn(() => () => {}) },
}));

import { mount } from '@vue/test-utils';
import { nextTick } from 'vue';
import { createStore } from 'vuex';
import Header from '@/components/Header/Header.vue';
import { DiagramType } from '@/model/Diagram/Diagram';
import EventBus from '@/EventBus';
import extendedStore from '@/model/store2/ExtendedStore';

const mountedHeaders: Array<ReturnType<typeof mount>> = [];

function makeStore() {
  return createStore({
    ...extendedStore,
    state: {
      ...extendedStore.state,
      diagram: {
        id: '', diagramType: DiagramType.Sequence, code: 'A->B: hello', title: 'My Diagram',
        styles: {}, mermaidCode: '', plantUmlCode: '', graphXml: '', isNew: false, updatedAt: 0,
      } as any,
      error: null,
      onElementClick: () => {},
    } as any,
  });
}

async function mountHeader(store: ReturnType<typeof makeStore>) {
  const wrapper = mount(Header, { global: { plugins: [store] } });
  mountedHeaders.push(wrapper);
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));
  return wrapper;
}

const draft = (code: string) => JSON.stringify({ code, title: '', savedAt: Date.now() + 5000 });

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  for (const wrapper of mountedHeaders) wrapper.unmount();
  mountedHeaders.length = 0;
});

// Staging repro (2026-12-02): text typed into a new macro on page P1 and
// closed unsaved was offered, and restored, in a new macro on page P2,
// because every new macro on a site shared the `new:diagram` key.
describe('new-macro draft scope', () => {
  it('does not offer a draft written by a new macro on another page', async () => {
    localStorage.setItem('zenuml.draft.test-cloud.new:diagram', draft('// leak from shared key'));
    localStorage.setItem('zenuml.draft.test-cloud.new:diagram:page:P1', draft('// leakP1'));
    const emitted: any[] = [];
    EventBus.$on('draft-available', (payload: any) => emitted.push(payload));

    await mountHeader(makeStore());

    EventBus.$off('draft-available');
    expect(emitted).toHaveLength(0);
  });

  it('offers a draft written by a new macro on the same page', async () => {
    localStorage.setItem('zenuml.draft.test-cloud.new:diagram:page:P2', draft('// mine'));
    const emitted: any[] = [];
    EventBus.$on('draft-available', (payload: any) => emitted.push(payload));

    await mountHeader(makeStore());

    EventBus.$off('draft-available');
    expect(emitted).toHaveLength(1);
    expect(emitted[0].scope).toBe('new:diagram:page:P2');
    expect(emitted[0].draft.code).toBe('// mine');
  });

  it('writes a new-macro draft under the page scope', async () => {
    const store = makeStore();
    await mountHeader(store);
    store.commit('updateCode2', 'A->B: typed');
    await capturedCloseHandlers[capturedCloseHandlers.length - 1]();

    expect(localStorage.getItem('zenuml.draft.test-cloud.new:diagram')).toBeNull();
    expect(JSON.parse(localStorage.getItem('zenuml.draft.test-cloud.new:diagram:page:P2')!).code).toBe('A->B: typed');
  });
});
