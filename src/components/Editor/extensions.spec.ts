import { history, indentLess, indentMore, transposeChars, undo } from '@codemirror/commands';
import { EditorState, Transaction } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { describe, expect, it, vi } from 'vitest';
import { baseExtensionsFactory, mermaidExtensions, plantUmlExtensions, zenumlExtensions } from './extensions';
import { analyzeEditorTransaction } from '@/utils/analytics/editorMutationTelemetry';

describe('PlantUML readonly transaction filter', () => {
  it('preserves the userEvent annotation when it rewrites a full-document paste to the editable body', () => {
    const state = EditorState.create({
      doc: '@startuml\nAlice -> Bob: hello\n@enduml',
      extensions: plantUmlExtensions,
    });

    const transaction = state.update({
      changes: {
        from: 0,
        to: state.doc.length,
        insert: '@startuml\nAlice -> Bob: goodbye\n@enduml',
      },
      annotations: Transaction.userEvent.of('input.paste'),
    });

    expect(transaction.annotation(Transaction.userEvent)).toBe('input.paste');
    expect(transaction.newDoc.toString()).toBe('@startuml\nAlice -> Bob: goodbye\n@enduml');
    expect(analyzeEditorTransaction(transaction, 'plantuml')).toMatchObject({
      kind: 'global_replace',
      replace_scope: 'full',
      replaced_coverage_ratio: 1,
      editable_chars_before: 'Alice -> Bob: hello'.length,
    });
  });

  // conf-app#632. PlantUML allows `@startuml <Name>`; the filter used to match a
  // BARE marker only, so a named one survived as body text under the pinned line 1
  // and the document nested. Reproduced on production: the pasted markers stayed
  // and the two diagrams were fused into one picture with no error.
  const pasteInto = (doc: string, insert: string) => {
    const state = EditorState.create({ doc, extensions: plantUmlExtensions });
    return state.update({
      changes: { from: 0, to: state.doc.length, insert },
      annotations: Transaction.userEvent.of('input.paste'),
    }).newDoc.toString();
  };

  const SCAFFOLD = '@startuml\n\n@enduml';

  it('strips a pasted @startuml that carries a name', () => {
    const result = pasteInto(
      SCAFFOLD,
      '@startuml Alpha_Flow\nAlice -> Bob: hi\n@enduml',
    );

    expect(result).toBe('@startuml\nAlice -> Bob: hi\n@enduml');
    expect(result).not.toContain('Alpha_Flow');
  });

  it('strips a pasted @enduml that carries a name', () => {
    const result = pasteInto(SCAFFOLD, '@startuml\nAlice -> Bob: hi\n@enduml Alpha_Flow');

    expect(result).toBe('@startuml\nAlice -> Bob: hi\n@enduml');
  });

  it('keeps only the first diagram when a paste carries several', () => {
    // The macro renders one diagram. Merging them produced a picture the author
    // never wrote — silently, with no error, whenever the merge stayed parseable.
    const result = pasteInto(
      SCAFFOLD,
      '@startuml Alpha_Flow\nAlice -> Bob: hi\n@enduml\n\n@startuml Beta_Index\nclass C\n@enduml',
    );

    expect(result).toBe('@startuml\nAlice -> Bob: hi\n@enduml');
    expect(result).not.toContain('Beta_Index');
    expect(result).not.toContain('class C');
  });

  it('leaves a paste without markers alone', () => {
    expect(pasteInto(SCAFFOLD, 'Alice -> Bob: hi')).toBe('@startuml\nAlice -> Bob: hi\n@enduml');
  });
});

describe('base editor extensions', () => {
  it('forwards every accepted transaction to the mutation observer', () => {
    const onTransaction = vi.fn();
    const parent = document.createElement('div');
    const view = new EditorView({
      parent,
      state: EditorState.create({
        doc: 'old',
        extensions: baseExtensionsFactory(vi.fn(), onTransaction),
      }),
    });

    view.dispatch({
      changes: { from: 0, to: 3, insert: 'new' },
      annotations: Transaction.userEvent.of('input.paste'),
    });

    expect(onTransaction).toHaveBeenCalledTimes(1);
    expect(onTransaction.mock.calls[0][0].newDoc.toString()).toBe('new');
    view.destroy();
  });
});

