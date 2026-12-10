import createAttachmentIfContentChanged from "@/model/Attachment";
import {trackEvent, serializeError} from "@/utils/window";
import globals from '@/model/globals';
import {decompress} from '@/utils/compress';
import ForgeGraphViewer from "@/components/Viewer/ForgeGraphViewer.vue";
import EventBus from '@/EventBus'
import { getContext as initForgeContext, openModal } from './model/globals/forgeGlobal';
import { DataSource, Diagram, DiagramType } from "@/model/Diagram/Diagram";
import { reportOrphanObserved } from '@/utils/orphanTelemetry';
import {
  reportLegacyContentPropertyRestored,
  reportLegacyContentPropertyLoadFailed,
  reportLegacyContentPropertyValueUnexpected,
  reportLegacyCustomContentByUuidRestored,
} from '@/utils/legacyContentPropertyTelemetry';
import { bootstrapForgeViewer, type ViewerLoadDiagramResult } from '@/utils/viewerBootstrap';
import { ensureDrawioViewerLoaded, whenDrawioMathSettled } from '@/utils/drawio/loadDrawioViewer';
import { resolveEffectiveCustomContentId } from '@/utils/effectiveCustomContentId';
import { mapCustomContentLoadError } from '@/utils/viewerLoadOutcome';
import { guardEditClick } from '@/utils/guardEditClick';
import { attributionFromCustomContent } from '@/model/DiagramAttribution';
import {
  GRAPH_EDITOR_MODE_CONFIG_KEY,
  normalizeGraphEditorMode,
} from '@/utils/graph/graphEditorMode';
import { getBoardDocumentLoadError, resolveGraphXml } from '@/utils/graph/boardDocument';
import { findOwnLocalCopy, localCopyTargets, resolveFlaggedMacroForContext, startAuthorSync } from '@/model/sync/authorSync';
import { rememberLoadedCustomContentVersion } from '@/features/feedback/loadedCustomContentVersion';
import { draftKeyLookupLoadError, renderNothingForUnsyncedMacro, reportDraftKeyLookupFailed, scheduleDraftKeyLookupRetry } from '@/model/sync/unsyncedMacroView';

// ADR-0013 5.4: content id found by draftKey for a flagged macro (draftKey,
// no content id), resolved once in initializeMacro.
let flaggedFoundId: string | undefined;
let flaggedDraftKey: string | null = null;
// Review item 7: the lookup failed (not "not found"): show the load-failed state.
let flaggedLookupFailed = false;

function effectiveContentId(context: any): string | undefined {
  return resolveEffectiveCustomContentId(context) || flaggedFoundId;
}

