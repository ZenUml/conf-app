import { describe, it, expect, vi } from 'vitest';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { history, undo } from '@codemirror/commands';
import { diagramPasteExtension, pasteFence } from './diagramPaste';
import Example, { LegacyMermaid } from '@/utils/sequence/Example';
import { DiagramType } from '@/model/Diagram/Diagram';
import { BYLINE_EXAMPLE_SOURCES } from '@/utils/byline/exampleSources';

// jsdom has no layout; CodeMirror measures through Range.
document.createRange = () => {
  const range = new Range();
  range.getBoundingClientRect = vi.fn();
  range.getClientRects = () => ({ item: () => null, length: 0, [Symbol.iterator]: vi.fn() }) as any;
  return range;
};

const BODY = `sequenceDiagram
  autonumber
  participant R as Robot
  participant GW as Gateway<br/>(edge)
  R->>GW: request credential
  alt ok
    GW-->>R: credential
  end`;
const FENCED = '```mermaid\n' + BODY + '\n```';

describe.each(['mermaid', 'sequence'] as const)('diagramPasteExtension filter (%s)', (editorType) => {
  const make = (doc: string) =>
    EditorState.create({ doc, extensions: diagramPasteExtension(editorType, vi.fn()) });
  const paste = Transaction.userEvent.of('input.paste');

  it('removes the fence from a paste', () => {
    const tr = make('').update({ changes: { from: 0, insert: FENCED }, annotations: paste });
    expect(tr.newDoc.toString()).toBe(BODY);
    expect(tr.annotation(Transaction.userEvent)).toBe('input.paste');
    expect(tr.annotation(pasteFence)).toEqual({ language: 'mermaid' });
    expect(tr.newSelection.main.head).toBe(BODY.length);
  });

  it('removes the fence from a paste at the end of a document', () => {
    const state = make('%% notes\n');
    const tr = state.update({ changes: { from: state.doc.length, insert: FENCED }, annotations: paste });
    expect(tr.newDoc.toString()).toBe('%% notes\n' + BODY);
  });

  it('removes the fence from a paste that replaces a selection', () => {
    const state = make('old content');
    const tr = state.update({ changes: { from: 0, to: state.doc.length, insert: FENCED }, annotations: paste });
    expect(tr.newDoc.toString()).toBe(BODY);
  });

  it('does not rewrite typed input', () => {
    const tr = make('').update({
      changes: { from: 0, insert: FENCED },
      annotations: Transaction.userEvent.of('input.type'),
    });
    expect(tr.newDoc.toString()).toBe(FENCED);
  });

  it('does not rewrite a change with no user event', () => {
    const tr = make('').update({ changes: { from: 0, insert: FENCED } });
    expect(tr.newDoc.toString()).toBe(FENCED);
  });

  it('leaves a paste without a fence alone', () => {
    const tr = make('').update({ changes: { from: 0, insert: BODY }, annotations: paste });
    expect(tr.newDoc.toString()).toBe(BODY);
    expect(tr.annotation(pasteFence)).toBeUndefined();
  });
});