// Editing on a pinned @startuml/@enduml line used to replace the whole body with
// whatever was typed there (Cmd+End then any key).
describe('PlantUML readonly filter keeps the body', () => {
  const DOC = '@startuml\nAlice -> Bob: hi\nBob --> Alice: yo\n@enduml';
  const END_OF_BODY = DOC.indexOf('\n@enduml');
  const START_OF_BODY = '@startuml\n'.length;
  const WITH_END = (body: string) => `@startuml\n${body}\n@enduml`;
  const BODY = 'Alice -> Bob: hi\nBob --> Alice: yo';

  const edit = (from: number, to: number, insert: string, userEvent = 'input.type', doc = DOC) => {
    const state = EditorState.create({ doc, selection: { anchor: from, head: to }, extensions: plantUmlExtensions });
    return state.update(state.replaceSelection(insert), { userEvent }).state;
  };
  const result = (state: EditorState) => [state.doc.toString(), state.selection.main.head];

  it.each([['after @enduml', DOC.length], ['inside @enduml', DOC.length - 3]])(
    'puts text typed %s on its own line at the end of the body', (_, at) => {
      const next = edit(at, at, 'z');
      expect(result(next)).toEqual([WITH_END(`${BODY}\nz`), END_OF_BODY + 2]);
      // The next key lands next to the first one.
      expect(next.update(next.replaceSelection('y'), { userEvent: 'input.type' }).newDoc.toString())
        .toBe(WITH_END(`${BODY}\nzy`));
    });

  it('opens an empty line at the end of the body for Enter after @enduml', () => {
    expect(result(edit(DOC.length, DOC.length, '\n', 'input'))).toEqual([WITH_END(`${BODY}\n`), END_OF_BODY + 1]);
  });

  it('pastes after @enduml below the body', () => {
    expect(edit(DOC.length, DOC.length, 'A -> B\nB -> C', 'input.paste').doc.toString())
      .toBe(WITH_END(`${BODY}\nA -> B\nB -> C`));
  });

  it('puts text typed on the @startuml line at the top of the body', () => {
    expect(result(edit(3, 3, 'z'))).toEqual([WITH_END(`z\n${BODY}`), START_OF_BODY + 1]);
  });

  it('opens an empty line at the top of the body for Enter after @startuml', () => {
    expect(result(edit(START_OF_BODY - 1, START_OF_BODY - 1, '\n', 'input')))
      .toEqual([WITH_END(`\n${BODY}`), START_OF_BODY]);
  });

  it.each([
    ['Backspace after @enduml', DOC.length - 1, DOC.length],
    ['Backspace at the start of the body', START_OF_BODY - 1, START_OF_BODY],
    ['Delete at the end of the body', END_OF_BODY, END_OF_BODY + 1],
  ])('ignores %s', (_, from, to) => {
    expect(edit(from, to, '', 'delete').doc.toString()).toBe(DOC);
  });

  it('replaces only the selected body text when the selection runs into @enduml', () => {
    expect(result(edit(DOC.indexOf('yo'), DOC.length, 'ok')))
      .toEqual([WITH_END('Alice -> Bob: hi\nBob --> Alice: ok'), DOC.indexOf('yo') + 2]);
  });

  it('keeps the cursor between auto-closed brackets typed after @enduml', () => {
    const state = EditorState.create({ doc: DOC, extensions: plantUmlExtensions });
    const next = state.update({
      changes: { from: DOC.length, insert: '()' },
      selection: { anchor: DOC.length + 1 },
      userEvent: 'input.type',
    }).state;
    expect(result(next)).toEqual([WITH_END(`${BODY}\n()`), END_OF_BODY + 2]);
  });

  describe.each([['a full body', DOC], ['an empty scaffold', '@startuml\n@enduml']])('select all in %s', (_, doc) => {
    it.each([
      ['pasting a body', 'A -> B: new', 'input.paste'],
      ['pasting a whole document', '@startuml\nA -> B: new\n@enduml', 'input.paste'],
      ['typing', 'z', 'input.type'],
    ])('%s leaves a cursor at its end', (_, text, userEvent) => {
      const { selection, doc: next } = edit(0, doc.length, text, userEvent, doc);
      expect(selection.main.empty).toBe(true);
      expect(selection.main.head).toBe(next.line(next.lines).from - 1);
      expect(next.lines).toBe(3);
    });
  });

  it('does not add a second @startuml when the pasted-over selection starts on it', () => {
    expect(edit(3, START_OF_BODY + 5, '@startuml\nX\n@enduml', 'input.paste').doc.toString())
      .toBe(WITH_END(`X${BODY.slice(5)}`));
  });

  it('undoes a redirected edit in one step', () => {
    let state = EditorState.create({
      doc: DOC,
      selection: { anchor: DOC.length },
      extensions: [history(), ...plantUmlExtensions],
    });
    state = state.update(state.replaceSelection('z'), { userEvent: 'input.type' }).state;
    undo({ state, dispatch: (tr) => { state = tr.state; } });
    expect(state.doc.toString()).toBe(DOC);
  });

  // Only typed or pasted text moves into the body; a command aimed at a pinned line does nothing.
  it.each([
    ['Tab on @enduml', () => indentMore, DOC.length],
    ['Tab on @startuml', () => indentMore, 3],
    ['transposing characters at the end of @enduml', () => transposeChars, DOC.length],
    ['Tab over a selection of everything', () => indentMore, -1],
    ['Shift+Tab over a selection of everything', () => indentLess, -1],
  ])('ignores %s', (_, command, at) => {
    let state = EditorState.create({
      doc: DOC,
      selection: at < 0 ? { anchor: 0, head: DOC.length } : { anchor: at },
      extensions: plantUmlExtensions,
    });
    command()({ state, dispatch: (tr) => { state = tr.state; } });
    expect(state.doc.toString()).toBe(DOC);
  });

  // A diagram saved without markers still has its first and last line pinned.
  it('keeps every line of a diagram that has no markers', () => {
    const doc = 'A -> B: 1\nA -> B: 2\nA -> B: 3';
    expect(edit(doc.length, doc.length, 'z', 'input.type', doc).doc.toString()).toBe('A -> B: 1\nA -> B: 2\nz\nA -> B: 3');
    expect(edit(0, 0, 'z', 'input.type', doc).doc.toString()).toBe('A -> B: 1\nz\nA -> B: 2\nA -> B: 3');
  });

  // A body that is one empty line takes the text on that line.
  it.each([
    ['z', 'input.type', 'z'],
    ['\n', 'input', '\n'],
    ['A -> B: hi\n', 'input.paste', 'A -> B: hi\n'],
  ])('writes %j after @enduml into a blank body', (text, userEvent, body) => {
    const doc = '@startuml\n\n@enduml';
    expect(edit(doc.length, doc.length, text, userEvent, doc).doc.toString()).toBe(WITH_END(body));
  });

  it('writes into an empty scaffold', () => {
    const doc = '@startuml\n@enduml';
    expect(result(edit(doc.length, doc.length, 'z', 'input.type', doc))).toEqual([WITH_END('z'), START_OF_BODY + 1]);
  });

  // Moving a line is two edits; applying only the unpinned half would copy it.
  it('ignores a multi-part edit that reaches a pinned line', () => {
    const state = EditorState.create({ doc: DOC, extensions: plantUmlExtensions });
    const next = state.update({
      changes: [{ from: 0, to: START_OF_BODY }, { from: END_OF_BODY, insert: '\n@startuml' }],
      userEvent: 'move.line',
    });
    expect(next.newDoc.toString()).toBe(DOC);
  });
});