async function loadDiagram(): Promise<ViewerLoadDiagramResult> {
  const context = await initForgeContext();

  let doc: Diagram | undefined;
  let loadError = null;
  let attribution = null;
  // Includes the pasted-deeplink fallback: a graph macro created by
  // autoConvert has no config, and reading only config left it rendering an
  // empty canvas that stayed empty after editing.
  const customContentId = effectiveContentId(context);
  const pageId = context.extension?.content?.id;
  if(!customContentId) {
    // A flagged macro not on the page yet: the author's own local copy (the
    // caller already hid the macro from everyone else).
    if (flaggedDraftKey) {
      const own = findOwnLocalCopy(context, localCopyTargets(undefined, flaggedDraftKey));
      if (own) doc = { ...(own.copy.body as Diagram), title: own.copy.title || own.copy.body.title } as Diagram;
      else if (flaggedLookupFailed) loadError = draftKeyLookupLoadError();
    }
  } else {
    // Viewer copy check is the zero-network cross-page comparison only. The
    // full-page ADF scan it replaces was ~15% of a graph render's p50
    // (354ms of 2338ms, 7d external) and its ONLY viewer-visible product —
    // disabling Edit on a same-page duplicate — is now produced on demand by
    // the Edit click gate (utils/guardEditClick.ts). The editor keeps the
    // blocking full scan, which is what guards the save-fork path.
    const loaded = await globals.apWrapper.loadCustomContentWithOrphanRecovery(
      pageId, customContentId, { copyCheckMode: 'cross-page-only' },
    );
    console.log('loadDiagram - customContent', loaded.customContent, 'recoveredFromOrphan?', loaded.recoveredFromOrphanId);
    doc = loaded.customContent?.value;
    attribution = attributionFromCustomContent(loaded.customContent);
    // Which version this reader sees: a diagram comment records it, so a pin
    // placed before the diagram was edited shows as possibly moved (#1047).
    if (loaded.customContent) {
      rememberLoadedCustomContentVersion(customContentId, loaded.customContent.version?.number);
      rememberLoadedCustomContentVersion(loaded.customContent.id, loaded.customContent.version?.number);
    }
    if (loaded.recoveredFromOrphanId && doc) {
      doc.recoveredFromOrphan = true;
      doc.recoveredFromOrphanId = loaded.recoveredFromOrphanId;
      reportOrphanObserved(pageId, customContentId, 'graph', loaded.probeResult, {
        recoveryUsed: true,
        recoveredId: loaded.customContent?.id != null ? String(loaded.customContent.id) : undefined,
        directFetch: loaded,
      });
    } else if (!doc) {
      reportOrphanObserved(pageId, customContentId, 'graph', loaded.probeResult, { recoveryUsed: false, directFetch: loaded });
      loadError = mapCustomContentLoadError(loaded);
    }
  }

  // ZEN-1170 Defect 1: legacy macros (Connect-era) stored their body in a
  // page content property keyed by config.uuid. The Forge viewer code path
  // lost that fallback, leaving affected legacy pages with an empty iframe.
  // Try the legacy property when custom content didn't produce a doc
  // (whether because customContentId was missing OR because the orphan path
  // didn't recover anything). Key MUST come from config.uuid, not localId
  // (those are different identifiers; the legacy writer used config.uuid).
  if (!doc) {
    const storageUuid = context.extension?.config?.uuid;
    if (storageUuid) {
      const result = await globals.apWrapper.getContentPropertyV2(
        `zenuml-graph-macro-${storageUuid}-body`,
      );
      if (result.status === 'ok') {
        const value = result.property.value;
        if (value && typeof value === 'object') {
          // Legacy V1 storage (Connect-era) compressed graphXml and set
          // `compressed: true` on the property value; the post-Forge CC
          // path stores plain XML. Decompress here so doc.graphXml is
          // always plain XML downstream. The viewer reacts to the store update
          // after the shell mount, so publishing compressed bytes would still
          // render blank.
          const restored = value as Diagram & { compressed?: boolean };
          let graphXml = restored.graphXml;
          if (restored.compressed && graphXml && !graphXml.startsWith('<mxGraphModel')) {
            graphXml = decompress(graphXml);
          }
          doc = {
            ...restored,
            graphXml,
            compressed: false,
            diagramType: DiagramType.Graph,
            source: DataSource.ContentProperty,
            id: undefined,
            recoveredFromOrphan: true,
          };
          reportLegacyContentPropertyRestored('viewer', 'graph', storageUuid, { pageId });
        } else if (typeof value === 'string') {
          reportLegacyContentPropertyValueUnexpected('viewer', 'graph', storageUuid, 'string');
        } else {
          reportLegacyContentPropertyValueUnexpected('viewer', 'graph', storageUuid, value == null ? 'null' : 'other');
        }
      } else if (result.status !== 'not_found') {
        reportLegacyContentPropertyLoadFailed('viewer', 'graph', storageUuid, result.status === 'forbidden' ? 'forbidden' : result.status === 'error' ? result.reason : 'thrown', { pageId });
      }

      // ZEN-1170 Defect 1 sibling: cross-page-paste recovery. The content
      // property above lives on THIS page, but a Connect-era macro copy-
      // pasted to a new page has no property here — its body survives only
      // as a CustomContent on the SOURCE page, titled with the uuid. This
      // step finds it by exact-title CQL search and flags isCopy=true so
      // the viewer renders the cross-page warning.
      if (!doc) {
        const recovered = await globals.apWrapper.findLegacyCustomContentByUuid(storageUuid);
        if (recovered?.value) {
          doc = recovered.value;
          doc.recoveredFromOrphan = true;
          reportLegacyCustomContentByUuidRestored(storageUuid, 'viewer', 'graph', recovered.id, doc.isCopy, pageId);
        }
      }
    }
  }

  // A ZEN-1170 recovery above may have restored `doc` after the customContent
  // fetch set loadError. The document is present and renderable, so the error
  // no longer describes this load — clearing it keeps classifyViewerLoadOutcome
  // from turning a successful recovery into an error panel.
  if (doc && loadError) {
    loadError = null;
  }

  if (normalizeGraphEditorMode(context.extension?.config?.[GRAPH_EDITOR_MODE_CONFIG_KEY]) === 'board') {
    loadError = getBoardDocumentLoadError(doc) ?? loadError;
  }

  return { doc, loadError, ...(attribution ? { attribution } : {}) };
}

