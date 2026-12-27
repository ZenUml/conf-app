import {
  zenumlHighlighter,
  zenumlCompletions,
  zenumlCompletionKeyMaps,
  zenumlParticipantStateField,
} from '@zenuml/codemirror-extensions';
import { zenumlLinter } from './zenumlLinter';
import { mermaidLinter } from '@/utils/mermaid/linter';
import { plantumlLinter } from '@/utils/plantuml/linter';
import { pasteAnnotations, pasteInBody } from './diagramPaste';
import { toast } from '@/utils/toast';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import {
  bracketMatching,
  foldGutter,
  HighlightStyle,
  IndentContext,
  indentService,
  syntaxHighlighting,
} from '@codemirror/language';
import {
  mermaid,
  mindmapTags,
  flowchartTags,
  ganttTags,
  sequenceTags,
  pieTags,
  requirementTags,
  journeyTags,
  mermaidTags,
} from 'codemirror-lang-mermaid';
import { closeBrackets, acceptCompletion, autocompletion } from '@codemirror/autocomplete';
import { defaultKeymap, history, indentWithTab, undo, redo } from '@codemirror/commands';
import { EditorState, EditorSelection, RangeSetBuilder, Transaction } from '@codemirror/state';
import { lineNumbers, placeholder, keymap, EditorView, Decoration, DecorationSet, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { dracula } from 'thememirror';

const mermaidHighlightStyle = HighlightStyle.define([
  { tag: mermaidTags.diagramName, color: '#81c784', fontWeight: 'bold' },
  { tag: flowchartTags.keyword, color: '#2cabf5' },
  { tag: flowchartTags.orientation, color: '#2cabf5' },
  { tag: flowchartTags.lineComment, color: '#6272a4', fontStyle: 'italic' },
  { tag: flowchartTags.link, color: '#ff79c6' },
  { tag: flowchartTags.nodeEdge, color: '#ff79c6' },
  { tag: flowchartTags.nodeEdgeText, color: '#74f67a' },
  { tag: flowchartTags.nodeId, color: '#fff' },

  { tag: ganttTags.keyword, color: '#2cabf5' },
  { tag: ganttTags.lineComment, color: '#6272a4', fontStyle: 'italic' },
  { tag: ganttTags.string, color: '#74f67a' },

  { tag: sequenceTags.arrow, color: '#ff79c6' },
  { tag: sequenceTags.keyword1, color: '#ff79c6' },
  { tag: sequenceTags.keyword2, color: '#ff79c6' },
  { tag: sequenceTags.lineComment, color: '#6272a4', fontStyle: 'italic' },
  { tag: sequenceTags.messageText1, color: '#fff' },
  { tag: sequenceTags.messageText2, color: '#fff' },
  { tag: sequenceTags.nodeText, color: '#fff' },
  { tag: sequenceTags.position, color: '#fff' },

  { tag: pieTags.lineComment, color: '#6272a4', fontStyle: 'italic' },
  { tag: pieTags.number, color: '#2cabf5' },
  { tag: pieTags.showData, color: '#2cabf5' },
  { tag: pieTags.string, color: '#74f67a' },
  { tag: pieTags.title, color: '#74f67a' },
  { tag: pieTags.titleText, color: '#74f67a' },

  { tag: mindmapTags.lineText1, color: '#ce9178' },
  { tag: mindmapTags.lineText2, color: '#74f67a' },
  { tag: mindmapTags.lineText3, color: '#e1bee7' },
  { tag: mindmapTags.lineText4, color: '#2cabf5' },
  { tag: mindmapTags.lineText5, color: '#ff79c6' },

  { tag: requirementTags.arrow, color: '#ff79c6' },
  { tag: requirementTags.keyword, color: '#2cabf5' },
  { tag: requirementTags.lineComment, color: '#6272a4', fontStyle: 'italic' },
  { tag: requirementTags.number, color: '#2cabf5' },
  { tag: requirementTags.quotedString, color: '#81c784' },
  { tag: requirementTags.unquotedString, color: '#74f67a' },

  { tag: journeyTags.actor, color: '#ff79c6' },
  { tag: journeyTags.keyword, color: '#2cabf5' },
  { tag: journeyTags.lineComment, color: '#6272a4', fontStyle: 'italic' },
  { tag: journeyTags.score, color: '#2cabf5' },
  { tag: journeyTags.text, color: '#74f67a' },
]);

function customIndent(context: IndentContext, pos: number) {
  let line = context.lineAt(pos);
  let prevLine = pos > 0 ? context.lineAt(pos - 1) : null;

  // arrow pattern
  const arrowPattern = /^[a-z0-9]+->[a-z0-9]+([.:]\w+)?$/i;

  // method definition pattern
  const methodPattern = /^[a-z0-9.]+\w+\s*{$/i;

  // Check if the current line is inside braces
  if (prevLine) {
    const prevLineText = prevLine.text.trim();
    if (prevLineText.endsWith("{")) {
      return context.lineIndent(prevLine.from) + context.unit;
    }
  }

  // Check if the current line matches the arrow pattern
  if (arrowPattern.test(line.text.trim())) {
    return context.lineIndent(line.from);
  }

  // Check if the previous line matches the arrow pattern
  if (prevLine && arrowPattern.test(prevLine.text.trim())) {
    return context.lineIndent(prevLine.from);
  }

  // Check if the previous line is a method definition
  if (prevLine && methodPattern.test(prevLine.text.trim())) {
    return context.lineIndent(prevLine.from) + context.unit;
  }


  return null;
}

const customIndentExtension = indentService.of((context, pos) => customIndent(context, pos));

const baseExtensionsFactory = (
  onEditorCodeChange: (code: string) => void,
  onTransaction?: (transaction: Transaction) => void,
) => [
  dracula,
  closeBrackets(),
  lineNumbers(),
  foldGutter(),
  bracketMatching(),
  history(),
  placeholder('Write you code here'),
  EditorState.tabSize.of(2),
  customIndentExtension,
  keymap.of([
    ...defaultKeymap,
    { key: 'Tab', run: acceptCompletion },
    { key: 'Enter', run: acceptCompletion },
    indentWithTab,
    { key: "Mod-z", run: undo, preventDefault: true },
    { key: "Mod-Shift-z", run: redo, preventDefault: true },
  ]),
  EditorView.lineWrapping,
  // A new diagram opens with focus here; screen readers need to know where.
  EditorView.contentAttributes.of({ 'aria-label': 'Diagram code' }),
  EditorView.updateListener.of((update) => {
    if (onTransaction) {
      for (const transaction of update.transactions) onTransaction(transaction);
    }
    if (update.docChanged) {
      const updatedCode = update.state.doc.toString();
      onEditorCodeChange(updatedCode)
    }
  }),
];

const insertMermaidComment = (view: EditorView): boolean => {
  view.dispatch(view.state.changeByRange(range => ({
    changes: { from: range.from, insert: "%%  %% " },
    range: EditorSelection.cursor(range.from + 3)
  })));
  return true;
};

const mermaidExtensions = [
  mermaid(),
  syntaxHighlighting(mermaidHighlightStyle),
  mermaidLinter,
  keymap.of([
    { key: 'Mod-/', run: insertMermaidComment, preventDefault: true },
  ]),
]

const zenumlExtensions = [
  zenumlParticipantStateField,
  zenumlHighlighter('dark'),
  zenumlLinter(),
  autocompletion({
    override: [zenumlCompletions],
    activateOnTyping: true,
    closeOnBlur: true,
    icons: true,
    selectOnOpen: true,
  }),
  keymap.of(zenumlCompletionKeyMaps),
]

// ── PlantUML: make @startuml / @enduml lines non-editable ────────────────────

const readonlyLineMark = Decoration.line({ class: 'cm-plantuml-readonly' });

const plantUmlReadonlyDecoration = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view);
    }
    build(view: EditorView): DecorationSet {
      const builder = new RangeSetBuilder<Decoration>();
      const doc = view.state.doc;
      const first = doc.line(1);
      builder.add(first.from, first.from, readonlyLineMark);
      if (doc.lines > 1) {
        const last = doc.line(doc.lines);
        builder.add(last.from, last.from, readonlyLineMark);
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations }
);


