import { shallowMount, enableAutoUnmount } from '@vue/test-utils'
import Editor from '@/components/Editor/Editor.vue'
import store from "@/model/store2";
import {DiagramType} from "@/model/Diagram/Diagram";
import Example from "@/utils/sequence/Example";
import {vi} from "vitest";
import {nextTick} from "vue";
import { undo } from '@codemirror/commands'
import { completionStatus } from '@codemirror/autocomplete'

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  trackBeforeCommit: vi.fn(async () => undefined),
}));

const validationMocks = vi.hoisted(() => ({
  mermaid: vi.fn(),
  plantUml: vi.fn(),
  sequence: vi.fn(),
}));

vi.mock('@/utils/mermaid/validate', () => ({
  validateMermaidSyntax: validationMocks.mermaid,
}));
vi.mock('@/utils/plantuml/validate', () => ({
  validatePlantUmlSyntax: validationMocks.plantUml,
}));
vi.mock('@/utils/sequence/validate', () => ({
  validateSequenceSyntax: validationMocks.sequence,
}));

// The following code solves "TypeError: range(...).getBoundingClientRect is not a function"
document.createRange = () => {
  const range = new Range();

  range.getBoundingClientRect = vi.fn();

  range.getClientRects = () => {
    return {
      item: () => null,
      length: 0,
      [Symbol.iterator]: vi.fn()
    };
  };
  return range;
}
// Cancel the component's validation debounce before mocks or store state reset.
enableAutoUnmount(afterEach);