// keyCode 229 is how an input method announces itself, before it writes.
describe('PlantUML input method on a pinned line', () => {
  it.each([
    ['after @enduml', 'A -> B: hi', 100, '@startuml\nA -> B: hi\n\n@enduml', 21],
    ['on @startuml', 'A -> B: hi', 0, '@startuml\n\nA -> B: hi\n@enduml', 10],
    ['in the body', 'A -> B: hi', 12, '@startuml\nA -> B: hi\n@enduml', 12],
    ['after @enduml of a blank body', '', 100, '@startuml\n\n@enduml', 10],
  ])('moves to a body line before composing %s', (_, body, at, doc, head) => {
    const start = `@startuml\n${body}\n@enduml`;
    const view = new EditorView({
      state: EditorState.create({
        doc: start,
        selection: { anchor: Math.min(at, start.length) },
        extensions: plantUmlExtensions,
      }),
    });
    view.contentDOM.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 229, bubbles: true }));
    expect([view.state.doc.toString(), view.state.selection.main.head]).toEqual([doc, head]);
    view.destroy();
  });
});

describe.each([['sequence', zenumlExtensions], ['mermaid', mermaidExtensions]] as const)(
  'typing at the end of a %s diagram', (_, extensions) => {
    it.each(['z', '\n'])('only adds %j', (key) => {
      const doc = 'A -> B: hi\nB -> A: yo';
      const state = EditorState.create({ doc, selection: { anchor: doc.length }, extensions: [...extensions] });
      expect(state.update(state.replaceSelection(key), { userEvent: 'input.type' }).newDoc.toString())
        .toBe(doc + key);
    });
  });
