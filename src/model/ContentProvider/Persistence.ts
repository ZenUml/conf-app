import { captureMacroDashboardEvent } from '@/utils/analytics/captureMacroDashboardEvent';
import {Diagram, DiagramType} from "@/model/Diagram/Diagram";
import { trackAnalyticsEvent } from "@/utils/analytics/trackAnalyticsEvent";
import type { MacroTypeValue } from "@/utils/analytics/catalog";
import ApWrapper2 from "@/model/ApWrapper2";
import { markCsatPending } from "@/utils/csat";
import { armTeamShareIfEligible } from "@/utils/teamShare";
import { syncCustomContent } from "@/services/CustomContent";
import globals from '@/model/globals';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { getCreationFlowProps } from '@/utils/analytics/creationFlow';
import { reportSaveRefusedLegacyLoadBlocked } from '@/utils/legacyContentPropertyTelemetry';
import { markRecentMacroActivity } from '@/utils/paywall/warningBanner';
import { isValidCustomContentId } from '@/utils/customContentId';
import { buildSnapshot, uploadSnapshot, snapshotAttachmentName, snapshotSkipReason, snapshotFailureDetail, snapshotWriter, trackSnapshotSkip } from '@/model/SnapshotAttachment';
import type { AttachmentWriteProgress } from '@/model/Attachment';
import { getEditorMutationSummary } from '@/utils/analytics/editorMutationTelemetry';
import type { PublishReview } from '@/utils/analytics/types';
import { markEditorSaved } from '@/utils/analytics/editorCloseOutcome';
import { recordPublishStep } from '@/utils/analytics/publishTiming';
import { toMacroType } from '@/utils/byline/pageDiagrams';
import { activateEditRecoveryAfterSave } from '@/utils/paywall/editRecoveryActivation';
import { isFirstSave } from './saveMode';

// ZEN-1170 Defect 1: thrown by saveToPlatform when the loaded doc carries
// the legacyLoadBlocked sentinel. Editor save handlers should catch this
// and surface a non-destructive UI affordance rather than re-throwing.
export class LegacyLoadBlockedSaveError extends Error {
  constructor(message = 'Save refused: legacy content failed to load.') {
    super(message);
    this.name = 'LegacyLoadBlockedSaveError';
  }
}

// Figma 01.05: thrown by saveToPlatform when the editor opened an existing
// macro whose saved diagram could not be loaded (doc.loadError). The editor
// already turns Publish off; this is the safety boundary, so no save path can
// replace the saved diagram with the empty one on screen.
export class LoadFailedSaveError extends Error {
  constructor(message = 'Save refused: the saved diagram could not be loaded.') {
    super(message);
    this.name = 'LoadFailedSaveError';
  }
}

// conf-app#320: thrown by saveToPlatform when the persistence layer returned no
// usable customContentId. Editor save handlers catch it via their generic
// catch (toast + keep the editor open for retry); the autosave path swallows it.
export class InvalidSavedContentIdError extends Error {
  constructor(message = 'Save failed: persistence returned no usable customContentId.') {
    super(message);
    this.name = 'InvalidSavedContentIdError';
  }
}

/**
 * Diagram source snapshot attachment (docs/superpowers/plans/
 * 2026-07-18-diagram-source-snapshot-attachments.md, Task 3): a per-page
 * JSON snapshot, written at THIS save (write permission on the current
 * page is guaranteed here) alongside the existing PNG backup. Snapshot
 * failures must never fail the save — every step below is wrapped.
 *
 * Publish timing (snapshot_ms): the page-id lookup plus the upload. Set only
 * once the upload is reached, so a save that took no snapshot reports none.
 */
