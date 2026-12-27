import { applyBylineExample } from '@/utils/byline/exampleSources';
import globals from "@/model/globals";
import { httpStatusProp, viewSubmitFailedProps } from '@/utils/analytics/legacyErrorProps';
import forgeGlobal, { getView, getContext as initForgeContext, isInserting, isConfiguring } from './model/globals/forgeGlobal';
import { saveToPlatform, LegacyLoadBlockedSaveError, LoadFailedSaveError } from "@/model/ContentProvider/Persistence";
import { mapCustomContentLoadError } from "@/utils/viewerLoadOutcome";
import { classifyPublishFailure, diagnoseSaveFailure, GENERIC_SAVE_FAILED_MESSAGE, isTransientAccessGiveUp, saveWithTransientRetry } from "@/model/saveFailureDiagnosis";
import { isLocalFirstSyncEnabled } from "@/apis/aiTitleFeatureFlag";
import { newDraftKey } from "@/model/sync/draftKey";
import { findByDraftKeyOnHostPage, findOwnLocalCopy, localCopyTargets, resolveFlaggedMacroForContext } from "@/model/sync/authorSync";
import { guardCreateRetries } from "@/model/sync/createGuard";
import { seedEditorDocFromLocalCopy } from "@/model/sync/editorSeed";
import { offerLocalCopyThroughRestoreBanner } from "@/model/sync/restoreOffer";
import { commitEditorPublishAfterFailedWrite } from "@/model/sync/editorFailedPublish";
import { clearCopiesAfterPublish } from "@/model/sync/publishedCopies";
import { setDraftBaseVersion } from "@/utils/draftStore";
import { normalizeGraphEditorMode } from "@/utils/graph/graphEditorMode";
import { decompress } from "@/utils/compress";
import { EMPTY_GRAPH } from "@/utils/graph/emptyGraph";
import { trackEvent } from "@/utils/window";
import { toast } from '@/utils/toast';
import { isNoPageEditPermissionError } from '@/features/titleDraft/canEdit';
import { showNoPageEditPermissionNotice } from '@/features/titleDraft/noPageEditPermissionNotice';
import { trackAnalyticsEvent, trackBeforeCommit } from "@/utils/analytics/trackAnalyticsEvent";
import { markPublishClicked, trackPublishCompleted } from "@/utils/analytics/publishTiming";
import { markEditorAuthoringStarted } from "@/utils/analytics/editorCloseOutcome";
import { getCreationFlowProps } from '@/utils/analytics/creationFlow';
import { mountRoot } from "@/mount-root";
import { installRestoreDraftBanner } from "@/utils/restoreDraftBanner";
import ForgeGraphEditor from "@/components/DrawIoExtension/ForgeGraphEditor.vue";

installRestoreDraftBanner();
import { Diagram, DiagramType, DataSource, NULL_DIAGRAM } from "@/model/Diagram/Diagram";
import store from "@/model/store2";
import EventBus from "@/EventBus";
import { startEditJourney, endEditJourney, getOrCreateSession, getEditJourneyId, continueEditJourney, setEditJourneyMeta } from '@/utils/journeyTracking';
import uuidv4 from '@/utils/uuid';
import { tryPageEditorPaywall } from '@/utils/paywall/mountPaywallGate';
import { reportOrphanObserved, reportOrphanMacroRepaired } from '@/utils/orphanTelemetry';
import { isValidCustomContentId } from '@/utils/customContentId';
import { resolveEffectiveCustomContentId } from '@/utils/effectiveCustomContentId';
import {
  reportLegacyContentPropertyRestored,
  reportLegacyContentPropertyLoadFailed,
  reportLegacyContentPropertyValueUnexpected,
  reportLegacyCustomContentByUuidRestored,
  reportLegacyContentPropertyMacroRepaired,
} from '@/utils/legacyContentPropertyTelemetry';
import { resolveGraphEditorMode } from "@/utils/graph/boardDocument";
import {
  GRAPH_EDITOR_MODE_CONFIG_KEY,
  getGraphEditorMode,
  setGraphEditorMode,
} from "@/utils/graph/graphEditorMode";
import { decideWriteback, deriveWritebackSignals } from "@/model/writebackGate";
import { errorMessage } from '@/lib/errors.js';

