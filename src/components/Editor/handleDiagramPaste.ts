import EventBus from '@/EventBus';
import { nextTick } from 'vue';
import type { Store } from 'vuex';
import { DiagramType } from '@/model/Diagram/Diagram';
import { getDiagramConfig } from '@/model/Diagram/DiagramTypeConfig';
import { detectForeignDialect, extractMermaidSource } from '@/model/Diagram/detectForeignDialect';
import { classifyContentState } from '@/utils/analytics/contentState';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { toast } from '@/utils/toast';
import type { DiagramPasteReport } from './diagramPaste';

const MOVE_MESSAGE = 'This looks like Mermaid, so it is now in the Mermaid tab.';
const REPLACED_MESSAGE = 'Your diagram replaced the example.';

// One handler per mounted editor. `moveDeclined` is that editor session's
// memory of an Undo click: after it, Mermaid pasted into the Sequence tab
// stays there.
export function createDiagramPasteHandler(
  store: Store<any>,
  focusEditor: (options?: { cursorAtEnd: boolean }) => void = () => {},
): (report: DiagramPasteReport) => void {
  let moveDeclined = false;

  const safely = (what: string, fn: () => void) => {
    try {
      fn();
    } catch (e) {
      console.warn(`[diagram paste] ${what} failed`, e);
    }
  };

  // Undo writes the bodies back as they were before the paste, so the toast goes
  // away with the next edit (Ctrl/Cmd+Z still works then). The click would leave
  // focus on the page, so it returns to the code area.
  const undoToast = (message: string, unedited: () => boolean, undo: () => void) => {
    const dismiss = toast({
      message,
      duration: 8000,
      // Below the header: the move message names the Mermaid tab, so the tabs
      // must stay visible while it shows.
      top: '64px',
      action: {
        label: 'Undo',
        onClick: () => {
          stop();
          undo();
          nextTick(() => focusEditor());
        },
      },
    });
    const stop = store.subscribe(({ type }) => {
      if (!['updateMermaidCode', 'updatePlantUmlCode', 'updateCode2'].includes(type) || unedited()) return;
      stop();
      dismiss();
    });
  };

  const announceReplacedExample = (report: DiagramPasteReport) => {
    const type = report.editorType === 'plantuml' ? DiagramType.PlantUml : DiagramType.Mermaid;
    const { dataField, storeUpdateAction } = getDiagramConfig(type)!;
    const props = { feature_area: 'macro', surface: 'editor', macro_type: type } as const;
    safely('title', () => EventBus.$emit('example-replaced', report.docBefore));
    safely('toast', () =>
      undoToast(
        REPLACED_MESSAGE,
        () => store.state.diagram[dataField] === report.docAfter,
        () => {
          store.dispatch(storeUpdateAction, report.docBefore);
          safely('tracking', () => trackAnalyticsEvent('diagram_example_restored', props));
        },
      ),
    );
    safely('tracking', () =>
      trackAnalyticsEvent('diagram_example_replaced', {
        ...props,
        has_markdown_fence: report.fenceRemoved,
        paste_chars: report.pastedText.length,
      }),
    );
  };

  return (report) => {
    if (report.replacedExample) announceReplacedExample(report);
    // diagram_paste_handled covers the Sequence and Mermaid tabs only.
    if (report.editorType === 'plantuml') return;
    const mermaidSource = extractMermaidSource(report.pastedText);
    const dialect = detectForeignDialect(report.pastedText);
    const foreign = dialect !== null && dialect !== report.editorType;
    if (!report.fenceRemoved && !foreign) return;

    const contentStateBefore =
      report.editorType === 'sequence'
        ? classifyContentState({ code: report.docBefore }, DiagramType.Sequence)
        : classifyContentState({ mermaidCode: report.docBefore }, DiagramType.Mermaid);

    const moving =
      report.editorType === 'sequence' &&
      dialect === 'mermaid' &&
      mermaidSource !== null &&
      !moveDeclined &&
      contentStateBefore !== 'authored' &&
      classifyContentState(store.state.diagram, DiagramType.Mermaid) !== 'authored';

    if (moving) {
      const previousMermaidCode = store.state.diagram.mermaidCode;
      store.dispatch('updateMermaidCode', mermaidSource);
      store.commit('updateDiagramType', DiagramType.Mermaid);
      store.dispatch('updateCode2', report.docBefore);
      store.commit('updateError', null);
      // The Mermaid tab opens with the cursor at the start, where the next
      // keystroke would break the diagram.
      nextTick(() => focusEditor({ cursorAtEnd: true }));
      safely('toast', () =>
        undoToast(
          MOVE_MESSAGE,
          () => store.state.diagram.mermaidCode === mermaidSource && store.state.diagram.code === report.docBefore,
          () => {
            moveDeclined = true;
            store.dispatch('updateMermaidCode', previousMermaidCode);
            store.commit('updateDiagramType', DiagramType.Sequence);
            store.dispatch('updateCode2', report.docAfter);
            store.commit('updateError', null);
            safely('tracking', () =>
              trackAnalyticsEvent('diagram_paste_move_undone', {
                feature_area: 'macro',
                surface: 'editor',
                macro_type: 'sequence',
                detected_dialect: 'mermaid',
              }),
            );
          },
        ),
      );
    }

    const pasteAction = moving ? 'moved_to_mermaid' : report.fenceRemoved ? 'fence_removed' : 'inserted_unchanged';
    safely('tracking', () =>
      trackAnalyticsEvent('diagram_paste_handled', {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: report.editorType,
        has_markdown_fence: report.fenceRemoved,
        fence_language: report.fenceLanguage,
        ...(dialect !== null ? { detected_dialect: dialect } : {}),
        paste_action: pasteAction,
        content_state: contentStateBefore,
        paste_chars: report.pastedText.length,
      }),
    );
  };
}
