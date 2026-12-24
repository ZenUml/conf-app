// Diagram source snapshot attachments — the DrawIO-verified resilience model
// (docs/superpowers/plans/2026-07-18-diagram-source-snapshot-attachments.md).
//
// Writes a small per-page JSON attachment (`zenuml-<ccId>.json`, sibling of
// the existing `zenuml-<ccId>.png` backup) at macro save (Task 3) and, as a
// backfill, from `maybeBackfillSnapshot` below (Task 4 + the view-time
// generalization documented on that function): any view of a macro whose
// diagram lives on this page, since a macro created on a brand-new page never
// gets a save-time snapshot (the page isn't published yet — same benign 404
// the PNG backup already recovers from) and by view time the page IS
// published. For diagrams on other pages, editors and publishers can backfill
// (src/lib/pageBackupRule.ts). The viewer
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
import type { AnalyticsProperties } from '@/utils/analytics/types';
import { toMacroType } from '@/utils/byline/pageDiagrams';
import {
  DraftPageError,
  extractConfluenceMessage,
  parseConfluenceErrorClass,
  uploadTargetFor,
  writeAttachment,
  type AttachmentWriteProgress,
} from '@/model/Attachment';
import { isSnapshotWriteDenied, markSnapshotWriteDenied } from '@/utils/snapshot/denialMemo';
import forgeGlobal from '@/model/globals/forgeGlobal';
import type { BackupHome } from '@/lib/pageBackupRule';
import { editingOrPublishing, mayWritePageBackup, pageBackupScopeHere } from '@/utils/pageBackup';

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
 * Upload (create-or-replace) the snapshot as a page attachment, through the
 * same write as the PNG backup (Attachment.ts `writeAttachment`): as the
 * viewing user first, a same-name 400 turned into a new version, and a denied
 * (401/403) user POST rerun as the app through `/forge-upload-attachment`. A
 * page whose edit restriction leaves out the app denies the app's write with
 * 403 PermissionException while its editors can still attach (lite-stg
 * 2026-12-10: same view, user PNG POST 200, app snapshot POST 403), so writing
 * as the app alone left those pages, and copies of them, without a snapshot.
 *
 * Throws on any failure — every caller wraps this so a snapshot write never
 * fails the surrounding save/render. `progress` tells the caller, also after a
 * throw, whether the app wrote (see `snapshotWriter`).
 */
export async function uploadSnapshot(
  pageId: string,
  snapshot: DiagramSnapshotV1,
  progress: AttachmentWriteProgress = {},
): Promise<void> {
  const name = snapshotAttachmentName(snapshot.ccId);
  if (!name) throw new Error('invalid ccId for snapshot');

  // Existing snapshot -> a new version of it; none, or the lookup failed -> a
  // create. A create that meets an existing name is recovered in writeAttachment.
  // A rate-limited lookup (429) stops here: a create would only add requests and
  // its same-name recovery reads the endpoint that just refused us (#1612).
  const existing = await global.apWrapper.getAttachmentsV2(pageId, { filename: name }, { throwOnHttpError: true })
    .then((found) => found?.[0] as { id: string; version?: { number?: number } } | undefined)
    .catch((e) => {
      progress.lookupHttpStatus = e?.status;
      if (e?.status === 429) throw e;
      return undefined;
    });

  // The attachment comment, for change detection and the same-name re-read:
  // deterministic from ccVersion (never Date.now()/random) so re-uploads of
  // the same version are idempotent and inspectable.
  const hash = `snapshot-v1-cc${snapshot.ccVersion ?? 0}`;

  await writeAttachment({
    pageId,
    target: uploadTargetFor(pageId, existing?.id ? { ...existing, id: String(existing.id) } : undefined),
    file: new File([JSON.stringify(snapshot)], name, { type: 'application/json' }),
    effectiveHash: hash,
    appFallback: true,
  }, progress);
}

/** Who wrote (or last tried to write) the snapshot: the viewer, or the app after the viewer was denied. */
export function snapshotWriter(progress: AttachmentWriteProgress): 'user' | 'app' {
  return progress.fallbackFromStatus === undefined ? 'user' : 'app';
}