function afterLoad(doc: Diagram | undefined) {
  // Rendering is driven by the store (publishLoadedDiagram normalizes legacy
  // compressed graph bodies to plain XML before the store write). Here we only
  // need plain XML for the attachment side-effect below, plus the compressed_*
  // telemetry that sizes how many legacy compressed graph macros are loaded.
  // Snapshot the document the macro actually DISPLAYS. A Board macro's
  // attachment is what Confluence PDF/Word export and page previews consume,
  // so reading graphXml unconditionally exported the stale Diagram document.
  let graphXml = resolveGraphXml(doc);
  if (doc?.compressed) {
    trackEvent('compressed_field_viewer', 'load', 'warning');
    if (!graphXml?.startsWith('<mxGraphModel')) {
      graphXml = decompress(doc.graphXml);
      trackEvent('compressed_content_viewer', 'load', 'warning');
    }
  }

  setTimeout(async function () {
    try {
      // ZEN-1170 Defect 1: the missing-customContentId case is handled
      // centrally inside createAttachmentIfContentChanged (Attachment.ts)
      // — it emits the `missing_custom_content_id` skip telemetry and
      // returns early. Per-callsite fast paths previously here suppressed
      // that central event, hiding the highest-volume class of skips.
      if(globals.apWrapper.isDisplayMode()) {
        // A PNG with blank labels would stay: the content hash stops a later
        // upload. Skipping leaves the hash unset, so a later view tries again.
        if (!(await whenDrawioMathSettled())) {
          trackEvent('graph_math_not_ready', 'create_attachment', 'warning');
          return;
        }
        await createAttachmentIfContentChanged(graphXml ?? '', 'graph');
      } else {
        console.debug("Attachment will not be created as it's not in view mode.");
      }
    } catch (e) {
      // Do not re-throw the error
      console.error("Error when creating attachment", e);
      trackEvent(serializeError(e), 'create_attachment', 'error');
    }

  }, 1500);
}

async function initializeMacro() {
  const context = await initForgeContext();
  // ADR-0013 5.4: a flagged macro is looked up by draftKey on the host page.
  // Not found: only the author's browser (which holds the local copy) shows
  // it; everyone else sees nothing (P4).
  const flagged = await resolveFlaggedMacroForContext(context);
  flaggedFoundId = flagged.foundId;
  flaggedDraftKey = flagged.flagged ? flagged.draftKey : null;
  if (flagged.flagged && !flagged.foundId
    && !findOwnLocalCopy(context, localCopyTargets(undefined, flagged.draftKey))) {
    if (flagged.lookup !== 'failed') {
      renderNothingForUnsyncedMacro();
      return;
    }
    flaggedLookupFailed = true;
    reportDraftKeyLookupFailed('viewer', 'graph');
    scheduleDraftKeyLookupRetry(flagged.draftKey);
  }
  // The author's own browser: sync state on the macro, background sync.
  startAuthorSync(context, effectiveContentId(context), flagged.draftKey);
  await ensureDrawioViewerLoaded();
  const graphEditorMode = normalizeGraphEditorMode(
    context.extension?.config?.[GRAPH_EDITOR_MODE_CONFIG_KEY],
  );
  await bootstrapForgeViewer({
    macroKind: 'graph',
    content: ForgeGraphViewer,
    contentProps: { graphEditorMode },
    loadDiagram,
    afterLoad,
    // Same id `loadDiagram` loads above, pasted-deeplink fallback included. It
    // is also the SWR cache key, so a raw config read here left a pasted graph
    // macro uncached (#561).
    resolveContentId: effectiveContentId,
    onError: (error) => {
      console.error('Error loading graph viewer', error);
    },
  });
}


export default initializeMacro();

EventBus.$on('edit', async () => {
  // Same-page duplicate gate — the viewer load no longer scans the page ADF,
  // so this click is where a shared customContentId is caught. The guard is
  // memoized: forgeIndex.ts's shared-entry listener fires on this same click
  // and consults it too, but the page GET is paid once.
  const ctx = await initForgeContext();
  if (!(await guardEditClick({
    // Resolved, not a raw config read (as forge-swagger-ui.ts does): a pasted
    // macro has no config id, and an undefined id makes the gate skip, so a
    // same-page duplicate of it was never caught.
    customContentId: effectiveContentId(ctx),
    macroType: 'graph',
  }))) return;

  // A flagged macro forwards its draftKey and the content found by it.
  const forwardedId = effectiveContentId(ctx);
  await openModal({
    resource: 'main',
    onClose: (payload: any) => {
      console.log('onClose called with', payload);
      location.reload();
    },
    size: 'fullscreen',
    context: {
      macroMode: 'editor',
      ...(forwardedId && !resolveEffectiveCustomContentId(ctx) ? { customContentId: forwardedId } : {}),
      ...(flaggedDraftKey ? { draftKey: flaggedDraftKey } : {}),
    },
  });
});