describe('Editor', () => {
  beforeEach(() => {
    store.commit('updateDiagramType', DiagramType.Sequence);
    store.commit('updateCode2', '');
    store.commit('updateError', null);
    validationMocks.mermaid.mockReset().mockResolvedValue({ valid: true, error: null, location: null });
    validationMocks.plantUml.mockReset().mockResolvedValue({ valid: true, error: null, location: null });
    validationMocks.sequence.mockReset().mockResolvedValue({ valid: true, error: null, location: null });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.body.querySelectorAll('[data-testid="toast"]').forEach((el) => el.remove());
  });

  it('cancels pending Sequence completions before switching to another language', async () => {
    vi.useFakeTimers()
    const wrapper = shallowMount(Editor, { global: { plugins: [store] } })
    const view = (wrapper.vm as any).cmView
    view.dispatch({ changes: { from: 0, insert: 'Client' }, userEvent: 'input.type' })
    expect(completionStatus(view.state)).toBe('pending')
    store.commit('updateDiagramType', DiagramType.PlantUml)
    await nextTick()
    await vi.advanceTimersByTimeAsync(250)
    store.commit('updateDiagramType', DiagramType.Sequence)
    await nextTick()
    expect(completionStatus(view.state)).toBeNull()
    expect(view.state.doc.toString()).toBe('Client')
  })

  it('keeps undo history separate for each editor tab', async () => {
    store.commit('updateCode2', 'first')
    store.commit('updateMermaidCode', 'saved')
    const wrapper = shallowMount(Editor, { global: { plugins: [store] } })
    const view = (wrapper.vm as any).cmView
    view.dispatch({ changes: { from: 5, insert: ' edit' } })
    store.commit('updateDiagramType', DiagramType.Mermaid)
    await nextTick()
    expect(undo(view)).toBe(false)
    view.dispatch({ changes: { from: 5, insert: ' edit' } })
    store.commit('updateDiagramType', DiagramType.Sequence)
    await nextTick()
    expect(undo(view)).toBe(true)
    expect(store.state.diagram.code).toBe('first')
    store.commit('updateDiagramType', DiagramType.Mermaid)
    await nextTick()
    expect(view.state.doc.toString()).toBe('saved edit')
    expect(undo(view)).toBe(true)
    expect(view.state.doc.toString()).toBe('saved')
  })

  it('isolates undo on tab switches and forgets only discarded buffers', async () => {
    store.commit('updateCode2', 'first')
    store.commit('updateMermaidCode', 'saved')
    const wrapper = shallowMount(Editor, { global: { plugins: [store] } })
    const view = (wrapper.vm as any).cmView
    view.dispatch({ changes: { from: 5, insert: ' edit' } })
    store.commit('updateDiagramType', DiagramType.Mermaid)
    await nextTick()
    expect(undo(view)).toBe(false)
    view.dispatch({ changes: { from: 5, insert: ' edit' } })
    store.commit('updateDiagramType', DiagramType.Sequence)
    await nextTick()
    store.commit('restoreReviewedChanges', { mermaidCode: 'saved' })
    expect(undo(view)).toBe(true)
    expect(store.state.diagram.code).toBe('first')
    store.commit('updateDiagramType', DiagramType.Mermaid)
    await nextTick()
    expect(view.state.doc.toString()).toBe('saved')
    expect(undo(view)).toBe(false)
    view.dispatch({ changes: { from: 5, insert: ' again' } })
    store.commit('restoreReviewedChanges', { mermaidCode: 'saved' })
    await nextTick()
    expect(undo(view)).toBe(false)
    expect(view.state.doc.toString()).toBe('saved')
  })

  it('updates the visible source after review without recreating a missing buffer', async () => {
    store.commit('updateDiagramType', DiagramType.Markdown)
    store.commit('updateMarkdownCode', '# Draft')
    const wrapper = shallowMount(Editor, { global: { plugins: [store] } })
    const view = (wrapper.vm as any).cmView

    store.commit('restoreReviewedChanges', { markdownCode: undefined })
    await nextTick()
    expect(view.state.doc.toString()).toBe('')
    expect(undo(view)).toBe(false)
    expect(store.state.diagram.markdownCode).toBeUndefined()
    expect(store.state.diagram.diagramType).toBe(DiagramType.Markdown)

    view.dispatch({ changes: { from: 0, insert: '# New edit' } })
    expect(store.state.diagram.markdownCode).toBe('# New edit')
  })

  it('should render correctly', () => {
    const editorWrapper = shallowMount(Editor, {
      global: {
        plugins: [store]
      }
    })
    const vm = editorWrapper.vm as any;
    expect(vm.code).toBe("");
    store.commit('updateDiagramType', DiagramType.Mermaid);
    expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    store.commit('updateMermaidCode', Example.Mermaid);
    expect(vm.code).toBe(Example.Mermaid);
  })

  it('ignores a stale async validation result after the code changes', async () => {
    vi.useFakeTimers();
    let resolveOld!: (value: any) => void;
    let resolveLatest!: (value: any) => void;
    const oldValidation = new Promise((resolve) => { resolveOld = resolve; });
    const latestValidation = new Promise((resolve) => { resolveLatest = resolve; });
    validationMocks.sequence
      .mockImplementationOnce(() => oldValidation)
      .mockImplementationOnce(() => latestValidation);

    store.commit('updateCode2', 'A.method( {');
    const wrapper = shallowMount(Editor, { global: { plugins: [store] } });
    vi.advanceTimersByTime(1_000);
    expect(validationMocks.sequence).toHaveBeenCalledWith('A.method( {');

    store.commit('updateError', 'Old syntax error');
    store.commit('updateCode2', 'A.method()');
    await wrapper.vm.$nextTick();
    expect(store.state.error).toBeNull();
    vi.advanceTimersByTime(1_000);

    resolveLatest({ valid: true, error: null, location: null });
    await Promise.resolve();
    resolveOld({ valid: false, error: 'Old syntax error', location: null });
    await Promise.resolve();

    expect(store.state.error).toBeNull();
    wrapper.unmount();
  });

  it('reports no syntax error for a blank Mermaid body', async () => {
    vi.useFakeTimers();
    store.commit('updateDiagramType', DiagramType.Mermaid);
    store.commit('updateMermaidCode', '\n');
    validationMocks.mermaid.mockResolvedValue({ valid: false, error: 'No diagram type detected', location: null });
    shallowMount(Editor, { global: { plugins: [store] } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(validationMocks.mermaid).not.toHaveBeenCalled();
    expect(store.state.error).toBeNull();
  });

  describe('pasting Mermaid', () => {
    const BODY = `sequenceDiagram
  autonumber
  participant R as Robot
  participant GW as Gateway<br/>(edge)
  R->>GW: request credential
  alt ok
    GW-->>R: credential
  end`;
    const FENCED = '```mermaid\n' + BODY + '\n```';

    const mountEditor = () => {
      const wrapper = shallowMount(Editor, { global: { plugins: [store] } });
      return { wrapper, view: (wrapper.vm as any).cmView };
    };
    const settle = async () => {
      await nextTick();
      await nextTick();
    };

    it('moves a fenced paste from the starter Sequence tab to the Mermaid tab', async () => {
      store.commit('updateCode2', Example.Sequence);
      store.commit('updateMermaidCode', Example.Mermaid);
      const { view } = mountEditor();

      view.dispatch({
        changes: { from: view.state.doc.length, insert: '\n' + FENCED },
        userEvent: 'input.paste',
      });
      await settle();

      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
      expect(store.state.diagram.mermaidCode).toBe(BODY);
      expect(store.state.diagram.code).toBe(Example.Sequence);
      expect(view.state.doc.toString()).toBe(BODY);
    });

    // At the start, the next keystroke would break the diagram's first line.
    it('leaves the cursor at the end of the moved diagram, with focus on the code', async () => {
      store.commit('updateCode2', Example.Sequence);
      store.commit('updateMermaidCode', Example.Mermaid);
      const view = (shallowMount(Editor, { global: { plugins: [store] }, attachTo: document.body }).vm as any).cmView;

      view.dispatch({
        changes: { from: view.state.doc.length, insert: '\n' + FENCED },
        userEvent: 'input.paste',
      });
      await settle();

      expect(view.state.selection.main.head).toBe(BODY.length);
      expect(document.activeElement).toBe(view.contentDOM);
      document.body.innerHTML = '';
    });

    it('removes the fence in the Mermaid tab', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid);
      store.commit('updateMermaidCode', '');
      const { view } = mountEditor();

      view.dispatch({ changes: { from: 0, insert: FENCED }, userEvent: 'input.paste' });
      await settle();

      expect(store.state.diagram.mermaidCode).toBe(BODY);
      expect(store.state.diagram.diagramType).toBe(DiagramType.Mermaid);
    });

    it('keeps authored Sequence code and only removes the fence', async () => {
      store.commit('updateCode2', 'A->B: hi');
      const { view } = mountEditor();

      view.dispatch({
        changes: { from: view.state.doc.length, insert: '\n' + FENCED },
        userEvent: 'input.paste',
      });
      await settle();

      expect(store.state.diagram.diagramType).toBe(DiagramType.Sequence);
      expect(store.state.diagram.code).toBe('A->B: hi\n' + BODY);
    });
  });
})