/**
 * Classify a caught snapshot-upload error into an EXPECTED, by-design skip vs a
 * genuine failure. The snapshot write is best-effort and must degrade silently
 * (see the module header), so the three normal outcomes below should not pollute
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
 * - `rate_limited` (429): Confluence refused the lookup or the write for now;
 *   a later view backfills.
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

/**
 * Record a skipped snapshot write. `snapshot_backfill_skipped` is on the event
 * budget's stop list and never reaches Mixpanel, so a write stopped by a
 * rate-limited lookup goes out as `attachment_upload_rate_limited`, the event
 * the PNG backup already sends for a 429 on the same request. Its
 * `attachment_name` ends in `.json` here and in `.png` there.
 */
export function trackSnapshotSkip(progress: AttachmentWriteProgress, props: AnalyticsProperties): void {
  if (props.snapshot_skip_reason === 'rate_limited' && progress.lookupHttpStatus === 429) {
    trackAnalyticsEvent('attachment_upload_rate_limited', {
      ...props, http_status: 429, lookup_http_status: 429,
    });
    return;
  }
  trackAnalyticsEvent('snapshot_backfill_skipped', props);
}

export function snapshotSkipReason(
  e: unknown,
): 'no_write_permission' | 'page_not_published' | 'rate_limited' | undefined {
  const err = e as { status?: number; cause?: { status?: number } } | undefined;
  const status = err?.status ?? err?.cause?.status;
  if (status === 401 || status === 403) return 'no_write_permission';
  if (status === 404 || e instanceof DraftPageError) return 'page_not_published';
  if (status === 429) return 'rate_limited';
  return undefined;
}


/**
 * Fetch and parse the host page's snapshot attachment for a given ccId.
 * Undefined when the page has none, or its content is not a v1 snapshot.
 * Throws when a request fails or the content does not parse, so "could not
 * read" is not taken for "no snapshot"; each caller decides what that means.
 */
export async function fetchSnapshot(pageId: string, ccId: string): Promise<DiagramSnapshotV1 | undefined> {
  const name = snapshotAttachmentName(ccId);
  if (!name) return undefined;
  const attachments = await global.apWrapper.getAttachmentsV2(pageId, { filename: name }, { throwOnHttpError: true });
  const download = (attachments?.[0] as any)?._links?.download;
  if (!download) return undefined;
  const { requestConfluence } = await import('@forge/bridge');
  const res = await requestConfluence(`/wiki${download}`);
  if (!res.ok) throw Object.assign(new Error(`Snapshot download returned HTTP ${res.status}`), { status: res.status });
  const parsed = JSON.parse(await res.text());
  if (parsed?.version !== 1 || !parsed?.dsl || !parsed?.diagramType) return undefined;
  return parsed as DiagramSnapshotV1;
}