// ── PlantUML paste normalisation (conf-app#632) ───────────────────────────────

// PlantUML accepts an argument on either marker — `@startuml <Name>` names the
// diagram. The original filter matched a BARE marker only, so a named one was
// left in place as body text under the editor's pinned line 1. Measured on
// production: the document then nested, and either failed to parse with an error
// pointing at a line the author never wrote, or — when the merge happened to stay
// parseable — rendered a single fused picture with no error at all.
const PLANTUML_START = /^\s*@startuml(?:\s+\S.*?)?\s*$/;
const PLANTUML_END = /^\s*@enduml(?:\s+\S.*?)?\s*$/;

export interface NormalizedPlantUmlPaste {
  text: string;
  /** How many @startuml blocks the paste contained. */
  diagrams: number;
  /** True when several were present and everything after the first was dropped. */
  truncated: boolean;
}

/**
 * Reduce a pasted PlantUML document to the body the pinned scaffold can hold.
 *
 * A macro renders ONE diagram, so a paste carrying several cannot be represented
 * here. Keeping only the first is the honest outcome: merging them produced a
 * diagram the author never wrote, and the previous behaviour did that silently.
 */
export function normalizePastedPlantUml(insertText: string): NormalizedPlantUmlPaste {
  const lines = insertText.split('\n');
  const startIndexes = lines.reduce<number[]>(
    (acc, line, i) => (PLANTUML_START.test(line) ? [...acc, i] : acc),
    [],
  );

  if (startIndexes.length === 0) {
    // No opener: keep the text as pasted, minus any stray closer that would
    // otherwise duplicate the pinned last line.
    return {
      text: lines.filter(line => !PLANTUML_END.test(line)).join('\n'),
      diagrams: 0,
      truncated: false,
    };
  }

  const first = startIndexes[0];
  const closer = lines.findIndex((line, i) => i > first && PLANTUML_END.test(line));
  const body = lines.slice(first + 1, closer === -1 ? lines.length : closer);

  return {
    text: body.join('\n'),
    diagrams: startIndexes.length,
    truncated: startIndexes.length > 1,
  };
}

