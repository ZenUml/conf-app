// Start diagram comments in a viewer macro (#1047, pins). Loaded only when the
// diagram-comments flag is on for a signed-in reader outside the page editor
// (see mountFeedback.offerDiagramComments).
import { followViewerView } from './viewerView';
import { revealLinkedThread } from './revealLinkedThread';
import { createApp, reactive } from 'vue';
import store from '@/model/store2';
import { linkedThreadNonce } from '@/features/diagramLink/linkReveal';
import { onPageLocation } from '@/features/diagramLink/locationWatch';
import { loadedCustomContentVersion } from '@/features/feedback/loadedCustomContentVersion';
import { toMacroType } from '@/utils/byline/pageDiagrams';
import type { MacroTypeValue } from '@/utils/analytics/catalog';
import type { CommentGate } from './commentGate';
import { createCommentsStore, type CommentsSetup, type CommentsStore } from './commentsStore';
import { openCommentsModal, snapshotSurface, type ModalView } from './commentsModal';
import { findDiagramSurface } from './pinGeometry';
import PinLayer from './PinLayer.vue';
import { elementAnchorsFor } from './elementAnchor';

const LAYER_ID = 'zenuml-diagram-comments';
/** Diagram types drawn as one picture get pins; OpenAPI and AsyncAPI get the list only. */
const PINNED_TYPES = new Set(['sequence', 'mermaid', 'plantuml', 'graph']);

export async function openInConfluence(pageUrl: string, commentId: string | null) {
  const page = new URL(pageUrl);
  const { router } = await import('@forge/bridge');
  await router.navigate(
    commentId ? `${page.origin}${page.pathname}?focusedCommentId=${commentId}#comment-${commentId}` : `${page.origin}${page.pathname}#comments-section`,
  );
}

/**
 * Load the comments and draw the pins, for a reader who passed the comment
 * gate (commentGate.ts). Returns the store for the Comment button.
 */
export async function startDiagramComments(forgeContext: Record<string, any>, gate: CommentGate): Promise<CommentsStore> {
  const { host, permissions, attribution } = gate;
  const macroType = toMacroType(store.state.diagram.diagramType) as MacroTypeValue;
  const setup: CommentsSetup = reactive({
    host,
    pageUrl: forgeContext.extension.location,
    localId: forgeContext.localId,
    diagramId: attribution.customContentId,
    diagramTitle: store.state.diagram.title || 'Untitled diagram',
    diagramVersion: loadedCustomContentVersion(attribution.customContentId),
    ...(attribution.createdByAccountId ? { creatorAccountId: attribution.createdByAccountId } : {}),
    macroType,
    me: forgeContext.accountId,
    pins: PINNED_TYPES.has(macroType),
    permissions,
    graphPage: 0,
    refined: false,
  });
  followViewerView(setup);

  const comments = createCommentsStore(setup);
  const openModalView = (view: ModalView) => {
    const surface = findDiagramSurface();
    void openCommentsModal(
      setup,
      view,
      surface && setup.pins ? () => snapshotSurface(surface) : null,
      () => { void comments.load(); },
      undefined,
      comments.state.located,
    );
  };

  if (!document.getElementById(LAYER_ID)) {
    const container = document.createElement('div');
    container.id = LAYER_ID;
    document.body.appendChild(container);
    createApp(PinLayer, {
      store: comments,
      anchors: elementAnchorsFor(macroType, document.body, () => store.state.diagram.code ?? ''),
      openModal: openModalView,
      openInConfluence: (id: string | null) => openInConfluence(setup.pageUrl, id),
    }).mount(container);
  }

  await comments.load();
  // A link to one thread (the "On diagram" line, or Copy link) opens it at its pin.
  const nonce = linkedThreadNonce(setup.pageUrl, setup.localId);
  if (nonce) await revealLinkedThread(comments, nonce);
  // The same link clicked in this tab: Confluence navigates without reloading the macro (F1).
  onPageLocation(location => {
    const linked = linkedThreadNonce(location, setup.localId);
    if (linked) void revealLinkedThread(comments, linked);
  });
  return comments;
}
