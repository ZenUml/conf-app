import { shallowMount, enableAutoUnmount } from '@vue/test-utils'
import Editor from '@/components/Editor/Editor.vue'
import store from "@/model/store2";
import {DiagramType} from "@/model/Diagram/Diagram";
import Example from "@/utils/sequence/Example";
import {vi} from "vitest";
import {nextTick} from "vue";
import { undo } from '@codemirror/commands'
import { completionStatus } from '@codemirror/autocomplete'
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent"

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

// Pins the two PlantUML paste filters in Editor.vue's order: the whole-diagram
// replace runs first, then the pinned-line filter strips the markers. Reversed,
// the cursor ends up after @enduml.
describe('Editor: a whole PlantUML diagram pasted into a new diagram', () => {
  const P = '@startuml\nactor Customer\nCustomer -> Shop: Order\n@enduml';
  const EMPTY = '@startuml\n\n@enduml';
  const MESSAGE = 'Your diagram replaced the example.';
  const events = (name: string) =>
    vi.mocked(trackAnalyticsEvent).mock.calls.filter(([e]) => e === name).map(([, props]) => props);
  const toasts = () => [...document.querySelectorAll('[data-testid="toast"]')].map((el) => el.textContent).join(' ');

  const mount = (body: string, { isNew = true } = {}) => {
    store.commit('updateDiagramType', DiagramType.PlantUml);
    store.commit('updatePlantUmlCode', body);
    Object.assign(store.state.diagram, { isNew, id: isNew ? undefined : '1' });
    const wrapper = shallowMount(Editor, { global: { plugins: [store] }, attachTo: document.body });
    return (wrapper.vm as any).cmView;
  };
  const paste = (view: any, text: string, from: number, to = from) =>
    view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input.paste' });
  const line = (view: any, n: number) => view.state.doc.line(n);

  beforeEach(() => vi.mocked(trackAnalyticsEvent).mockClear());
  afterEach(() => {
    Object.assign(store.state.diagram, { isNew: false, id: undefined });
    document.body.innerHTML = '';
  });

  const atCursor: [string, (v: any) => [number, number?]][] = [
    ['the end of a line', (v) => [line(v, 2).to]],
    ['the middle of a line', (v) => [line(v, 2).from + 10]],
    ['the start of a line', (v) => [line(v, 3).from]],
    ['the end of the document', (v) => [v.state.doc.length]],
    ['the @startuml line', (v) => [line(v, 1).to]],
    ['a selected line', (v) => [line(v, 2).from, line(v, 2).to]],
    ['everything selected', (v) => [0, v.state.doc.length]],
  ];

  it.each(atCursor)('replaces the example from %s', async (_name, range) => {
    const view = mount(Example.PlantUml);
    const [from, to] = range(view);
    paste(view, P, from, to);
    await nextTick();

    expect(view.state.doc.toString()).toBe(P);
    expect(view.state.selection.main.empty).toBe(true);
    expect(view.state.selection.main.head).toBe(P.indexOf('\n@enduml'));
    expect(store.state.diagram.plantUmlCode).toBe(P);
    expect(toasts()).toContain(MESSAGE);
    expect(events('diagram_example_replaced')).toEqual([
      expect.objectContaining({ macro_type: 'plantuml', has_markdown_fence: false }),
    ]);
    undo(view);
    expect(view.state.doc.toString()).toBe(Example.PlantUml);
  });

  it('replaces the example with a fenced diagram', () => {
    const view = mount(Example.PlantUml);
    paste(view, '```plantuml\n' + P + '\n```', line(view, 2).to);
    expect(view.state.doc.toString()).toBe(P);
    expect(events('diagram_example_replaced')[0]).toMatchObject({ has_markdown_fence: true });
  });

  it('strips the markers in an empty body without saying it replaced anything', () => {
    const view = mount(EMPTY);
    paste(view, P, line(view, 2).from);
    expect(view.state.doc.toString()).toBe(P);
    expect(view.state.selection.main.head).toBe(P.indexOf('\n@enduml'));
    expect(toasts()).not.toContain(MESSAGE);
    expect(events('diagram_example_replaced')).toEqual([]);
  });

  it('brings the example back from the toast Undo', async () => {
    const view = mount(Example.PlantUml);
    paste(view, P, line(view, 2).to);
    await nextTick();
    (document.querySelector('[data-testid="toast-action"]') as HTMLButtonElement).click();
    await nextTick();
    await nextTick();
    expect(store.state.diagram.plantUmlCode).toBe(Example.PlantUml);
    expect(view.state.doc.toString()).toBe(Example.PlantUml);
    expect(events('diagram_example_restored')).toEqual([expect.objectContaining({ macro_type: 'plantuml' })]);
  });

  it('drops the toast once the diagram is edited', () => {
    const view = mount(Example.PlantUml);
    paste(view, P, line(view, 2).to);
    view.dispatch({ changes: { from: view.state.selection.main.head, insert: '\nmore' }, userEvent: 'input.type' });
    expect(document.querySelector('[data-testid="toast-action"]')).toBeNull();
  });

  it('keeps only the first of several diagrams, and says so', () => {
    const view = mount(Example.PlantUml);
    paste(view, P + '\n@startuml\nA -> B\n@enduml', line(view, 2).to);
    expect(view.state.doc.toString()).toBe(P);
    expect(toasts()).toContain('kept the first');
  });

  // The event counts pastes that reach a pinned line; replacing the example
  // must not add the pastes made inside the body to it.
  it.each([
    ['inside the body', (v: any) => [line(v, 2).to, line(v, 2).to], 0],
    ['over everything', (v: any) => [0, v.state.doc.length], 1],
  ] as const)('counts plantuml_paste_normalized for a paste %s as before', (_name, range, count) => {
    const view = mount(Example.PlantUml);
    const [from, to] = range(view);
    paste(view, P, from, to);
    expect(events('plantuml_paste_normalized')).toHaveLength(count);
  });

  it.each([
    ['a few lines without markers', Example.PlantUml, 'A -> B: hi', {}],
    ['a changed example', Example.PlantUml.replace('later', 'soon'), P, {}],
    ['a saved diagram', Example.PlantUml, P, { isNew: false }],
  ])('leaves %s as an ordinary paste', (_name, body, text, options) => {
    const view = mount(body, options);
    const at = line(view, 2).to;
    paste(view, text, at);
    expect(view.state.doc.toString()).toBe(body.slice(0, at) + text + body.slice(at));
    expect(toasts()).not.toContain(MESSAGE);
  });
});