describe('Editor focus for a new diagram', () => {
  const mountNew = (type: DiagramType, body: string, { isNew = true } = {}) => {
    store.commit('updateDiagramType', type);
    store.commit(type === DiagramType.Mermaid ? 'updateMermaidCode' : 'updateCode2', body);
    Object.assign(store.state.diagram, { isNew, id: isNew ? undefined : '1' });
    return shallowMount(Editor, { global: { plugins: [store] }, attachTo: document.body });
  };
  const focused = () => document.activeElement?.getAttribute('aria-label') === 'Diagram code';
  afterEach(() => {
    Object.assign(store.state.diagram, { isNew: false, id: undefined });
    document.body.innerHTML = '';
  });

  it.each([
    ['the untouched Mermaid example', DiagramType.Mermaid, Example.Mermaid, {}, true],
    ['an empty body', DiagramType.Sequence, '\n', {}, true],
    ['the Sequence example, where a paste would be glued on', DiagramType.Sequence, Example.Sequence, {}, false],
    ['code already written', DiagramType.Mermaid, 'flowchart LR\n  A-->B', {}, false],
    ['a saved diagram', DiagramType.Mermaid, Example.Mermaid, { isNew: false }, false],
  ])('with %s', (_name, type, body, options, expected) => {
    const wrapper = mountNew(type, body, options);
    (wrapper.vm as any).focusIfIdle();
    expect(focused()).toBe(expected);
  });

  it('leaves focus where the user is typing', () => {
    const title = document.body.appendChild(document.createElement('input'));
    title.focus();
    const wrapper = mountNew(DiagramType.Mermaid, Example.Mermaid);
    (wrapper.vm as any).focusIfIdle();
    expect(document.activeElement).toBe(title);
  });

  // The toast's Undo button goes away with the click and would leave focus on
  // the page, where the next paste is lost.
  it('takes focus back after the toast Undo, without trapping Tab, so a paste replaces the example again', async () => {
    const pasted = 'flowchart LR\n  A-->B';
    const wrapper = mountNew(DiagramType.Mermaid, Example.Mermaid);
    const view = (wrapper.vm as any).cmView;
    const paste = () => view.dispatch({ changes: { from: 0, insert: pasted }, userEvent: 'input.paste' });
    paste();
    await nextTick();
    const undoButton = document.querySelector('[data-testid="toast-action"]') as HTMLButtonElement;
    undoButton.focus();
    undoButton.click();
    await nextTick();
    await nextTick();

    expect(focused()).toBe(true);
    expect(view.state.doc.toString()).toBe(Example.Mermaid);
    const tab = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', keyCode: 9, bubbles: true, cancelable: true });
    view.contentDOM.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(false);
    paste();
    expect(view.state.doc.toString()).toBe(pasted);
  });

  it('lets Tab move on instead of indenting the example, until the user clicks or types', () => {
    const wrapper = mountNew(DiagramType.Mermaid, Example.Mermaid);
    (wrapper.vm as any).focusIfIdle();
    const content = document.querySelector('.cm-content') as HTMLElement;
    const tab = () => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', keyCode: 9, bubbles: true, cancelable: true });
      content.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(tab()).toBe(false);
    content.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(tab()).toBe(true);
  });
});
