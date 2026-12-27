<template>
  <div class="flex flex-col h-full">
    <div class="flex flex-col h-full justify-between">
      <div class="dsl-editor flex flex-1 min-h-0" ref="rootElement"> </div>
    </div>
  </div>

</template>

<script setup>
import {EditorView} from '@codemirror/view'
import {DiagramType} from "@/model/Diagram/Diagram";
import { getCodeFromDiagram, getDiagramConfig, getStoreUpdateAction } from "@/model/Diagram/DiagramTypeConfig";
import {EditorState} from '@codemirror/state';
import { closeCompletion } from '@codemirror/autocomplete';
import {baseExtensionsFactory, mermaidExtensions, zenumlExtensions, plantUmlExtensions} from "./extensions";
import {diagramPasteExtension} from "./diagramPaste";
import {mermaidSourceSelection} from "./mermaidSourceSelection";
import { classifyContentState } from "@/utils/analytics/contentState";
import {createDiagramPasteHandler} from "./handleDiagramPaste";
import {getRepairSession} from '@/features/autoRepair/session';
import {computed, onMounted, ref, shallowRef, watch, onBeforeUnmount} from "vue";
import {useStore} from "vuex";
import { validateMermaidSyntax } from "@/utils/mermaid/validate";
import { validateSequenceSyntax } from "@/utils/sequence/validate";
import { validatePlantUmlSyntax } from "@/utils/plantuml/validate";
import { debounce } from 'lodash';
import {
  recordEditorTransaction,
  resetEditorMutationSession,
  startEditorMutationSession,
} from '@/utils/analytics/editorMutationTelemetry';
import {
  getEditJourneyId,
  getEditJourneyStartTime,
  getOrCreateSession,
} from '@/utils/journeyTracking';

const store = useStore();
const rootElement = ref();
const cmView = shallowRef();

const diagramType = computed(() => store.state.diagram.diagramType);

const code = computed(() => getCodeFromDiagram(store.state.diagram, diagramType.value))

const onEditorCodeChange = (newCode) => {
  store.dispatch(getStoreUpdateAction(diagramType.value), newCode);
}

// Async parsers can finish out of order. Only the validation started for the
// latest code revision may publish an error to the shared store.
let validationRevision = 0;
const debouncedValidate = debounce(async (newCode, revision) => {
  let result;
  // Blank lines alone are "nothing written yet" (a byline start from scratch
  // opens that way), not a syntax error.
  if (!newCode?.trim() || diagramType.value === DiagramType.Markdown) {
    result = { error: null };
  } else if(diagramType.value===DiagramType.Mermaid){
    result = await validateMermaidSyntax(newCode);
  } else if(diagramType.value===DiagramType.PlantUml){
    result = await validatePlantUmlSyntax(newCode);
  } else {
    result = await validateSequenceSyntax(newCode);
  }

  if (revision === validationRevision) {
    store.dispatch('updateError', result.error);
  }
}, 1000);
// Watch for code changes and update error state
watch([code, diagramType], ([newCode]) => {
  validationRevision += 1;
  // Any existing error describes the previous source. Clear it immediately;
  // the latest validation will restore an error if the new source is invalid.
  store.dispatch('updateError', null);
  debouncedValidate(newCode, validationRevision);
}, { immediate: true });

const existingPasteHandler = createDiagramPasteHandler(store, focusEditor);
const repairSession = getRepairSession(store);
const handleDiagramPaste = (report) => {
  existingPasteHandler(report);
  repairSession.recordPaste(report.pastedText);
};
const isNewDiagram = () => !!store.state.diagram.isNew && !store.state.diagram.id;
const mermaidWithPaste = [
  ...mermaidExtensions,
  diagramPasteExtension('mermaid', handleDiagramPaste, isNewDiagram),
  mermaidSourceSelection,
];
const zenumlWithPaste = [...zenumlExtensions, diagramPasteExtension('sequence', handleDiagramPaste)];
// The paste filter is listed last so that it runs before the pinned-line filter.
const plantUmlWithPaste = [...plantUmlExtensions, diagramPasteExtension('plantuml', handleDiagramPaste, isNewDiagram)];

const diagramSpecificExtensions = computed(() => {
  if (diagramType.value === DiagramType.Markdown) return [EditorView.lineWrapping];
  if (diagramType.value === DiagramType.Mermaid) return mermaidWithPaste;
  if (diagramType.value === DiagramType.PlantUml) return plantUmlWithPaste;
  return zenumlWithPaste;
});