function reportPlantUmlPaste(normalized: NormalizedPlantUmlPaste, counted: boolean): void {
  // Never let telemetry or a toast break the paste itself.
  try {
    if (counted) trackAnalyticsEvent('plantuml_paste_normalized', {
      feature_area: 'macro',
      surface: 'editor',
      macro_type: 'plantuml',
      diagrams_pasted: normalized.diagrams,
      paste_truncated: normalized.truncated,
    });
  } catch (e) {
    console.warn('[plantuml paste] tracking failed', e);
  }

  if (!normalized.truncated) return;
  try {
    toast({
      message: `Pasted ${normalized.diagrams} diagrams — kept the first. A macro shows one diagram; add another macro for the rest.`,
      duration: 6000,
    });
  } catch (e) {
    console.warn('[plantuml paste] toast failed', e);
  }
}

const plantUmlReadonlyFilter = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged) return tr;
  // Allow programmatic changes (tab switching, store updates, AI generation)
  const userEvent = tr.annotation(Transaction.userEvent);
  if (!userEvent) return tr;
  
  const doc = tr.startState.doc;
  if (doc.lines < 2) return tr;
  
  const first = doc.line(1);
  const last = doc.line(doc.lines);
  
  // Calculate the editable range in the original document
  const editableStart = first.to + 1; // After first line and its newline
  const editableEnd = last.from - 1;   // Before last line's leading newline
  
  // Check if the change touches protected areas
  let touchesProtected = false;
  tr.changes.iterChangedRanges((fromA, toA) => {
    // If change touches first line content or last line content
    if (fromA < editableStart || toA > editableEnd) {
      touchesProtected = true;
    }
  });
  
  // If change doesn't touch protected areas, allow it
  if (!touchesProtected) {
    return tr;
  }
  
  // A line move, indent or wrap is several edits that only make sense together,
  // so one that reaches a pinned line is dropped whole.
  const edits: { fromA: number; toA: number; fromB: number; text: string }[] = [];
  tr.changes.iterChanges((fromA, toA, fromB, _toB, inserted) => {
    edits.push({ fromA, toA, fromB, text: inserted.toString() });
  });
  if (edits.length > 1) return [];
  const [{ fromA, toA, fromB, text }] = edits;


  // Only typed or pasted text moves off a pinned line into the body. A command
  // aimed at that line (indent, transpose) does nothing.
  const onPinnedLine = fromA > editableEnd || toA < editableStart;
  if (onPinnedLine && !(tr.isUserEvent('input') && !tr.isUserEvent('input.indent'))) return [];

  // The paste carries its own @startuml/@enduml; strip them so they don't nest
  // inside the pinned scaffold (conf-app#632).
  const normalized = normalizePastedPlantUml(text);
  let insert = normalized.text;
  if (normalized.diagrams > 0) reportPlantUmlPaste(normalized, !tr.annotation(pasteInBody));

  // Only the part of the edit inside the body applies. An empty scaffold
  // ("@startuml\n@enduml") has no body yet: it starts on the @enduml line.
  const emptyScaffold = editableStart > editableEnd;
  const clamp = (pos: number) =>
    emptyScaffold ? editableStart : Math.min(Math.max(pos, editableStart), editableEnd);
  const from = clamp(fromA);
  const to = clamp(toA);
  if (from === to && !insert) return [];

  // Keep the cursor where the edit put it within the inserted text.
  let caret = Math.min(Math.max(tr.newSelection.main.head - fromB, 0), insert.length);

  if (emptyScaffold) {
    if (insert) insert += '\n';
  } else if (fromA > editableEnd) {
    // Written on the @enduml line: it goes on its own line below the body.
    if (doc.lineAt(editableEnd).length && !insert.startsWith('\n')) {
      insert = '\n' + insert;
      caret += 1;
    }
  } else if (toA < editableStart) {
    // Written on the @startuml line: it goes on its own line above the body.
    caret = Math.min(caret, insert.replace(/\n\s*$/, '').length);
    if (doc.lineAt(editableStart).length && !insert.endsWith('\n')) insert += '\n';
  }

  return {
    changes: { from, to, insert },
    selection: { anchor: from + caret },
    annotations: [Transaction.userEvent.of(userEvent), ...pasteAnnotations(tr)],
    scrollIntoView: tr.scrollIntoView,
  };
});

// An input method restarts if its text moves while it composes, leaving the first
// keystroke behind. So on a pinned line, move to a body line before it starts:
// its first key arrives as keyCode 229.
const plantUmlComposeInBody = EditorView.domEventHandlers({
  keydown(event, view) {
    if (event.keyCode !== 229 || view.composing) return false;
    const { doc, selection } = view.state;
    const { empty, head } = selection.main;
    if (!empty || doc.lines < 3) return false;
    const editableStart = doc.line(2).from;
    const editableEnd = doc.line(doc.lines - 1).to;
    if (head >= editableStart && head <= editableEnd) return false;
    const below = head > editableEnd;
    const at = below ? editableEnd : editableStart;
    const insert = doc.lineAt(at).length ? '\n' : '';
    view.dispatch({
      changes: { from: at, insert },
      selection: { anchor: below ? at + insert.length : at },
      userEvent: 'input',
      scrollIntoView: true,
    });
    return false;
  },
});

const plantUmlExtensions = [
  plantUmlReadonlyFilter,
  plantUmlComposeInBody,
  plantUmlReadonlyDecoration,
  plantumlLinter,
];

export { baseExtensionsFactory, mermaidExtensions, zenumlExtensions, plantUmlExtensions };