async function backUpSnapshot(
  diagram: Diagram,
  savedId: string,
  version: number | undefined,
  apWrapper: ApWrapper2,
): Promise<void> {
  const macroType = toMacroType(diagram.diagramType) as MacroTypeValue;
  let snapshotStartedAt: number | undefined;
  const snapshotProgress: AttachmentWriteProgress = {};
  try {
    const snapshot = buildSnapshot(diagram, savedId, version);
    if (snapshot) {
      const startedAt = performance.now();
      const pageId = await apWrapper._getCurrentPageId();
      if (pageId) {
        snapshotStartedAt = startedAt;
        await uploadSnapshot(pageId, snapshot, snapshotProgress);
        trackAnalyticsEvent('snapshot_created', {
          feature_area: 'macro',
          surface: 'editor',
          macro_type: macroType,
          snapshot_trigger: 'save',
          custom_content_id: savedId,
          attachment_name: snapshotAttachmentName(savedId),
          snapshot_writer: snapshotWriter(snapshotProgress),
        });
      }
    }
  } catch (e) {
    // #398 (remaining site): extract the Confluence exception class BEFORE
    // truncating to 200 chars — the raw v1 error envelope alone is ~180
    // chars, so a plain substring here (the original defect) cut every
    // reason off mid-sentence inside the wrapper. SnapshotAttachment.ts's
    // maybeBackfillSnapshot path already fixed this; reuse its extractor
    // rather than re-deriving the parse here.
    const { failure_reason, confluence_error_class } = snapshotFailureDetail(e);
    // Two expected outcomes are skips, not failures:
    // - 404: the page is not published yet (draft); the save-path/backfill
    //   self-heals after publish.
    // - 401/403: the editor and then the app (the rerun of a denied editor
    //   write) have no attachment permission on this page (page
    //   restriction or space setting). Production reason: "PermissionException:
    //   User not permitted to create attachments for content" (#1130). This is
    //   a site setting, the same no_write_permission the viewer backfill skips.
    //   Only a Confluence PermissionException proves that denial: the backend
    //   also answers 401 when the Forge system token or context is missing,
    //   and 403 when the user read check failed (even on an upstream 5xx).
    //   Those carry no PermissionException and stay failures.
    // Anything else (5xx, transport, unexpected) stays snapshot_create_failed.
    const statusReason = snapshotSkipReason(e);
    const skipReason =
      statusReason === 'no_write_permission' && confluence_error_class !== 'PermissionException'
        ? undefined
        : statusReason;
    if (skipReason) {
      trackSnapshotSkip(snapshotProgress, {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: macroType,
        snapshot_trigger: 'save',
        custom_content_id: savedId,
        attachment_name: snapshotAttachmentName(savedId),
        snapshot_skip_reason: skipReason,
        failure_reason,
        confluence_error_class,
        snapshot_writer: snapshotWriter(snapshotProgress),
      });
    } else {
      trackAnalyticsEvent('snapshot_create_failed', {
        feature_area: 'macro',
        surface: 'editor',
        macro_type: macroType,
        snapshot_trigger: 'save',
        custom_content_id: savedId,
        attachment_name: snapshotAttachmentName(savedId),
        snapshot_recovery_outcome: snapshotProgress.sameNameRecoveryOutcome,
        lookup_http_status: snapshotProgress.lookupHttpStatus,
        failure_reason,
        confluence_error_class,
        snapshot_writer: snapshotWriter(snapshotProgress),
      });
    }
  } finally {
    // Failures count too: a slow failed upload is still time the user waited.
    if (snapshotStartedAt !== undefined) recordPublishStep('snapshot_ms', snapshotStartedAt);
  }
}

async function backUpToMirror(customContent: Parameters<typeof syncCustomContent>[0], diagramType: DiagramType, macroUuid: string): Promise<void> {
  const startedAt = performance.now();
  await syncCustomContent(customContent, diagramType, macroUuid);
  recordPublishStep('mirror_sync_ms', startedAt);
}

