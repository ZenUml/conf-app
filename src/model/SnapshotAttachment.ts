// Diagram source snapshot attachments — the DrawIO-verified resilience model
// (docs/superpowers/plans/2026-07-18-diagram-source-snapshot-attachments.md).
//
// Writes a small per-page JSON attachment (`zenuml-<ccId>.json`, sibling of
// the existing `zenuml-<ccId>.png` backup) at macro save (Task 3) and, as a
// backfill, from `maybeBackfillSnapshot` below (Task 4 + the view-time
// generalization documented on that function) — an editor-preview render of
// a cross-page alias, or ANY macro viewed (page-view or fullscreen), since a
// macro created on a brand-new page never gets a save-time snapshot (the
// page isn't published yet — same benign 404 the PNG backup already
// recovers from) and by view time the page IS published. The viewer
// read-side fallback (Task 5/6, READ workstream) consumes `fetchSnapshot` +
// `snapshotToDiagram` from this same module.
//
// Global constraints (see plan): scope is DiagramType.Sequence/Mermaid/PlantUml
// ONLY (Graph already embeds its XML in the PNG — #140; Embed/OpenApi/AsyncApi
// are YAGNI). The attachment name is derived ONLY from the macro's existing
// customContentId — never persisted anywhere else. Every operation here must
// degrade silently: a snapshot failure must never fail a save or a render.

import { Diagram, DiagramType } from '@/model/Diagram/Diagram';
import { getCodeFromDiagram } from '@/model/Diagram/DiagramTypeConfig';
import { isValidCustomContentId } from '@/utils/customContentId';
import global from '@/model/globals';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import type { MacroTypeValue } from '@/utils/analytics/catalog';
import { toMacroType } from '@/utils/byline/pageDiagrams';
import { callRemote } from '@/utils/requestUtil';
import {
  buildAttachmentBasePath,
  DraftPageError,
  extractConfluenceMessage,
  parseConfluenceErrorClass,
  parseUploadResult,
  postAttachmentAsUser,
  type UploadTarget,
} from '@/model/Attachment';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { canEditPage } from '@/features/titleDraft/canEdit';
import { isSnapshotWriteDenied, markSnapshotWriteDenied } from '@/utils/snapshot/denialMemo';

const SNAPSHOT_TYPES: ReadonlyArray<DiagramType> = [
  DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml, DiagramType.Markdown,
];

export interface DiagramSnapshotV1 {
  version: 1;
  ccId: string;
  ccVersion?: number;
  diagramType: string; // DiagramType enum value
  title?: string;
  dsl: string;         // getCodeFromDiagram output
  snapshotAt: string;  // ISO timestamp
}

/**
 * `zenuml-<ccId>.json` — undefined for any ccId that fails the same
 * writeback-corruption guard the PNG path uses (Attachment.ts:688), so a
 * poisoned "undefined"/"null"/empty id can never collide across macros.
 */
export function snapshotAttachmentName(ccId: string): string | undefined {
  if (!isValidCustomContentId(ccId)) return undefined;
  return `zenuml-${ccId}.json`;
}

/**
 * Build the v1 snapshot payload for a diagram, or undefined when the
 * snapshot should not be written at all: an invalid ccId, an out-of-scope
 * diagram type (Graph/Embed/OpenApi/AsyncApi), or empty DSL content (nothing
 * worth snapshotting).
 */
export function buildSnapshot(diagram: Diagram, ccId: string, ccVersion?: number): DiagramSnapshotV1 | undefined {
  if (!isValidCustomContentId(ccId)) return undefined;
  if (!SNAPSHOT_TYPES.includes(diagram.diagramType)) return undefined;
  const dsl = getCodeFromDiagram(diagram, diagram.diagramType);
  if (!dsl) return undefined;
  return {
    version: 1,
    ccId,
    ccVersion,
    diagramType: String(diagram.diagramType),
    title: diagram.title,
    dsl,
    snapshotAt: new Date().toISOString(),
  };
}

/**
 * Base64-encode the JSON snapshot body for the `dataBase64` wire field. Uses
 * Blob+FileReader (not a bare `btoa`) so multi-byte diagram content (UTF-8
 * titles/labels) round-trips correctly — the same problem Attachment.ts's
 * `blobToBase64` solves for the PNG payload; kept local here rather than
 * imported to avoid statically pulling Attachment.ts's html-to-image/md5
 * dependencies into every bundle that touches snapshots.
 */
