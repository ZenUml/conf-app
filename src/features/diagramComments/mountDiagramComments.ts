// Start diagram comments in a viewer macro (#1047, pins). Loaded only when the
// diagram-comments flag is on for a signed-in reader outside the page editor
// (see mountFeedback.offerDiagramComments).
import { followViewerView } from './viewerView';
import { createApp, reactive, watch } from 'vue';
import store from '@/model/store2';
import { linkedThreadNonce } from '@/features/diagramLink/linkReveal';
import { loadedCustomContentVersion } from '@/features/feedback/loadedCustomContentVersion';
import { toMacroType } from '@/utils/byline/pageDiagrams';
import type { MacroTypeValue } from '@/utils/analytics/catalog';
import { commentHostOf, readPermissions } from './confluenceComments';
import { createCommentsStore, type CommentsSetup, type CommentsStore } from './commentsStore';
import { openCommentsModal, snapshotSurface, type ModalView } from './commentsModal';
import { findDiagramSurface } from './pinGeometry';
import PinLayer from './PinLayer.vue';
import { elementAnchorsFor } from './elementAnchor';

const LAYER_ID = 'zenuml-diagram-comments';
/** Diagram types drawn as one picture get pins; OpenAPI and AsyncAPI get the list only. */
const PINNED_TYPES = new Set(['sequence', 'mermaid', 'plantuml', 'graph']);

function whenAttributed(): Promise<NonNullable<typeof store.state.diagramAttribution>> {
  return new Promise(resolve => {
    const stop = watch(
      () => store.state.diagramAttribution,
      attribution => {
        if (!attribution) return;
        queueMicrotask(() => stop());
        resolve(attribution);
      },
      { immediate: true },
    );
  });
}

export async function openInConfluence(pageUrl: string, commentId: string | null) {
  const page = new URL(pageUrl);
  const { router } = await import('@forge/bridge');
  await router.navigate(
    commentId ? `${page.origin}${page.pathname}?focusedCommentId=${commentId}#comment-${commentId}` : `${page.origin}${page.pathname}#comments-section`,
  );
}

/**
 * Read what the reader may do, wait for the diagram's identity, then load the
 * comments and draw the pins. Returns the store for the Comment button, or null
 * when the host page has no id (nothing to comment on).
 */
export async function startDiagramComments(forgeContext: Record<string, any>): Promise<CommentsStore | null> {
  const host = commentHostOf(forgeContext);
  const [permissions, attribution] = await Promise.all([readPermissions(host), whenAttributed()]);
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
      surface && setup.pins ? () => snapshotSurface(surface.content, surface.clip) : null,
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
      anchors: elementAnchorsFor(macroType, document.body, () => store.state.diagram.code),
      openModal: openModalView,
      openInConfluence: (id: string | null) => openInConfluence(setup.pageUrl, id),
    }).mount(container);
  }

  await comments.load();
  // A link to one thread (the "On diagram" line, or Copy link) opens it at its pin.
  const nonce = linkedThreadNonce(setup.pageUrl, setup.localId);
  const linked = nonce ? comments.view.value.find(t => t.root.nonce === nonce) : undefined;
  if (linked) {
    if (linked.resolved || !linked.pin || linked.elsewhere) comments.state.listOpen = true;
    if (linked.resolved) comments.state.listTab = 'resolved';
    comments.select(linked.root.id);
  }
  return comments;
}