// Captured at editor open from extension.config.uuid. On Connect-era macros
// this is a pre-existing identifier we forward back through view.submit so the
// replace-semantics of {config: …} doesn't wipe the historical breadcrumb.
// Fresh inserts have no value to preserve, so this stays undefined and the
// spread below contributes nothing.
let originalConfigUuid: string | undefined;

// ZEN-1170 Defect 2b: captured at editor open so the save callback can detect
// when the persisted id differs from the macro's stale config id and repair
// the macro XML via view.submit({config:...}).
let originalCustomContentId: string | undefined;
let recoveryPageId: string | undefined;
// ADR-0013 5.2 / 5.5: the macro's draftKey, whether its content was found by
// draftKey without the config naming it (Bound on the next Publish here), and
// the version the editor loaded (base of a local copy kept on failure).
let macroDraftKey: string | undefined;
let boundByDraftKey = false;
let loadedBaseVersion: number | undefined;
// The macro config names its content by draftKey only (flagged, ADR-0013 5.2).
let macroIsFlagged = false;
// The macro already carries a draftKey (flagged, or bound with one); kept
// even with local-first-sync-enabled OFF.
let macroHasConfigDraftKey = false;

// Returns true when the save was accepted and the redirect (view.submit /
// close) is scheduled — the caller keeps the "Publishing…" overlay up until the
// modal closes. Returns false on any error path that leaves the editor open, so
// the caller can clear the overlay and let the user retry.
type GraphEditorSavePayload = {
  graphXml: string;
  boardGraphXml?: string;
};