function jsonToBase64(snapshot: DiagramSnapshotV1): Promise<string> {
  return new Promise((resolve, reject) => {
    const blob = new Blob([JSON.stringify(snapshot)], { type: 'application/json' });
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const comma = dataUrl.indexOf(',');
      resolve(comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl);
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Upload (create-or-replace) the snapshot as a page attachment.
 *
 * A viewer who can edit the page writes as themselves, through the same
 * `requestConfluence` POST the PNG backup uses (Attachment.ts). Anyone else
 * writes through the app-authenticated `/forge-upload-attachment` backend. A
 * page whose edit restriction leaves out the app denies the app's write with
 * 403 PermissionException while its editors can still attach (lite-stg
 * 2026-12-10: same view, user PNG POST 200, app snapshot POST 403), so writing
 * as the app alone left those pages, and copies of them, without a snapshot.
 *
 * Throws on any failure — every caller wraps this so a snapshot write never
 * fails the surrounding save/render.
 */
export async function uploadSnapshot(pageId: string, snapshot: DiagramSnapshotV1): Promise<void> {
  const name = snapshotAttachmentName(snapshot.ccId);
  if (!name) throw new Error('invalid ccId for snapshot');

  // Resolve whether a same-named attachment already exists, mirroring how
  // createAttachmentIfContentChanged builds its UploadTarget: existing ->
  // its id + version+1; none -> no id, version 1.
  let attachmentId: string | undefined;
  let versionNumber = 1;
  try {
    const existing = await global.apWrapper.getAttachmentsV2(pageId, { filename: name });
    const found = existing?.[0] as any;
    if (found?.id) {
      attachmentId = String(found.id);
      versionNumber = (found.version?.number ?? 0) + 1;
    }
  } catch {
    // Existence lookup failed — fall through to a create (version 1). Worst
    // case the create is rejected for a duplicate name and the caller records
    // snapshot_create_failed; never block the save.
  }

  // The backend stores this as the attachment comment for change detection —
  // deterministic from ccVersion (never Date.now()/random) so re-uploads of
  // the same version are idempotent and inspectable.
  const hash = `snapshot-v1-cc${snapshot.ccVersion ?? 0}`;

  const accountId = forgeGlobal.forgeContext?.accountId;
  if (accountId && await canEditPage(pageId, accountId)) {
    const base = buildAttachmentBasePath(pageId);
    const target: UploadTarget = attachmentId
      ? { isUpdate: true, attachmentId, versionNumber, uri: `${base}/${attachmentId}/data` }
      : { isUpdate: false, versionNumber, uri: base };
    const file = new File([JSON.stringify(snapshot)], name, { type: 'application/json' });
    parseUploadResult(await postAttachmentAsUser(target.uri, hash, file), target, hash);
    return;
  }

  const dataBase64 = await jsonToBase64(snapshot);

  let raw: unknown;
  try {
    raw = await callRemote('/forge-upload-attachment', 'POST', {
      pageId,
      ...(attachmentId ? { attachmentId } : {}),
      attachmentName: name,
      hash,
      versionNumber,
      dataBase64,
      contentType: 'application/json',
    });
  } catch (e) {
    // callRemote throws a RemoteCallError on a non-2xx transport response
    // (e.g. the function itself 500'd); normalise so the failure is labelled
    // consistently, same as Attachment.ts's uploadAttachmentViaApp. The cause
    // keeps its status for snapshotSkipReason.
    throw new Error(`snapshot upload transport error: ${(e as Error)?.message ?? e}`, { cause: e });
  }
  const result: any = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (!result?.ok) {
    const status = typeof result?.status === 'number' ? result.status : 0;
    // Attach the HTTP status so callers can classify an expected best-effort
    // skip (401/403 no write permission, 404 draft page) apart from a genuine
    // failure (5xx / transport) without re-parsing the message string.
    const err = new Error(
      `snapshot upload HTTP ${status}: ${String(result?.body ?? 'backend upload failed')}`,
    ) as Error & { status?: number };
    err.status = status;
    throw err;
  }
}

/**
 * Classify a caught snapshot-upload error into an EXPECTED, by-design skip vs a
 * genuine failure. The snapshot write is best-effort and must degrade silently
 * (see the module header), so the two normal outcomes below should not pollute
 * the `snapshot_create_failed` error signal:
 *
 * - `no_write_permission` (401/403): the upload was denied — typically
 *   a read-only viewer with no attachment-write permission. This is the
 *   #211/#162 "viewer-triggered uploads are unreliable" case the original plan
 *   avoided by writing only from permission-guaranteed surfaces.
 * - `page_not_published` (404, or the draft answer a user write gets as a
 *   200-wrapped 404): the host page is an unpublished draft, so there
 *   is nothing to attach to yet; the save-path/backfill self-heals after
 *   publish (same benign 404 the PNG backup recovers from).
 *
 * Returns `undefined` for anything else (5xx, transport error, unexpected) —
 * those remain genuine `snapshot_create_failed` failures. Reads the `.status`
 * `uploadSnapshot` sets on a backend answer, or the status of the
 * RemoteCallError it wraps as `cause` on a transport answer.
 */
/**
 * Build the analytics failure fields for a snapshot write error (#398).
 *
 * `failure_reason` used to be `String(e.message).substring(0, 200)`. The
 * Confluence v1 error envelope is ~180 chars, so the wrapper consumed the whole
 * budget and every recorded reason ended mid-sentence inside it
 * ("...api.PermissionException: Us"). PR #395/#396 fixed exactly this on the
 * attachment paths; reuse their extractor here rather than duplicating it —
 * both live in `src/`, so unlike the `functions/` side this is a real import.
 */
/**
 * `confluence_error_class` is ALWAYS returned, using the explicit `'none'`
 * sentinel when the envelope carries no parseable class — it is never omitted.
 *
 * An absent property and an unparseable class are indistinguishable in a
 * Mixpanel query, which is the exact ambiguity #398 was filed about, and the
 * reason #435 chose `macro_type: 'none'` over omission. Omission also cannot be
 * told apart from "this event predates the change". Callers therefore spread
 * the field unconditionally; do not reintroduce a `? {...} : {}` guard.
 */
export const NO_CONFLUENCE_ERROR_CLASS = 'none';

export function snapshotFailureDetail(e: unknown): {
  failure_reason: string;
  confluence_error_class: string;
} {
  const raw = String(e instanceof Error ? e.message : e);
  const detail = extractConfluenceMessage(raw);
  return {
    failure_reason: detail.substring(0, 200),
    confluence_error_class: parseConfluenceErrorClass(detail) || NO_CONFLUENCE_ERROR_CLASS,
  };
}

export function snapshotSkipReason(
  e: unknown,
): 'no_write_permission' | 'page_not_published' | undefined {
  const err = e as { status?: number; cause?: { status?: number } } | undefined;
  const status = err?.status ?? err?.cause?.status;
  if (status === 401 || status === 403) return 'no_write_permission';
  if (status === 404 || e instanceof DraftPageError) return 'page_not_published';
  return undefined;
}


/**
 * Fetch and parse the host page's snapshot attachment for a given ccId.
 * Never throws — any failure (no attachment, HTTP error, malformed/non-v1
 * body) resolves to undefined so callers can treat "no snapshot" and
 * "snapshot fetch failed" identically.
 */
export async function fetchSnapshot(pageId: string, ccId: string): Promise<DiagramSnapshotV1 | undefined> {
  try {
    const name = snapshotAttachmentName(ccId);
    if (!name) return undefined;
    const attachments = await global.apWrapper.getAttachmentsV2(pageId, { filename: name });
    const download = (attachments?.[0] as any)?._links?.download;
    if (!download) return undefined;
    const { requestConfluence } = await import('@forge/bridge');
    const res = await requestConfluence(`/wiki${download}`);
    if (!res.ok) return undefined;
    const parsed = JSON.parse(await res.text());
    if (parsed?.version !== 1 || !parsed?.dsl || !parsed?.diagramType) return undefined;
    return parsed as DiagramSnapshotV1;
  } catch {
    return undefined;
  }
}

/**
 * Backfill (fire-and-forget) called from forgeIndex.ts right after a custom
 * content load resolves. `isDisplayMode` (ApWrapper2.isDisplayMode(): true
 * for plain page-view AND fullscreen, false only for the editor/config modal)
 * discriminates two distinct policies that share everything else — the
 * freshness check, the upload, and the never-throws analytics:
 *
 * - Editor surface (Task 4, unchanged): only CROSS-PAGE aliases (the CC's
 *   `pageId` differs from the current host page) get a host-page-local
 *   snapshot here. A same-page macro already gets one at save time
 *   (Persistence.ts) on every save after its first successful one, so an
 *   editor-preview render of a same-page macro must not re-upload — write
 *   permission is guaranteed on this surface, but there's nothing new to
 *   capture.
 * - Viewer surface (new — the new-page recovery case): backfill for ANY
 *   macro, same-page included. A macro created on a brand-new page is saved
 *   BEFORE the page is published, so the save-time attachment write 404s
 *   (see Attachment.ts's "A 404 on the attachment POST means the parent page
 *   is not (yet)" — the same benign condition the PNG backup already
 *   recovers from). The page IS published by the time it's viewed, and
 *   uploadSnapshot's write goes through the app-authenticated backend
 *   (`/forge-upload-attachment`, PR #353) rather than the user's own
 *   Confluence permissions, so a plain viewer (no edit permission) can still
 *   trigger this safely.
 *
 * Either branch skips entirely when a snapshot already exists at least as
 * fresh as the current CC version.
 *
 * Viewer surface only, additionally: skips entirely (no fetch, no upload, no
 * event) when this host page's app-authenticated write is already
 * known-denied (see `src/utils/snapshot/denialMemo.ts`, #387) — every OTHER
 * view of a permanently-denied page would otherwise re-attempt and re-403
 * forever, which is what made `viewer_backfill` 76%+ of `snapshot_create_failed`.
 */
export async function maybeBackfillSnapshot(opts: {
  hostPageId: string;
  ccId: string;
  ccPageId?: string | number;
  diagram: Diagram;
  ccVersion?: number;
  isDisplayMode: boolean;
}): Promise<void> {
  const surface = opts.isDisplayMode ? 'viewer' : 'editor';
  const snapshotTrigger = opts.isDisplayMode ? 'viewer_backfill' : 'editor_backfill';
  const macroType = toMacroType(opts.diagram?.diagramType ?? '') as MacroTypeValue;
  try {
    if (!opts.isDisplayMode) {
      // Editor surface: cross-page aliases only (see doc comment above).
      if (!opts.ccPageId || String(opts.ccPageId) === String(opts.hostPageId)) return;
    } else if (isSnapshotWriteDenied(opts.hostPageId)) {
      // Viewer surface, known-denied page (#387): stop repeat-attempting a
      // write we already confirmed 401/403s here. Not a permission predictor —
      // only reached after a REAL denial was already recorded (see below).
      return;
    }
    // Viewer surface falls through unconditionally — any macro qualifies.
    const existing = await fetchSnapshot(opts.hostPageId, opts.ccId);
    if (existing && opts.ccVersion !== undefined && (existing.ccVersion ?? -1) >= opts.ccVersion) return;
    const snapshot = buildSnapshot(opts.diagram, opts.ccId, opts.ccVersion);
    if (!snapshot) return;
    await uploadSnapshot(opts.hostPageId, snapshot);
    trackAnalyticsEvent('snapshot_created', {
      feature_area: 'macro',
      surface,
      snapshot_trigger: snapshotTrigger,
      macro_type: macroType,
      custom_content_id: opts.ccId,
      attachment_name: snapshotAttachmentName(opts.ccId),
    });
  } catch (e) {
    const { failure_reason, confluence_error_class } = snapshotFailureDetail(e);
    const skipReason = snapshotSkipReason(e);
    if (skipReason) {
      if (surface === 'viewer' && skipReason === 'no_write_permission') {
        // Memo the denial (#387) so every OTHER view of this page stops
        // re-attempting a write we just confirmed 401/403s — see
        // denialMemo.ts. Deliberately NOT done for page_not_published: that
        // 404 is expected to self-heal on the very next view once the page
        // publishes, and memoing it would defeat the new-page recovery case.
        markSnapshotWriteDenied(opts.hostPageId);
      }
      // Expected best-effort skip (read-only viewer / unpublished draft), not a
      // failure — record it as such so snapshot_create_failed stays a real
      // error signal while we keep visibility into the write-coverage gap.
      trackAnalyticsEvent('snapshot_backfill_skipped', {
        feature_area: 'macro',
        surface,
        snapshot_trigger: snapshotTrigger,
        macro_type: macroType,
        custom_content_id: opts.ccId,
        snapshot_skip_reason: skipReason,
        failure_reason,
        confluence_error_class,
      });
      return;
    }
    trackAnalyticsEvent('snapshot_create_failed', {
      feature_area: 'macro',
      surface,
      snapshot_trigger: snapshotTrigger,
      macro_type: macroType,
      custom_content_id: opts.ccId,
      failure_reason,
      confluence_error_class,
    });
  }
}

// Verified against Diagram model / DiagramTypeConfig: field is plantUmlCode
// (capital U), not plantumlCode.
const DSL_FIELD: Record<string, 'code' | 'mermaidCode' | 'plantUmlCode' | 'markdownCode'> = {
  [DiagramType.Sequence]: 'code',
  [DiagramType.Mermaid]: 'mermaidCode',
  [DiagramType.Markdown]: 'markdownCode',
  [DiagramType.PlantUml]: 'plantUmlCode',
};

export function snapshotToDiagram(snapshot: DiagramSnapshotV1): Diagram {
  const field = DSL_FIELD[snapshot.diagramType];
  const diagram: any = {
    diagramType: field ? snapshot.diagramType : DiagramType.Unknown,
    title: snapshot.title,
    id: snapshot.ccId,
    snapshotFallback: true,
    snapshotAt: snapshot.snapshotAt,
  };
  if (field) diagram[field] = snapshot.dsl;
  return diagram as Diagram;
}