/**
 * Backfill (fire-and-forget) called from forgeIndex.ts right after a custom
 * content load resolves. `isDisplayMode` (ApWrapper2.isDisplayMode(): true
 * for plain page-view, fullscreen AND the preview inside the page editor, false
 * only for the editor/config modal) discriminates two distinct policies that
 * share everything else — the freshness check, the upload, and the
 * never-throws analytics:
 *
 * - Editor surface: only a diagram that lives on ANOTHER page gets a snapshot
 *   here. A same-page macro already gets one at save time (Persistence.ts) on
 *   every save after its first successful one, so an editor-preview render of
 *   a same-page macro must not re-upload — there's nothing new to capture.
 * - Viewer surface (the new-page recovery case): backfill for any macro whose
 *   diagram lives on this page. A macro created on a brand-new page is saved
 *   BEFORE the page is published, so the save-time attachment write 404s
 *   (see Attachment.ts's "A 404 on the attachment POST means the parent page
 *   is not (yet)" — the same benign condition the PNG backup already
 *   recovers from). The page IS published by the time it's viewed, and
 *   uploadSnapshot reruns a plain viewer's denied write as the app
 *   (`/forge-upload-attachment`, PR #353), so a viewer with no edit
 *   permission can still trigger this safely.
 *
 * On both, a diagram that lives on another page follows
 * src/lib/pageBackupRule.ts: written by editors or the current publisher, and
 * only when its own page is open to view.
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
  /** The page or blog post that holds the diagram; undefined when not known. */
  home?: BackupHome;
  diagram: Diagram;
  ccVersion?: number;
  isDisplayMode: boolean;
}): Promise<void> {
  const surface = opts.isDisplayMode ? 'viewer' : 'editor';
  const snapshotTrigger = opts.isDisplayMode ? 'viewer_backfill' : 'editor_backfill';
  const macroType = toMacroType(opts.diagram?.diagramType ?? '') as MacroTypeValue;
  const progress: AttachmentWriteProgress = {};
  const scope = pageBackupScopeHere(opts.hostPageId, opts.home);
  try {
    if (!opts.isDisplayMode) {
      // Editor surface: a diagram of another page only (see doc comment above).
      if (!opts.home || scope === 'here') return;
    } else if (!forgeGlobal.forgeContext?.accountId) {
      // Anonymous viewer (public page): Forge sends no user token, so the
      // user POST cannot act for them and the app rerun answers 403
      // no_user_credential. Nothing can be written; try nothing.
      return;
    } else if (isSnapshotWriteDenied(opts.hostPageId)) {
      // Viewer surface, known-denied page (#387): stop repeat-attempting a
      // write we already confirmed 401/403s here. Not a permission predictor —
      // only reached after a REAL denial was already recorded (see below).
      return;
    }
    const snapshot = buildSnapshot(opts.diagram, opts.ccId, opts.ccVersion);
    if (!snapshot) return;
    if (scope === 'not_editing' && !(await editingOrPublishing(opts.hostPageId))) return;
    // A 429 on the lookup or the download ends the view's backfill, as the
    // lookup in uploadSnapshot does; any other failure goes on to the write.
    const existing = await fetchSnapshot(opts.hostPageId, opts.ccId).catch((e) => {
      if (e?.status !== 429) return undefined;
      progress.lookupHttpStatus = 429;
      throw e;
    });
    if (existing && opts.ccVersion !== undefined && (existing.ccVersion ?? -1) >= opts.ccVersion) return;
    if (scope !== 'here' && !(await mayWritePageBackup(opts.hostPageId, opts.ccId, opts.home))) return;
    await uploadSnapshot(opts.hostPageId, snapshot, progress);
    trackAnalyticsEvent('snapshot_created', {
      feature_area: 'macro',
      surface,
      snapshot_trigger: snapshotTrigger,
      macro_type: macroType,
      custom_content_id: opts.ccId,
      attachment_name: snapshotAttachmentName(opts.ccId),
      snapshot_writer: snapshotWriter(progress),
    });
  } catch (e) {
    const { failure_reason, confluence_error_class } = snapshotFailureDetail(e);
    const skipReason = snapshotSkipReason(e);
    if (skipReason) {
      if (surface === 'viewer' && scope === 'here' && skipReason === 'no_write_permission') {
        // Memo the denial (#387) so every OTHER view of this page stops
        // re-attempting a write we just confirmed 401/403s — see
        // denialMemo.ts. Deliberately NOT done for page_not_published: that
        // 404 is expected to self-heal on the very next view once the page
        // publishes, and memoing it would defeat the new-page recovery case.
        // Nor for a diagram of another page: the backend can refuse that one
        // by the page backup rule, which says nothing about this page's own.
        markSnapshotWriteDenied(opts.hostPageId);
      }
      // Expected best-effort skip (read-only viewer / unpublished draft), not a
      // failure — record it as such so snapshot_create_failed stays a real
      // error signal while we keep visibility into the write-coverage gap.
      trackSnapshotSkip(progress, {
        feature_area: 'macro',
        surface,
        snapshot_trigger: snapshotTrigger,
        macro_type: macroType,
        custom_content_id: opts.ccId,
        attachment_name: snapshotAttachmentName(opts.ccId),
        snapshot_skip_reason: skipReason,
        failure_reason,
        confluence_error_class,
        snapshot_writer: snapshotWriter(progress),
      });
      return;
    }
    trackAnalyticsEvent('snapshot_create_failed', {
      feature_area: 'macro',
      surface,
      snapshot_trigger: snapshotTrigger,
      macro_type: macroType,
      custom_content_id: opts.ccId,
      attachment_name: snapshotAttachmentName(opts.ccId),
      snapshot_recovery_outcome: progress.sameNameRecoveryOutcome,
      lookup_http_status: progress.lookupHttpStatus,
      failure_reason,
      confluence_error_class,
      snapshot_writer: snapshotWriter(progress),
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