// Switching languages must never add another buffer's text to Undo.
const states = new Map();
const baseExtensions = baseExtensionsFactory(onEditorCodeChange, recordEditorTransaction);
let visibleType = diagramType.value;

function initialState() {
  return EditorState.create({
    doc: code.value,
    extensions: [...baseExtensions, diagramSpecificExtensions.value],
  });
}

function switchBuffer({ preserve }) {
  // Sequence's pending autocomplete timer reads the active EditorState.
  // Cancel it before swapping in a language without a completion field.
  closeCompletion(cmView.value);
  if (preserve) states.set(visibleType, cmView.value.state);
  visibleType = diagramType.value;
  const cached = states.get(visibleType);
  states.delete(visibleType);
  cmView.value.setState(cached?.doc.toString() === code.value ? cached : initialState());
}

// Lets the author of a new diagram paste without clicking first. Only where
// that paste is safe: an empty body, or the Mermaid example it replaces.
function focusIfIdle() {
  const view = cmView.value;
  const active = document.activeElement;
  if (!view || !isNewDiagram() || (active && active !== document.body)) return;
  const untouched = !code.value?.trim() || (diagramType.value === DiagramType.Mermaid &&
    classifyContentState(store.state.diagram, DiagramType.Mermaid) === 'default');
  if (untouched) focusEditor();
}

function focusEditor({ cursorAtEnd = false } = {}) {
  const view = cmView.value;
  if (!view) return;
  if (cursorAtEnd) view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true });
  // Focus we moved must not trap Tab: it keeps moving through the page until
  // the first other key or a click (CodeMirror would indent with it).
  view.setTabFocusMode(Number.MAX_SAFE_INTEGER);
  view.contentDOM.addEventListener('pointerdown', () => view.setTabFocusMode(false), { once: true });
  view.focus();
}
defineExpose({ focusIfIdle });

const unsubscribe = store.subscribe(({ type, payload }) => {
  if (type !== 'restoreReviewedChanges' || !cmView.value) return;
  const restored = kind => getDiagramConfig(kind)?.dataField in payload;
  for (const kind of states.keys()) {
    if (restored(kind)) states.delete(kind);
  }
  if (restored(visibleType)) switchBuffer({ preserve: false });
});

watch([code, diagramType], ([newVal, kind]) => {
  if (!cmView.value) return;
  if (kind !== visibleType) {
    switchBuffer({ preserve: true });
    return;
  }
  if (newVal === cmView.value.state.doc.toString()) return

  cmView.value.dispatch({
    changes: {
      from: 0,
      to: cmView.value.state.doc.length,
      insert: newVal
    }
  })
})

onMounted(() => {
  startEditorMutationSession({
    initialCode: code.value,
    macroType: diagramType.value,
    operationMode: store.state.diagram.id ? 'edit' : 'create',
    customContentId: store.state.diagram.id,
    journeyId: getEditJourneyId(),
    sessionId: getOrCreateSession(),
    openedAt: getEditJourneyStartTime() ?? Date.now(),
  });
  visibleType = diagramType.value;
  cmView.value = new EditorView({
    state: initialState(),
    parent: rootElement.value,
  })
})

onBeforeUnmount(() => {
  unsubscribe();
  states.clear();
  // Cancel the debounced validation function to avoid memory leaks
  validationRevision += 1;
  debouncedValidate.cancel();
  closeCompletion(cmView.value);
  cmView.value.destroy();
  resetEditorMutationSession();
  // Clear error state when component is unmounted
  store.dispatch('updateError', null);
})
</script>

<style>
.cm-editor {
  font-family: Menlo, 'Fira Code', Monaco, source-code-pro, "Ubuntu Mono", "DejaVu sans mono", Consolas, monospace;
  font-size: 15px;
  height: 100% !important;
  width: 100%;
}

/* The editor scrolls itself, so CodeMirror can follow the cursor. The bar is
   always there, so lines wrap the same for short and long diagrams. */
.dsl-editor .cm-scroller {
  overflow-y: scroll;
}

.ͼ5 {
  color: #819fff
}

.cm-plantuml-readonly {
  opacity: 0.45;
  cursor: default;
  user-select: none;
}
</style>