async function saveGraphAndExit(payload: GraphEditorSavePayload): Promise<boolean> {
  // The editor sends both independent documents on every publish, so a mode
  // switch cannot overwrite Diagram content with Board XML.
  const { graphXml, boardGraphXml } = payload;
  // Start the publish-latency clock at the save-handler entry (≈ the DrawIO
  // Publish click that postMessages here). Stopped at the redirect below.
  markPublishClicked();
  const diagram = {
    ...window.diagram,
    graphXml,
    ...(boardGraphXml !== undefined ? { boardGraphXml } : {}),
    // Record the published mode on the BODY as well as the macro config.
    // Config is unreachable from the embed host, the export snapshot and
    // getDiagramData(), and "boardGraphXml when non-empty" is not a usable
    // substitute — a publish writes both documents, so a Diagram macro whose
    // owner once drew on the Board would resolve to the Board document.
    graphEditorMode: getGraphEditorMode(),
    diagramType: DiagramType.Graph,
    source: DataSource.CustomContent
  };

  // Captured before save. If the returned id differs from sourceId, the save
  // forked a new custom content (cross-page-copy / same-page-duplicate path)
  // and the macro params must be rewritten via view.submit, else the page
  // still points at the source content while the new one sits orphaned.
  // The truthy-guard is load-failure protection (NULL_DIAGRAM fallback).
  const sourceId = diagram?.id ? String(diagram.id) : '';
  // Review B2: release 3 behind local-first-sync-enabled.
  const localFirstOn = await isLocalFirstSyncEnabled();
  // Flag OFF = release 2: a new macro writes no draftKey (body or config).
  // A macro that already carries one (flagged, or found by it) keeps it.
  const writesDraftKey = localFirstOn || macroHasConfigDraftKey;
  if (!diagram.id) {
    if (!writesDraftKey) delete (diagram as any).draftKey;
    else if (!(diagram as any).draftKey && macroDraftKey) (diagram as any).draftKey = macroDraftKey;
  }

  let id: string;
  try {
    // Transient failures (transient-access 404, 429, 5xx, network, bridge
    // timeout) retry silently for about 15 s behind the Publishing overlay;
    // see model/saveFailureDiagnosis.ts.
    id = await saveWithTransientRetry(
      // A retried create first looks up by draftKey (ADR-0013 5.5).
      guardCreateRetries(() => saveToPlatform(diagram), {
        isCreate: () => !diagram.id && (localFirstOn || macroIsFlagged),
        body: () => diagram as any,
        draftKey: () => (diagram as any).draftKey || macroDraftKey,
        pageId: () => recoveryPageId,
        findByDraftKey: findByDraftKeyOnHostPage(forgeGlobal.forgeContext),
      }),
      { surface: 'editor', macro_type: 'graph' },
      globals.apWrapper,
      { onRetry: (notice) => EventBus.$emit('save-retrying', notice), retryServerAndNetwork: localFirstOn },
    );
  } catch (error) {
    // Figma 01.05: the saved diagram did not load; its warning is already on
    // screen. Nothing to retry, keep, or submit.
    if (error instanceof LoadFailedSaveError) return false;
    // The person cannot edit the page: nothing was written, nothing to keep.
    if (isNoPageEditPermissionError(error)) {
      showNoPageEditPermissionNotice();
      return false;
    }
    // ZEN-1170 Defect 1: persistence layer refused save because the legacy
    // content-property load failed. Retry won't help — direct the user to
    // refresh / contact support instead.
    if (error instanceof LegacyLoadBlockedSaveError) {
      toast({
        message: 'Legacy diagram content failed to load — saving is disabled to prevent data loss. Please refresh the page or contact support.',
        duration: 8000,
      });
      return false;
    }
    console.error('saveGraphAndExit failed', error);
    // local-first-sync-enabled OFF = release 2, verbatim (division decision
    // 2026-12-05): no probe before the transient check.
    if (!localFirstOn) {
      // The automatic retries gave up on the transient-access shape:
      // ForgeGraphEditor.vue writes the draft and shows the sticky notice.
      if (isTransientAccessGiveUp(error)) {
        trackEvent('save_failed', 'save_failed', 'error', {
          error_message: errorMessage(error),
          http_status: (error as any)?.status || (error as any)?.statusCode || 'unknown',
          error_code: (error as any)?.code,
          error_shape: (error as any)?.errorShape,
        });
        EventBus.$emit('save-failed-transient');
        return false;
      }
      trackEvent('save_failed', 'save_failed', 'error', {
        error_message: errorMessage(error),
        ...httpStatusProp(error),
        error_code: (error as any)?.code,
        error_shape: (error as any)?.errorShape,
      });
      // A create-time 404 is probed once (save_failed_diagnosed) so the toast can
      // name a missing space permission instead of inviting a retry that cannot
      // succeed — see model/saveFailureDiagnosis.ts.
      const message = await diagnoseSaveFailure(error, { surface: 'editor', macro_type: 'graph' }, globals.apWrapper);
      toast({ message, duration: message === GENERIC_SAVE_FAILED_MESSAGE ? 5000 : 12000 });
      // Do NOT end journey, do NOT close — keep editor open so the user can retry.
      return false;
    }
    // Release 3 (flag ON).
    trackEvent('save_failed', 'save_failed', 'error', {
      error_message: errorMessage(error),
      ...httpStatusProp(error),
      error_code: (error as any)?.code,
      error_shape: (error as any)?.errorShape,
    });
    // A create-time 404 is probed once (save_failed_diagnosed); the result is
    // kept on the error, so E1 below is proven, never guessed.
    await diagnoseSaveFailure(error, { surface: 'editor', macro_type: 'graph' }, globals.apWrapper);
    const failureClass = classifyPublishFailure(error);
    // Review item 5 (ADR E2): a permanent answer is refused, not committed.
    // ForgeGraphEditor.vue keeps the proven draft and shows the refused
    // notice (Figma 03.09 R1, owner 2026-12-06).
    if (failureClass === 'refused') {
      EventBus.$emit('save-refused');
      return false;
    }
    // ADR-0013 5.1: Publish still takes effect — local copy (proven), commit
    // the macro, close. Only a local copy that cannot be kept stops it (P3).
    const result = await commitEditorPublishAfterFailedWrite({
      diagram,
      context: forgeGlobal.forgeContext ?? (await initForgeContext()),
      macroType: 'graph',
      draftKey: macroDraftKey,
      boundByDraftKey,
      pageId: recoveryPageId,
      baseVersion: loadedBaseVersion,
      extraConfig: { [GRAPH_EDITOR_MODE_CONFIG_KEY]: getGraphEditorMode() },
      configReferencesContent: !!(originalCustomContentId || originalConfigUuid),
      error,
      // E1 commits too, with state Failed (review item 9).
      failure: failureClass === 'commit-failed-permission' ? 'no_create_permission' : undefined,
    });
    if (result === 'committed') return true;
    if (result === 'not-committable') {
      // A copied or legacy macro: stay open with the neutral line.
      EventBus.$emit('save-failed-transient');
      return false;
    }
    if (result === 'local-copy-failed') {
      // Figma 03.09 P3a: ForgeGraphEditor.vue shows the persistent notice.
      EventBus.$emit('local-copy-failed');
      return false;
    }
    EventBus.$emit('publish-commit-failed', error);
    trackEvent('save_failed', 'view_submit_failed', 'error', viewSubmitFailedProps({
      error,
      newCustomContentId: String(diagram?.id ?? ''),
      writebackRequired: true,
      macroType: 'graph',
    }));
    return false;
  }

  // End journey on save
  if (getEditJourneyId()) {
    endEditJourney('saved');
  }

  // Capture derivation inputs now — window.diagram may move under the
  // deferred writeback below.
  const derivationInput = {
    sourceId,
    newId: id,
    originalCustomContentId,
    docSource: window.diagram?.source,
    recoveredFromOrphan: !!(window.diagram as any)?.recoveredFromOrphan,
    boundByDraftKey,
  };
  const configDraftKey: string | undefined = writesDraftKey ? ((diagram as any)?.draftKey || macroDraftKey) : undefined;

  setTimeout(async () => {
    const [inserting, configuring] = await Promise.all([isInserting(), isConfiguring()]);
    const { attemptRepair, attemptLegacyMigration, needsWriteback } = decideWriteback(
      deriveWritebackSignals({ ...derivationInput, inserting, configuring })
    );
    // Redirect starts now (view.submit / view.close below). Stop the clock.
    trackPublishCompleted({
      macro_type: 'graph',
      operation_mode: inserting ? 'create' : 'edit',
      content_id: String(id),
      custom_content_id: String(id),
    });
    // ADR-0013: Confluence now holds the content; any local copy this browser
    // kept for the macro is synced. Cleared now; its events are awaited
    // (bounded) before the commit below, which can destroy the iframe (#112).
    const copiesCleared = clearCopiesAfterPublish({
      cloudId: (forgeGlobal.forgeContext as any)?.cloudId,
      accountId: (forgeGlobal.forgeContext as any)?.accountId,
      contentId: String(id),
      draftKey: configDraftKey,
      macroType: 'graph',
    });
    // Clear the local draft now: view.submit / view.close can destroy the
    // iframe before 'saved' below is emitted. See forgeIndex.ts.
    EventBus.$emit('publish-committing', id);
    try {
      await Promise.all([
        copiesCleared,
        needsWriteback && boundByDraftKey
          ? trackBeforeCommit('diagram_draft_key_bound', {
              feature_area: 'macro',
              surface: 'editor',
              macro_type: 'graph',
              custom_content_id: String(id),
            })
          : undefined,
      ]);
      if (needsWriteback && !isValidCustomContentId(id)) {
        // conf-app#320 defense-in-depth: never write a garbage customContentId
        // into the macro config. saveToPlatform should have thrown already;
        // close without persisting the bad id rather than orphaning the macro.
        trackEvent('save_failed', 'writeback_skipped_invalid_id', 'error', {
          new_custom_content_id: String(id),
          macro_type: 'graph',
        });
        await (await getView()).close();
      } else if (needsWriteback) {
        await (await getView()).submit({config: {
          customContentId: id,
          updatedAt: new Date().toISOString(),
          [GRAPH_EDITOR_MODE_CONFIG_KEY]: getGraphEditorMode(),
          ...(configDraftKey && { draftKey: configDraftKey }),
          ...(originalConfigUuid && { uuid: originalConfigUuid }),
        }});
        if (attemptRepair && originalCustomContentId) {
          reportOrphanMacroRepaired(recoveryPageId, originalCustomContentId, id, 'graph');
        }
        if (attemptLegacyMigration && originalConfigUuid) {
          reportLegacyContentPropertyMacroRepaired('graph', originalConfigUuid, id, { pageId: recoveryPageId });
        }
      } else if (configuring) {
        // Normal re-save of an existing graph does not change customContentId,
        // so needsWriteback is false. Still submit so Diagram/Board chrome
        // persists on the macro config.
        await (await getView()).submit({config: {
          customContentId: id,
          updatedAt: new Date().toISOString(),
          [GRAPH_EDITOR_MODE_CONFIG_KEY]: getGraphEditorMode(),
          ...(configDraftKey && { draftKey: configDraftKey }),
          ...(originalConfigUuid && { uuid: originalConfigUuid }),
        }});
      } else {
        await (await getView()).close();
      }
      // Notify draft listeners (ForgeGraphEditor.vue subscribes to 'saved')
      // only after the macro state is durable. If submit throws below, the
      // local draft survives as a retry anchor.
      EventBus.$emit('saved', id);
    } catch (error) {
      console.error('view.submit/close failed after graph save', error);
      EventBus.$emit('publish-commit-failed', error);
      trackEvent('save_failed', 'view_submit_failed', 'error', viewSubmitFailedProps({
        error,
        newCustomContentId: id,
        writebackRequired: Boolean(needsWriteback),
        macroType: 'graph',
      }));
    }
  }, 500);
  // saveToPlatform succeeded and the redirect is queued — tell the caller to
  // hold the "Publishing…" overlay until the modal closes.
  return true;
}