describe('diagramPasteExtension update listener', () => {
  const mount = (onPaste: any) => {
    const view = new EditorView({
      state: EditorState.create({ doc: '', extensions: diagramPasteExtension('mermaid', onPaste) }),
      parent: document.createElement('div'),
    });
    return view;
  };

  it('reports a fenced paste once with the rewritten text', () => {
    const onPaste = vi.fn();
    const view = mount(onPaste);
    view.dispatch({ changes: { from: 0, insert: FENCED }, userEvent: 'input.paste' });
    expect(onPaste).toHaveBeenCalledTimes(1);
    expect(onPaste).toHaveBeenCalledWith({
      editorType: 'mermaid',
      pastedText: BODY,
      fenceRemoved: true,
      fenceLanguage: 'mermaid',
      replacedExample: false,
      docBefore: '',
      docAfter: BODY,
    });
    view.destroy();
  });

  it('reports a plain paste with no fence', () => {
    const onPaste = vi.fn();
    const view = mount(onPaste);
    view.dispatch({ changes: { from: 0, insert: BODY }, userEvent: 'input.paste' });
    expect(onPaste).toHaveBeenCalledWith(
      expect.objectContaining({ fenceRemoved: false, fenceLanguage: 'none', pastedText: BODY }),
    );
    view.destroy();
  });

  it('does not report typing', () => {
    const onPaste = vi.fn();
    const view = mount(onPaste);
    view.dispatch({ changes: { from: 0, insert: 'abc' }, userEvent: 'input.type' });
    expect(onPaste).not.toHaveBeenCalled();
    view.destroy();
  });

  it('survives a throwing handler', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const view = mount(() => {
      throw new Error('boom');
    });
    expect(() => view.dispatch({ changes: { from: 0, insert: FENCED }, userEvent: 'input.paste' })).not.toThrow();
    expect(view.state.doc.toString()).toBe(BODY);
    warn.mockRestore();
    view.destroy();
  });
});

describe('a whole Mermaid diagram pasted into the untouched example of a new diagram', () => {
  const PASTED = 'flowchart LR\n  A[Draft] --> B[Review]';
  const paste = (doc: string, at: number, text = PASTED, { isNew = true, editorType = 'mermaid' as 'mermaid' | 'sequence' } = {}) => {
    const onPaste = vi.fn();
    const view = new EditorView({
      state: EditorState.create({ doc, extensions: [history(), diagramPasteExtension(editorType, onPaste, () => isNew)] }),
      parent: document.createElement('div'),
    });
    view.dispatch({ changes: { from: at, insert: text }, userEvent: 'input.paste' });
    return { view, onPaste };
  };
  const firstLineEnd = (doc: string) => (doc.indexOf('\n') === -1 ? doc.length : doc.indexOf('\n'));

  it.each([
    ['the seeded example', Example.Mermaid],
    ['the legacy example', LegacyMermaid],
    ['the byline example', BYLINE_EXAMPLE_SOURCES[DiagramType.Mermaid]],
  ])('replaces %s wherever the cursor is, and one undo brings it back', (_name, example) => {
    for (const at of [0, firstLineEnd(example), example.length]) {
      const { view, onPaste } = paste(example, at);
      expect(view.state.doc.toString()).toBe(PASTED);
      expect(view.state.selection.main.head).toBe(PASTED.length);
      expect(onPaste).toHaveBeenCalledWith(
        expect.objectContaining({ replacedExample: true, pastedText: PASTED, docBefore: example, docAfter: PASTED }),
      );
      undo(view);
      expect(view.state.doc.toString()).toBe(example);
      view.destroy();
    }
  });

  it('replaces it with the body of a fenced diagram', () => {
    const { view } = paste(Example.Mermaid, 0, FENCED);
    expect(view.state.doc.toString()).toBe(BODY);
    view.destroy();
  });

  it.each([
    ['the example was edited', Example.Mermaid + '\n%% mine', PASTED, {}],
    ['only some lines are pasted', Example.Mermaid, '  A --> B\n  B --> C', {}],
    ['only a header line is pasted', Example.Mermaid, 'flowchart LR', {}],
    ['the diagram already exists', Example.Mermaid, PASTED, { isNew: false }],
    ['the paste is another diagram language', Example.Mermaid, '@startuml\nA -> B\n@enduml', {}],
    ['the editor is not the Mermaid one', Example.Sequence, PASTED, { editorType: 'sequence' as const }],
  ])('inserts as before when %s', (_name, doc, text, options) => {
    const { view, onPaste } = paste(doc, 0, text, options);
    expect(view.state.doc.toString()).toBe(text + doc);
    expect(onPaste).toHaveBeenCalledWith(expect.objectContaining({ replacedExample: false }));
    view.destroy();
  });
});
