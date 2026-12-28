import { Annotation, EditorState, Prec, Transaction } from '@codemirror/state';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { PasteFenceLanguage } from '@/utils/analytics/catalog';
import { stripMarkdownFence } from '@/model/Diagram/markdownFence';
import { detectForeignDialect, extractMermaidSource } from '@/model/Diagram/detectForeignDialect';
import { DiagramType } from '@/model/Diagram/Diagram';
import { classifyContentState } from '@/utils/analytics/contentState';

export type PasteEditorType = 'sequence' | 'mermaid' | 'plantuml';
export interface DiagramPasteReport {
  editorType: PasteEditorType;
  pastedText: string;
  fenceRemoved: boolean;
  fenceLanguage: PasteFenceLanguage;
  replacedExample: boolean;
  docBefore: string;
  docAfter: string;
}

// Carries the removed fence's language from the filter to the update listener.
export const pasteFence = Annotation.define<{ language: PasteFenceLanguage }>();

// Set when the filter kept the line break that separated the paste from the
// text before it, so the report can leave it out of `pastedText`.
const pasteSeparator = Annotation.define<boolean>();

// Set when the paste took the place of the untouched example.
const pasteReplacedExample = Annotation.define<boolean>();

// A few lines copied out of a diagram have no opening keyword, and a lone
// header line is not a diagram yet.
const isWholeMermaidDiagram = (text: string) => text.trim().includes('\n') && extractMermaidSource(text) !== null;

// Set when the replaced paste was made inside the body: the pinned-line filter
// then leaves it out of `plantuml_paste_normalized`, as it did before.
export const pasteInBody = Annotation.define<boolean>();

// A filter that rewrites a paste again must carry these over.
export const pasteAnnotations = (tr: Transaction) =>
  [pasteFence, pasteSeparator, pasteReplacedExample, pasteInBody].flatMap((type: any) => {
    const value = tr.annotation(type);
    return value === undefined ? [] : [type.of(value)];
  });

// An @startuml/@enduml scaffold with nothing in it yet.
const EMPTY_PLANTUML = /^@startuml\s*@enduml$/;

// The single changed range of a paste, or null when the change has several.
function singleRange(tr: Transaction) {
  let count = 0;
  let range: { fromA: number; toA: number; fromB: number; toB: number } | null = null;
  tr.changes.iterChanges((fromA, toA, fromB, toB) => {
    count++;
    range = { fromA, toA, fromB, toB };
  });
  return count === 1 ? range : null;
}

const isPaste = (tr: Transaction) => tr.docChanged && tr.isUserEvent('input.paste');

export function diagramPasteExtension(
  editorType: PasteEditorType,
  onPaste: (report: DiagramPasteReport) => void,
  isNewDiagram: () => boolean = () => false,
): Extension {
  const filter = EditorState.transactionFilter.of((tr) => {
    if (!isPaste(tr)) return tr;
    const range = singleRange(tr);
    if (!range) return tr;
    const { fromA, toA, fromB, toB } = range;
    const stripped = stripMarkdownFence(tr.newDoc.sliceString(fromB, toB));
    // In a new diagram the cursor lands somewhere in the example, so a whole
    // diagram pasted there was glued onto it and failed to parse.
    const doc = tr.startState.doc;
    const emptyScaffold = editorType === 'plantuml' && EMPTY_PLANTUML.test(doc.toString());
    const isWhole =
      editorType === 'mermaid'
        ? isWholeMermaidDiagram(stripped.text)
        : editorType === 'plantuml' && detectForeignDialect(stripped.text) === 'plantuml';
    const replace =
      isWhole &&
      isNewDiagram() &&
      (emptyScaffold ||
        classifyContentState(
          { mermaidCode: doc.toString(), plantUmlCode: doc.toString() },
          editorType === 'mermaid' ? DiagramType.Mermaid : DiagramType.PlantUml,
        ) === 'default');
    if (!stripped.fenced && !replace) return tr;
    // A paste that began on a new line must stay on a new line: dropping the
    // fence line must not glue the body onto the preceding text.
    const separator =
      !replace &&
      /^\r?\n/.test(tr.newDoc.sliceString(fromB, toB)) &&
      fromA > 0 &&
      tr.startState.doc.sliceString(fromA - 1, fromA) !== '\n';
    const insert = separator ? '\n' + stripped.text : stripped.text;
    return {
      changes: replace ? { from: 0, to: tr.startState.doc.length, insert } : { from: fromA, to: toA, insert },
      selection: { anchor: (replace ? 0 : fromA) + insert.length },
      annotations: [
        Transaction.userEvent.of('input.paste'),
        ...(stripped.fenced ? [pasteFence.of({ language: stripped.language })] : []),
        pasteSeparator.of(separator),
        pasteReplacedExample.of(replace && !emptyScaffold),
        pasteInBody.of(
          replace && doc.lines > 1 && fromA >= doc.line(2).from && toA <= doc.line(doc.lines - 1).to,
        ),
      ],
      scrollIntoView: true,
    };
  });

  // Lowest precedence: the base update listener writes the new document to the
  // store first, and the handler must see the store after that write.
  const listener = Prec.lowest(
    EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) {
        if (!isPaste(tr)) continue;
        const range = singleRange(tr);
        if (!range) continue;
        const fence = tr.annotation(pasteFence);
        const inserted = tr.newDoc.sliceString(range.fromB, range.toB);
        try {
          onPaste({
            editorType,
            pastedText: tr.annotation(pasteSeparator) ? inserted.slice(1) : inserted,
            fenceRemoved: fence !== undefined,
            fenceLanguage: fence?.language ?? 'none',
            replacedExample: tr.annotation(pasteReplacedExample) === true,
            docBefore: tr.startState.doc.toString(),
            docAfter: tr.newDoc.toString(),
          });
        } catch (e) {
          console.warn('[diagram paste] handler failed', e);
        }
      }
    }),
  );

  return [filter, listener];
}