async function initializeMacro() {
  const context = await initForgeContext();
  // Prime the release-3 flag now, so Publish never waits on it (review B2).
  void isLocalFirstSyncEnabled();

  // Snapshot the legacy guestParams.uuid (if any) so saveGraphAndExit can
  // forward it back through view.submit's replace-semantics.
  originalConfigUuid = context.extension?.config?.uuid;

  // Start journey tracking
  const macroUuid =
    forgeGlobal.forgeContext?.localId
    || context.extension?.config?.uuid
    || uuidv4();
  const isDialog = !!context.extension?.modal;
  const isMacroConfig = !!context.extension?.macro?.isConfiguring || !!context.extension?.macro?.isInserting;
  
  if (isDialog || isMacroConfig) {
    // Check if journey was passed from parent (for modals opened from viewer)
    const modalContext = context.extension?.modal;
    if (isDialog && modalContext?.journey_id) {
      continueEditJourney(modalContext.journey_id, macroUuid, modalContext.journey_start_time);
    } else {
      const source = isMacroConfig ? 'macro' : 'dialog';
      startEditJourney(macroUuid, source);
    }
  }
  
  // Ensure session is initialized
  getOrCreateSession();
  // See forge-graph-viewer: a pasted graph macro carries its id only in the
  // autoConvert link, so the editor must resolve it the same way or it opens
  // a new blank diagram instead of the linked one.
  // ADR-0013 5.4: a flagged macro (draftKey, no content id) opens the content
  // found by its draftKey on the host page; the next Publish here binds it.
  const configContentId = resolveEffectiveCustomContentId(context);
  const flaggedMacro = await resolveFlaggedMacroForContext(context);
  const customContentId = configContentId || flaggedMacro.foundId;
  boundByDraftKey = !configContentId && !!flaggedMacro.foundId;
  macroDraftKey = flaggedMacro.draftKey ?? (configContentId ? undefined : newDraftKey());
  macroIsFlagged = flaggedMacro.flagged;
  macroHasConfigDraftKey = !!flaggedMacro.draftKey;
  // The journey started before this resolved, so tell it what kind of session
  // it is now that we know. Drives macro_authoring_ended's operation_mode.
  setEditJourneyMeta({
    macroType: 'graph',
    operationMode: customContentId ? 'edit' : 'create',
  });
  originalCustomContentId = configContentId;
  recoveryPageId = context.extension?.content?.id;

  // ZEN-1170 Defect 1: storageUuid is the Connect-era macro identity (the key
  // used when legacy content properties were written). NOT the same as
  // forgeGlobal.localId, which is Forge's journey id and never appeared in
  // legacy content-property keys. Conflating the two would query the wrong
  // key, miss the real legacy body, and (after save) overwrite it with
  // EMPTY_GRAPH.
  const storageUuid: string | undefined = context.extension?.config?.uuid;

  let doc: Diagram | undefined;
  let legacyLoadBlocked = false;
  let ccLoadError: Diagram['loadError'] = undefined;
  if (customContentId) {
    const loaded = await globals.apWrapper.loadCustomContentWithOrphanRecovery(recoveryPageId, customContentId);
    doc = loaded.customContent?.value;
    loadedBaseVersion = loaded.customContent?.version?.number;
    if (loaded.recoveredFromOrphanId && doc) {
      doc.recoveredFromOrphan = true;
      doc.recoveredFromOrphanId = loaded.recoveredFromOrphanId;
      reportOrphanObserved(recoveryPageId, customContentId, 'graph', loaded.probeResult, {
        recoveryUsed: true,
        recoveredId: loaded.customContent?.id != null ? String(loaded.customContent.id) : undefined,
        directFetch: loaded,
      });
    } else if (!doc) {
      reportOrphanObserved(recoveryPageId, customContentId, 'graph', loaded.probeResult, { recoveryUsed: false, directFetch: loaded });
      ccLoadError = mapCustomContentLoadError(loaded) ?? undefined;
    }
  }

  // ZEN-1170 Defect 1: try the legacy content-property fallback whenever the
  // custom-content path didn't yield a doc AND a legacy storageUuid exists.
  // Covers BOTH (a) macros with no customContentId (pure legacy), and (b)
  // mixed-state macros (stale customContentId 404s but legacy uuid still
  // points to a real body). On non-404 failure or unexpected value shape,
  // set the sentinel so the persistence layer refuses to save (which would
  // otherwise destructively replace the legacy body with EMPTY_GRAPH).
  if (!doc && storageUuid) {
    const result = await globals.apWrapper.getContentPropertyV2(
      `zenuml-graph-macro-${storageUuid}-body`,
    );
    if (result.status === 'ok') {
      const value = result.property.value;
      if (value && typeof value === 'object') {
        // See forge-graph-viewer.ts: reuse Defect 2b's recoveredFromOrphan
        // flag for UI gating; leave `id` undefined so save creates a fresh
        // CC. The save handler in saveGraphAndExit extends the existing
        // writeback trigger to fire for this no-original-customContentId
        // case (see attemptLegacyMigration below).
        // Legacy V1 storage compressed graphXml + set compressed: true.
        // Decompress here so downstream consumers (Vue mount, save path,
        // attachment writer) all see plain XML uniformly.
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
        reportLegacyContentPropertyRestored('editor', 'graph', storageUuid, { pageId: recoveryPageId });
      } else if (typeof value === 'string') {
        legacyLoadBlocked = true;
        reportLegacyContentPropertyValueUnexpected('editor', 'graph', storageUuid, 'string');
      } else {
        legacyLoadBlocked = true;
        reportLegacyContentPropertyValueUnexpected('editor', 'graph', storageUuid, value == null ? 'null' : 'other');
      }
    } else if (result.status === 'forbidden') {
      legacyLoadBlocked = true;
      reportLegacyContentPropertyLoadFailed('editor', 'graph', storageUuid, 'forbidden', { pageId: recoveryPageId });
    } else if (result.status === 'page_not_found') {
      // The PAGE itself wasn't reachable — we don't actually know whether
      // the key exists. Fail closed: never let the editor mount a fresh
      // placeholder and save over a legacy body we couldn't probe.
      legacyLoadBlocked = true;
      reportLegacyContentPropertyLoadFailed('editor', 'graph', storageUuid, 'http', { pageId: recoveryPageId, httpStatus: 404 });
    } else if (result.status === 'error') {
      legacyLoadBlocked = true;
      reportLegacyContentPropertyLoadFailed('editor', 'graph', storageUuid, result.reason, { pageId: recoveryPageId, httpStatus: result.httpStatus });
    }
    // status === 'not_found' (200 + empty results) falls through to the
    // EMPTY_GRAPH branch below as a legitimate "no legacy data, start
    // fresh" case — the page was reachable and we confirmed no key.
  }

  // ZEN-1170 Defect 1 sibling (PR #139): cross-page-paste recovery via
  // uuid → CC title. The content-property step above only checks THIS
  // page; a Connect-era macro copy-pasted to a new page has no property
  // here — its body survives only as a CustomContent on the SOURCE page,
  // titled with the uuid. Without this fallback the editor would mount
  // EMPTY_GRAPH and the user's first save would silently wipe out the
  // recovered diagram the viewer is still showing (PR #139 viewer step 3).
  if (!doc && storageUuid) {
    const recovered = await globals.apWrapper.findLegacyCustomContentByUuid(storageUuid);
    if (recovered?.value) {
      doc = recovered.value;
      doc.recoveredFromOrphan = true;
      // Step 2 may have set legacyLoadBlocked if its property check was
      // indeterminate (403/page-not-found/parse-error). Clear it: step 3
      // found a real CC on a different storage layer — saving creates a
      // new CC, it cannot overwrite the content property we couldn't read.
      legacyLoadBlocked = false;
      reportLegacyCustomContentByUuidRestored(storageUuid, 'editor', 'graph', recovered.id, doc.isCopy, recoveryPageId);
    }
  }

  // ADR-0013: a flagged macro not found on the page reopens on the author's
  // own local copy (this account only).
  if (!doc && flaggedMacro.flagged && !flaggedMacro.foundId) {
    const own = findOwnLocalCopy(context, localCopyTargets(undefined, flaggedMacro.draftKey));
    if (own) doc = { ...(own.copy.body as Diagram), title: own.copy.title || own.copy.body.title, isNew: false } as Diagram;
  }

  // Figma 01.05: a saved diagram that could not be loaded (and no recovery
  // above found it) opens as "not loaded": the warning shows, DrawIO gets no
  // Publish, and saveToPlatform refuses. It is never a new diagram — saving
  // one used to create fresh content and repoint the macro at it.
  if (!doc) {
    doc = {
      diagramType: DiagramType.Graph,
      graphXml: EMPTY_GRAPH,
      isNew: !legacyLoadBlocked && !ccLoadError,
      legacyLoadBlocked: legacyLoadBlocked || undefined,
      loadError: ccLoadError,
    } as Diagram;
  }

  // The byline's "Draw one like this": open on the example it showed.
  if (doc.isNew) doc = applyBylineExample(doc, DiagramType.Graph, context, !!customContentId);

  // ADR-0013 5.2: a diagram with no content yet carries the draftKey into the
  // body of its create.
  if (!doc.id && macroDraftKey && !doc.draftKey) doc.draftKey = macroDraftKey;
  // The author's own unsynced edit (nobody published meanwhile), or, on a
  // conflict, the restore banner offers it.
  if (!doc.loadError) {
    const seed = seedEditorDocFromLocalCopy({
      context,
      doc,
      contentId: customContentId,
      draftKey: macroDraftKey,
      loadedVersion: loadedBaseVersion,
    });
    doc = seed.doc as Diagram;
    if (seed.seeded === 'conflict' && seed.copy && customContentId) {
      // ForgeGraphEditor keys drafts per surface: edit:<id>:<diagram|board>.
      const mode = normalizeGraphEditorMode((seed.copy.body as any)?.graphEditorMode);
      offerLocalCopyThroughRestoreBanner(`edit:${customContentId}:${mode}`, (context as any)?.cloudId, seed.copy);
    }
  }

  store.state.diagram = doc ?? NULL_DIAGRAM;
  window.diagram = doc ?? NULL_DIAGRAM;

  let graphXml = doc?.graphXml;
  if (doc?.compressed) {
    trackEvent('compressed_field_editor', 'load', 'warning');
    if (!graphXml?.startsWith('<mxGraphModel')) {
      graphXml = decompress(doc.graphXml);
      trackEvent('compressed_content_editor', 'load', 'warning');
    }
  }

  if (graphXml) {
    // @ts-ignore
    window.graphXml = graphXml;
  }
  // Resolve the surface the SAME way the viewer, the embed host and the export
  // snapshot do: the body first, macro config only as the fallback.
  //
  // Config alone is wrong here because it goes stale. writebackGate.ts gates the
  // whole writeback behind `inserting || configuring`, and the in-viewer Edit
  // modal — the Edit button on the page, the common way to reopen a macro — has
  // both false, so saveGraphAndExit ends at `view.close()` and never submits a
  // config. (It cannot: view.submit throws "this resource's view is not
  // submittable" on that surface, which is why the gate exists.) The config
  // therefore records the mode from the last insert/configure publish and never
  // moves again, while every later publish updates the body.
  //
  // Reported 2026-08-26: opening a Board macro gave the Diagram editor. Observed
  // on production the same day in the mirror direction — a macro whose viewer
  // rendered the Diagram document opened its editor in Board, because config
  // still held `board` from the first publish.
  const graphEditorMode = resolveGraphEditorMode(
    doc,
    context.extension?.config?.[GRAPH_EDITOR_MODE_CONFIG_KEY],
  );
  setGraphEditorMode(graphEditorMode);

  const contentProps = {
    graphXml,
    boardGraphXml: doc?.boardGraphXml,
    saveGraphAndExit,
    doc,
    customContentId,
    graphEditorMode,
    loadedVersion: loadedBaseVersion,
  };
  // ADR-0013 batch 1: every draft written from here records its base version.
  setDraftBaseVersion(loadedBaseVersion);
  const paywalled = await tryPageEditorPaywall({
    doc: doc ?? NULL_DIAGRAM,
    content: ForgeGraphEditor,
    contentProps,
    macroKind: 'graph',
    customContentId,
  });
  if (!paywalled) {
    mountRoot(doc ?? NULL_DIAGRAM, ForgeGraphEditor, contentProps);
  }

  // conf-app: MacroUtil.isCreateNew() reads only extension.config.customContentId
  // (ApWrapper2.getMacroData), so an existing macro opened from the modal
  // surface reported as a CREATE. Measured 2026-08-06..09-04: 58 graph and 37
  // openapi "creates" ended in macro_save_succeeded, versus 1 for the DSL
  // editor, which has always used the fuller resolver below.
  const isNew = !customContentId;
  markEditorAuthoringStarted();
  trackAnalyticsEvent(isNew ? 'macro_create_started' : 'macro_edit_started', {
    feature_area: 'macro',
    surface: 'editor',
    macro_type: 'graph',
    entry_point: isNew ? 'page_editor' : 'macro_toolbar',
    ...(isNew && getCreationFlowProps()),
  });
}

export default initializeMacro();