/** `backUpImage` writes the editor's PNG backup; it must not reject. */
export async function saveToPlatform(diagram: Diagram, apWrapper: ApWrapper2 = globals.apWrapper, review?: PublishReview, backUpImage?: (savedId: string) => Promise<void>): Promise<string> {
  // ZEN-1170 Defect 1: refuse to save when the editor was mounted with a
  // failed legacy-content-property load. Saving would create fresh custom
  // content and (via writeback) repoint the macro XML, hiding the legacy
  // body behind a new id. The UI affordance is informational only — this
  // is the actual safety boundary.
  if (diagram.legacyLoadBlocked) {
    reportSaveRefusedLegacyLoadBlocked(String(diagram.diagramType), diagram.source);
    throw new LegacyLoadBlockedSaveError();
  }
  if (diagram.loadError) {
    throw new LoadFailedSaveError();
  }

  // Publish/save latency: start the clock at the top of the real save work so
  // save_duration_ms reflects the full user-perceived publish (custom-content
  // save round-trip + getMacroData). Read once, just before emitting the
  // success event, so the post-event syncCustomContent (D1 mirror) is excluded.
  const saveStartedAt = performance.now();

  console.log('Saving diagram to platform content provider', diagram);
  // Update in place only for an existing custom-content diagram. A page copy
  // (isCopy) keeps the SOURCE id but must create a fresh record, never
  // overwrite the original.
  const existingContentId = diagram.source === 'custom-content' && !diagram.isCopy ? diagram.id : undefined;
  const customContent = existingContentId
    ? await apWrapper.saveCustomContentV2(existingContentId, diagram)
    : await apWrapper.createCustomContentV2(diagram);

  // conf-app#320 boundary invariant: never treat a save as successful without a
  // usable id. createCustomContentV2/updateCustomContentV2 now throw on an
  // id-less response, so this normally can't trip — but the success analytics
  // and the caller's macro-config writeback below both depend on a real id, so
  // fail closed here rather than emit an optimistic macro_create_succeeded and
  // return String(undefined) === "undefined" for the config.
  if (!isValidCustomContentId(customContent?.id)) {
    throw new InvalidSavedContentIdError();
  }
  const savedId = String(customContent.id);

  const macroData = await apWrapper.getMacroData();

  // Identity for the D1 CustomContent mirror's macroUuid column. localId is
  // the Forge runtime's stable per-macro id (same value Mixpanel uses as
  // macro_uuid); legacy guestParams.uuid is the Connect-era breadcrumb,
  // kept as a fallback so long-lived macros stay stitched.
  const macroUuid =
    forgeGlobal.forgeContext?.localId
    || macroData?.uuid
    || '';

  const isNew = isFirstSave(diagram);

  // Analytics: embed editor handles its own tracking
  if (diagram.diagramType !== DiagramType.Embed) {
    const macroType = toMacroType(diagram.diagramType) as MacroTypeValue;

    // Always identify analytics by the actually-saved customContent.id, not by
    // whatever the Forge context currently advertises: for first save the context
    // hasn't been refreshed yet, and for copies the context still points at the
    // source customContent (ApWrapper2.getCustomContentByIdV2 sets diagram.isCopy
    // but keeps diagram.id = source id, so the save creates a fresh record with
    // a different id). Without this override, central enrichment would join save
    // events to the wrong customContent.
    const savedIdProps = {
      content_id: savedId,
      custom_content_id: savedId,
      attachment_name: `zenuml-${savedId}.png`,
    };

    const save_duration_ms = Math.round(performance.now() - saveStartedAt);

    // The save is durable: a host close from here on is not a cancellation.
    // Marked here, not on the EventBus 'saved' signal, because every editor
    // emits that only after view.submit() resolves — by then view.onClose
    // may already have fired.
    markEditorSaved();

    // An attempted update can fork or recreate the custom content and return a new ID.
    captureMacroDashboardEvent(savedId === existingContentId ? "macro_save_succeeded" : "macro_create_succeeded");
    if (isNew) {
      trackAnalyticsEvent("macro_create_succeeded", {
        feature_area: "macro",
        surface: "editor",
        macro_type: macroType,
        operation_mode: "create",
        save_duration_ms,
        ...getCreationFlowProps(),
        ...savedIdProps,
      });
    } else {
      trackAnalyticsEvent("macro_save_succeeded", {
        feature_area: "macro",
        surface: "editor",
        macro_type: macroType,
        operation_mode: "edit",
        save_duration_ms,
        ...getEditorMutationSummary(),
        ...review,
        ...savedIdProps,
      });
    }
    markRecentMacroActivity(isNew ? 'create' : 'edit');
    // A first create on a small site arms the "share it with your team" strip
    // INSTEAD of the CSAT survey for this save: one banner slot, and the share
    // moment is the one that does not come back. Any other save keeps CSAT.
    // armTeamShareIfEligible never throws and is bounded by its own timeout.
    let teamShareArmed = false;
    if (isNew) {
      try {
        teamShareArmed = await armTeamShareIfEligible({
          contentId: savedId,
          diagramTitle: diagram.title,
          apWrapper,
        });
      } catch {
        teamShareArmed = false;
      }
    }
    if (!teamShareArmed) markCsatPending();
  }

  // NOTE: macro-metrics reporting is NOT done here. Saving submits/closes the
  // editor, tearing down the iframe and killing any in-flight enumeration
  // (which for a large space takes ~10s). It runs at editor-open instead
  // (forgeIndex), where the editing session gives it time to complete.
  //
  // The backup copies need only the saved id and version, never each other, so
  // they run together. None of them fails the save.
  await Promise.all([
    backUpSnapshot(diagram, savedId, customContent.version?.number, apWrapper),
    backUpToMirror(customContent, diagram.diagramType, macroUuid),
    backUpImage?.(savedId),
  ]);

  // First successful save after an edit request starts the 7-day edit grant. Bounded and
  // swallowed inside: it must never fail or noticeably delay a save that already succeeded.
  try { await activateEditRecoveryAfterSave(); } catch { /* never fails a save */ }

  return savedId;
}
