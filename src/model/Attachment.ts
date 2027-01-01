import { captureBlob } from '@/model/captureBlob';
import { isEditingHostPage, loadedBackupHome, editingOrPublishing, mayWritePageBackup, pageBackupScopeHere, recoveredContentId } from '@/utils/pageBackup';
import { captureMacroType, captureStageOf, describeCaptureError } from '@/model/captureFailure';
import md5 from 'md5';
import {trackEvent} from '@/utils/window';
import global from '@/model/globals';
import forgeGlobal, { getContext as initForgeContext } from '@/model/globals/forgeGlobal';
import {forgeRequest, callRemote} from '@/utils/requestUtil';
import {ForgeRequestError} from '@/utils/forgeRequestError';
import type { Attachment } from '@/model/ConfluenceTypes';
import { resolveEffectiveCustomContentId } from '@/utils/effectiveCustomContentId';
import { recordPublishStep } from '@/utils/analytics/publishTiming';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { errorMessage } from '@/lib/errors.js';
import type { Surface } from '@/utils/analytics/catalog';
import { currentMermaidBackup } from '@/lib/mermaidBackup';
import { describePngStateFailure, pngStateDenial, readPngState, writePngState } from '@/lib/pngExportState.js';
import { legacyMacroUuid } from '@/lib/legacyMacroUuid.js';
import { isLegacyRestoredOnThisPage } from '@/utils/legacyBackupEligibility';
import { rateLimitCooldownRemainingMs, startRateLimitCooldown } from '@/utils/attachment/rateLimitCooldown';
import { markUploadDenied, noteSuppressedRetry, type DenialKey } from '@/utils/attachment/permissionDenialMemo';
import { checkUploadDenial, type DenialFlight } from '@/utils/attachment/permissionDenialFlight';
import { toast } from '@/utils/toast';
import { isLocalFirstSyncEnabled } from '@/apis/aiTitleFeatureFlag';
import { withTimeout } from '@/lib/withTimeout';

type PngState = 'generating' | 'waiting_for_publish' | 'generation_failed' | 'upload_denied' | 'upload_failed' | 'ready';

async function recordPngState(
  pageId: string, customContentId: string, state: PngState,
  attemptId: string, startedAt: number, contentHash: string, attachmentId?: string,
  surface: 'editor' | 'viewer' = 'viewer',
  startAttempt = false,
  expectedVersion?: number | null,
  // Telemetry only: which write a 401/403 refused, and a look at the record
  // this write replaces (see pngStateDenial).
  extra: { deniedKind?: 'create' | 'update'; onPrevious?: (value: unknown) => void } = {},
): Promise<'written' | 'superseded' | 'unavailable'> {
  try {
  const { requestConfluence } = await import('@forge/bridge');
  // Full reason (`post_http_409`, `property_timeout`) plus `http_status`, the
  // same vocabulary as the backend surfaces. A 404 page is a skip, not a fault.
  let unavailable = false;
  const reportFailure = (operation: 'read' | 'create' | 'update', error: unknown) => {
    unavailable = true;
    const { outcome, ...failure } = describePngStateFailure(operation, error);
    trackAnalyticsEvent(outcome === 'skipped' ? 'png_export_state_persistence_skipped' : 'png_export_state_persistence_failed', {
      feature_area: 'macro', surface, page_id: pageId,
      custom_content_id: customContentId, png_export_property_operation: operation,
      ...failure,
    });
  };
  const ok = await writePngState(
    (url: string, method: string, body?: unknown) => requestConfluence(url, {
      method: method as 'GET' | 'POST' | 'PUT',
      ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}),
    }),
    {
      pageId, customContentId, state, attemptId, startedAt, contentHash, attachmentId, startAttempt, expectedVersion,
      deniedKind: extra.deniedKind, onPrevious: extra.onPrevious,
      // The editor's save blocks on this write under a 6s cap that must also
      // cover the PNG capture, so it gets no conflict-retry time beyond one request.
      ...(surface === 'editor' ? { deadlineMs: 1500 } : {}),
    },
    reportFailure,
  );
  if (ok) trackAnalyticsEvent('png_export_state_changed', {
    feature_area: 'macro', surface, page_id: pageId,
    custom_content_id: customContentId, png_export_state: state,
  });
  return ok ? 'written' : unavailable ? 'unavailable' : 'superseded';
  } catch (error) {
    console.warn('PNG export state write failed:', error);
    return 'unavailable';
  }
}

/**
 * `attachment_upload_succeeded` properties when the PNG state remembered an
 * earlier 401/403: the write that finally landed after a refusal. These events
 * are sent at rate 1 (eventSampling.ts sampleRateOverrideFor).
 */
function recoveryProps(denial: ReturnType<typeof pngStateDenial>): Record<string, string | number> {
  if (!denial) return {};
  return {
    recovered_from_state: 'upload_denied',
    recovered_after_ms: Math.max(0, Date.now() - denial.deniedAt),
    denied_operation: denial.deniedKind ?? 'unknown',
  };
}

// ============================================================================
// Type Definitions
// ============================================================================


/** HTTP request configuration for Confluence API calls */
interface RequestConfig {
  url: string;
  type: 'GET' | 'POST' | 'PUT' | 'DELETE';
  contentType?: 'multipart/form-data' | 'application/json';
  data?: Record<string, unknown>;
  /**
   * JSON requests only: make a non-2xx response throw `ForgeRequestError`
   * (see `forgeRequest`) instead of returning its error body as if it were data.
   */
  throwOnHttpError?: boolean;
}

/** Metadata returned after attachment upload */
interface AttachmentMeta {
  attachmentId: string;
  versionNumber: number;
  hash: string;
}

/**
 * Where a single upload is headed. `isUpdate` distinguishes a new version of an
 * existing attachment (attachmentId + bumped versionNumber) from a brand-new
 * attachment. `uri` is the v1 POST target. Shared by the user-side upload and
 * the app-side fallback so both agree on the destination.
 */
export interface UploadTarget {
  isUpdate: boolean;
  uri: string;
  attachmentId?: string;
  versionNumber: number;
}

/** Attachment with _links property (added by ApWrapper2.getAttachmentsV2) */
interface AttachmentWithLinks extends Attachment {
  _links: {
    base: string;
    download: string;
  };
  /** v1 read only (`expand=metadata`): `metadata.comment` is what v2 surfaces as `comment`. */
  metadata?: { comment?: string };
}

/** Response structure from API requests */
interface ApiResponse {
  body: string;
}

/** Message event data for iframe PNG export */
interface ExportResultMessageData {
  action: 'export.result';
  data: Blob;
}

/**
 * Join keys + diagnostic context shared by every `attachment_upload_*` event.
 * Mirrors the backend `joinKeyProps()` in src/export.js so analysts can
 * left-join uploads → exports on (cloud_id, custom_content_id, page_id).
 */
interface UploadContext {
  page_id: string | undefined;
  /** Set only for a Connect-era uuid-only macro, whose PNG is zenuml-<uuid>.png. */
  legacy_uuid?: string;
  custom_content_id: string | undefined;
  cloud_id: string | undefined;
  attachment_name: string | undefined;
  content_hash: string | undefined;
  /** Canonical diagram-kind dimension (docs/analytics/property-naming.md, G3). */
  macro_type: string | undefined;
  /**
   * Same value as `macro_type`, kept for saved reports during the dual-write window.
   * TODO(property-naming G3): stop sending `diagram_type` on 2027-01-05
   * (30 days after the release that added `macro_type`).
   */
  diagram_type: string | undefined;
  /**
   * The Forge `extension.content.status` / `.type` at upload time. Recorded so
   * we can tell WHICH surface an upload fired from: the systemic `http_404`
   * class turned out to be uploads firing against an unpublished/draft parent
   * (in-editor inline preview + the pre-`view.submit` save path), where the v1
   * attachment endpoint 404s. Without these fields the failure/skip events
   * cannot distinguish a draft parent (benign) from a genuinely broken
   * published page (a real regression, `content_status === 'current'`).
   */
  content_status: string | undefined;
  content_type: string | undefined;
}

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * The custom content this attachment belongs to.
 *
 * Resolved, not a raw `config` read: a macro placed by pasting a typed deeplink
 * has NO config at all — its id lives only in the matched URL, which Confluence
 * keeps in the page ADF. Reading config directly returned undefined for those,
 * so the guard in createAttachmentIfContentChanged bailed and the backup PNG was
 * never written on the page the macro actually sits on. That is the view-time
 * backfill the save path explicitly relies on ("the view-time path remains as a
 * backfill"), so losing it means a pasted diagram can end up with no backup at
 * all — and PDF/Word export then fails with attachment_not_found.
 *
 * Same omission as ZEN #278e3ab, which fixed the viewer/editor entry points but
 * not this one.
 */
async function getIdentifier(): Promise<string | undefined> {
  // ADR-0013 (review item 11): a flagged macro names its content by draftKey
  // until it is Bound; its backup PNG is named after that content so PDF/Word
  // export finds it (foundIdForThisMacro, memoized per iframe).
  return resolveEffectiveCustomContentId(await initForgeContext()) || (await foundIdForThisMacro());
}

async function foundIdForThisMacro(): Promise<string | undefined> {
  try {
    const { foundIdForCurrentMacro } = await import('@/model/sync/authorSync');
    return await foundIdForCurrentMacro();
  } catch {
    return undefined;
  }
}

/**
 * Read the cloud_id from the Forge context if it has loaded.
 * Safe to call before `initForgeContext()` resolves — returns undefined.
 */
function getCloudId(): string | undefined {
  return forgeGlobal.forgeContext?.cloudId;
}

/**
 * Read the parent content's publish status / type from the Forge context, if
 * loaded. `status` is `'current'` for a published page and `'draft'` for an
 * unpublished one; a draft (or a not-yet-`view.submit`-committed page in the
 * editor) is the parent state that makes the v1 attachment POST answer 404.
 */
function getContentStatus(): string | undefined {
  return forgeGlobal.forgeContext?.extension?.content?.status;
}

function getContentType(): string | undefined {
  return forgeGlobal.forgeContext?.extension?.content?.type;
}

/**
 * Handles multipart/form-data differently for Forge file uploads.
 */
async function makeRequest(requestConfig: RequestConfig): Promise<ApiResponse> {
  if (requestConfig.contentType === 'multipart/form-data') {
    const formData = new FormData();
    const data = requestConfig.data as Record<string, unknown>;
    Object.keys(data).forEach(key => {
      formData.append(key, data[key] as string | Blob);
    });

    const { requestConfluence } = await import("@forge/bridge");
    const response = await requestConfluence(`/wiki${requestConfig.url}`, {
      method: requestConfig.type,
      body: formData
    });
    const body = await response.text();
    // Previously this returned the body unconditionally, so a 401/403/500 from
    // Confluence flowed through as "succeeded" and only blew up later when the
    // caller tried to JSON.parse a non-JSON body (the 24% `Error` and 5%
    // `SyntaxError` events we see in `attachment_upload_failed`). Surface the
    // HTTP status as a typed error so the analytics catch can label it.
    if (!response.ok) {
      throw new AttachmentUploadHttpError(response.status, body);
    }
    return { body };
  } else {
    return requestConfig.throwOnHttpError
      ? await forgeRequest(`/wiki${requestConfig.url}`, requestConfig.type, requestConfig.data, { throwOnHttpError: true })
      : await forgeRequest(`/wiki${requestConfig.url}`, requestConfig.type, requestConfig.data);
  }
}

// ============================================================================
// PNG Generation Functions
// ============================================================================

/**
 * Convert iframe content to PNG via postMessage.
 * Sends 'export' action to iframe and waits for 'export.result' response.
 */
function iframeToPng(iframe: HTMLIFrameElement): Promise<Blob> {
  return new Promise((resolve) => {
    window.addEventListener('message', ({ source, data }: MessageEvent) => {
      const sourceWindow = source as Window | null;
      if (sourceWindow?.location?.href !== window.location.href &&
          (data as ExportResultMessageData)?.action === 'export.result') {
        resolve((data as ExportResultMessageData).data);
      }
    });

    iframe.contentWindow?.postMessage({ action: 'export' }, '*');
  });
}

/**
 * Thrown when the capture promise doesn't settle (neither resolves nor
 * rejects) within TOPNG_CAPTURE_TIMEOUT_MS. Observed on lite-stg
 * page 220659974 / custom content 220659992: `window.createAttachmentInProgress`
 * stayed true for 90+ seconds across four page loads, no `convert_to_png`
 * event ever fired (toPng's own `finally` never ran), and no attachment POST
 * reached the network — the await on toBlob() itself never returned. This
 * class exists only so toPng's catch can tag the timeout with its own
 * telemetry label, distinct from `toPng_failed` (a settled rejection). The
 * cause of that hang IS now established — html-to-image's rAF-gated
 * `createImage`, see model/captureBlob.ts — but the bound stays, so any future
 * never-settling path becomes an observed, retryable failure instead of a
 * silent permanent one.
 */
class ToPngTimeoutError extends Error {
  constructor() {
    super('toPng: html-to-image toBlob() did not settle within the capture timeout');
    this.name = 'ToPngTimeoutError';
  }
}

// Fresh graph macros on a new page wrote their attachment (full pipeline:
// bootstrap + DOM capture + upload) in ~16s (watched it run on lite-stg,
// 2026-08-19). That figure bounds the WHOLE save, not the toBlob() call in
// isolation — html-to-image's DOM screenshot is a small fraction of it, the
// rest being page bootstrap and the network upload that follows capture. So a
// 10s bound on just the capture step leaves ample margin and shouldn't cut
// off a legitimate slow capture; it only needs to be shorter than "forever".
const TOPNG_CAPTURE_TIMEOUT_MS = 10_000;

/**
 * Convert diagram to PNG.
 * Uses iframe postMessage if mainFrame exists, otherwise uses html-to-image.
 */
async function toPng(diagramType?: string): Promise<Blob | null | undefined> {
  // Declared outside the try so the catch can report its size (#1061).
  let node: HTMLElement | undefined;
  try {
    /*
    There are 3 options:
    1) Get iframe document.body and generate png in parent frame; problem is: no style
    2) Call "toPng" method on iframe.contentWindow
    3) postMessage to iframe and receive result as message
    */
    const mainFrame = document.getElementById('mainFrame') as HTMLIFrameElement | null;
    if (mainFrame) {
      return await iframeToPng(mainFrame);
    }

    node = document.getElementsByClassName('screen-capture-content')[0] as HTMLElement;
    // The floating zoom toolbar is a sibling of the rendered SVG container.
    if (diagramType === 'mermaid') node = node?.querySelector<HTMLElement>('.mermaid-diagram') ?? node;
    // AWAIT so an *async* rejection from html-to-image is caught here. Previously
    // toPng returned the toBlob() promise directly; when html-to-image's internal
    // offscreen image fails to load (it throws a DOM `error` Event — common when
    // rasterizing a remote-server SVG like PlantUML's), that rejection escaped
    // this sync try/catch and surfaced downstream as the opaque `[object Event]`
    // / `non_error_thrown` in attachment_upload_failed (~48% of all failures).
    // Catching it here turns a capture miss into a clean ToPngError skip with
    // its own `convert_to_png` telemetry, not a mislabeled upload failure.
    //
    // Bounded with a timeout: toBlob()'s promise has been observed to never
    // settle at all (see ToPngTimeoutError) — an unbounded await here left
    // `window.createAttachmentInProgress` stuck true, silently blocking every
    // later save for that session. Racing against the timeout guarantees this
    // function always settles.
    //
    // The hang is now explained and fixed: `captureBlob` replaces
    // htmlToImage.toBlob(), whose only resolve path runs inside a
    // requestAnimationFrame callback that Chrome never services in an
    // offscreen (rendering-throttled) Forge macro iframe. See
    // model/captureBlob.ts for the measurement. The timeout stays as a bound
    // on any future never-settling path.
    return await withTimeout(
      captureBlob(node, { backgroundColor: 'white', skipFonts: true }),
      TOPNG_CAPTURE_TIMEOUT_MS,
      () => new ToPngTimeoutError(),
    );
  } catch (e) {
    console.warn('Failed to convert to png', e);
    // Timeout gets its own label so it's countable separately from other
    // convert_to_png capture failures (a settled html-to-image rejection).
    // `error` category: never down-sampled (utils/window.ts), so every failure
    // carries its reason (#1061). Fields are bounded and hold no diagram text.
    const timedOut = e instanceof ToPngTimeoutError;
    trackEvent(timedOut ? 'toPng_timeout' : 'toPng_failed', 'convert_to_png', 'error', {
      capture_failure_stage: captureStageOf(e),
      capture_error: describeCaptureError(e),
      macro_type: captureMacroType(diagramType),
      ...(node ? { capture_node_width: node.clientWidth, capture_node_height: node.clientHeight } : {}),
      document_visibility: document.visibilityState,
    });
    return undefined;
  } finally {
    trackEvent('toPng', 'convert_to_png', 'export');
  }
}

/**
 * The PlantUML backup PNG, without html-to-image (`utils/plantuml/png.ts`).
 * With the local renderer (ADR-0010) the engine's SVG is drawn on a canvas and
 * nothing leaves the browser; otherwise the PlantUML server's raster is
 * fetched, as before — html-to-image could not rasterise that remote SVG
 * (~81% failure, a DOM Event rejection). Either way a small diagram is raised
 * toward `TARGET_WIDTH_PX` so the PDF export, which stretches every image to
 * the column width, stays sharp.
 *
 * Returns undefined on any failure so the caller falls back to the DOM capture
 * (the backup is silent, so a degraded capture beats no backup at all).
 */
async function fetchPlantUmlPng(code: string, surface: Surface): Promise<Blob | undefined> {
  try {
    const { producePlantUmlPng } = await import('@/utils/plantuml/png');
    const result = await producePlantUmlPng(code, { purpose: 'backup', surface, upscale: true, background: 'white' });
    // The legacy convert_to_png labels count server rasters only, as before.
    const fromServer = result.source !== 'local';
    if (!result.ok) {
      if (fromServer) trackEvent('plantuml_server_png_failed', 'convert_to_png', 'warning');
      return undefined;
    }
    if (fromServer) {
      trackEvent('plantuml_server_png', 'convert_to_png', 'export');
      if (result.upscale === 'done') trackEvent('plantuml_server_png_upscaled', 'convert_to_png', 'export');
      if (result.upscale === 'failed') trackEvent('plantuml_server_png_upscale_failed', 'convert_to_png', 'warning');
    }
    return result.blob;
  } catch (e) {
    console.warn('PlantUML PNG failed; falling back to DOM capture', e);
    trackEvent('plantuml_server_png_failed', 'convert_to_png', 'warning');
    return undefined;
  }
}

/**
 * Produce the backup PNG for a diagram. PlantUML routes to the deterministic
 * raster above (local engine SVG, or the server's PNG); every other type
 * captures the rendered DOM via toPng().
 */
// Exported for the byline activation dialog's completion screen (mint a
// deeplink PNG). NOTE: DOM capture is scoped to '.screen-capture-content' /
// '#mainFrame' by bare document lookups, so the diagram preview MUST still be
// mounted in the live DOM when this is called (capture at/just-after save,
// not lazily on the completion screen). Proven for sequence/mermaid/plantuml;
// graph/openapi have no snapshot node and return a non-PNG blob.
export async function capturePng(
  diagramType?: string,
  content?: string,
  surface: Surface = 'viewer',
): Promise<Blob | null | undefined> {
  const trimmed = content?.trim() ?? '';
  if (diagramType === 'plantuml' && trimmed) {
    // Callers can pass a mismatched content/diagramType pair — e.g. the
    // leftover ZenUML `code` field of a doc whose type was later switched to
    // plantuml (stale diagramLoaded emit, or the embed viewer's old fallback
    // chain). Every valid PlantUML body starts with @start... (validate.ts
    // enforces @startuml before render); anything else earns a guaranteed 400
    // from the PlantUML server, so skip straight to the DOM capture.
    if (!trimmed.startsWith('@start')) {
      trackEvent('plantuml_server_png_skipped_content_mismatch', 'convert_to_png', 'warning');
    } else {
      const fetched = await fetchPlantUmlPng(content!, surface);
      if (fetched) return fetched;
      // fall through to the DOM capture if no raster came back
    }
  }
  // Never label an old document image with the newest source hash. A skipped
  // save-time capture is repaired by diagramLoaded after the viewer renders.
  const markdownMatches = () => document.querySelector('.screen-capture-content .markdown-document')
    ?.getAttribute('data-markdown-source-hash') === md5(content ?? '');
  if (diagramType === 'markdown' && !markdownMatches()) throw new Error('Markdown preview is still rendering');
  const png = await toPng(diagramType);
  if (diagramType === 'markdown' && !markdownMatches()) throw new Error('Markdown preview changed during capture');
  return png;
}

/**
 * Build the upload-event context once per `createAttachmentIfContentChanged`
 * invocation. Any field can be undefined if its source hasn't loaded yet —
 * the analyst should still get whatever partial context we have.
 */
async function buildUploadContext(
  contentHash: string,
  diagramType: string | undefined
): Promise<UploadContext> {
  let pageId: string | undefined;
  let customContentId: string | undefined;
  try {
    pageId = await global.apWrapper._getCurrentPageId();
  } catch {
    pageId = undefined;
  }
  try {
    customContentId = await getIdentifier();
  } catch {
    customContentId = undefined;
  }
  return {
    page_id: pageId,
    custom_content_id: customContentId,
    cloud_id: getCloudId(),
    attachment_name: customContentId ? `zenuml-${customContentId}.png` : undefined,
    content_hash: contentHash,
    // Canonical value (lowercase MacroTypeValue, e.g. 'OpenAPI' -> 'openapi').
    // diagram_type keeps the raw value so saved reports see no change during the dual-write.
    macro_type: captureMacroType(diagramType),
    diagram_type: diagramType,
    content_status: getContentStatus(),
    content_type: getContentType(),
  };
}

// ============================================================================
// Attachment Path & Request Builders
// ============================================================================

/**
 * Build the base path for attachment REST API endpoint.
 */
export function buildAttachmentBasePath(pageId: string): string {
  return '/rest/api/content/' + pageId + '/child/attachment';
}

/**
 * Build POST request config for uploading an attachment.
 */
function buildPostRequestToUploadAttachment(uri: string, hash: string, file: File): RequestConfig {
  return {
    url: uri,
    type: 'POST',
    contentType: 'multipart/form-data',
    data: { minorEdit: true, comment: hash, file: file } as unknown as Record<string, unknown>
  };
}

/**
 * Render the diagram to a PNG blob (best-effort iTXt source injection) and
 * compute the comment key actually written: if iTXt injection succeeded the
 * key carries the `|itxt:v1` suffix; otherwise it falls back to the bare
 * content hash so future views can retry.
 *
 * Extracted from the upload so the user-side POST and the app-side fallback
 * share ONE render — the fallback can't drift from what the user attempted,
 * and we don't pay for a second screen capture on the recovery path.
 */
/** Pause before the one background re-capture of a failed backup PNG. */
export const BACKUP_CAPTURE_RETRY_MS = 30_000;

async function renderAttachmentPng(
  hash: string,
  content?: string,
  diagramType?: string,
  surface: Surface = 'viewer',
): Promise<{ blob: Blob; effectiveHash: string }> {
  let blob = await capturePng(diagramType, content, surface);
  if (blob && content !== undefined && diagramType) {
    try {
      const { injectDiagramSource } = await import('@/utils/pngMetadata');
      blob = await injectDiagramSource(blob, diagramType, content);
    } catch (e) {
      console.warn('Failed to inject diagram source into PNG attachment', e);
    }
  }
  if (!blob) {
    // ADR-0013 P1/P4 (G4), local-first-sync-enabled ON: never a toast. The
    // backup is a background write, and whoever is viewing (often a reader)
    // can do nothing about it; the next view retries because no hash was
    // written. Flag OFF = release 2: show a toast only when the diagram has
    // content — an empty diagram is already surfaced by the Viewer's empty
    // state, so no redundant message needed there.
    if (content?.trim() && !(await isLocalFirstSyncEnabled())) {
      toast({ message: 'Diagram backup could not be saved — try re-saving.', duration: 4000 });
    }
    throw new ToPngError();
  }
  // Always store metaKey as the comment — iTXt injection is best-effort.
  // Storing the bare hash on failure causes an infinite re-upload loop when
  // toPng() consistently returns a non-PNG blob (e.g. empty diagram → 4 bytes).
  const effectiveHash = diagramType ? `${hash}|${diagramType}|itxt:v1` : hash;
  return { blob, effectiveHash };
}

/**
 * POST a file to Confluence as the *viewing user* (the
 * `@forge/bridge.requestConfluence` path). Throws `AttachmentUploadHttpError`
 * on a non-2xx response — including the `viewer can't write` 401/403 that the
 * PNG's app-side fallback recovers (issue #166).
 */
export async function postAttachmentAsUser(uri: string, effectiveHash: string, file: File): Promise<ApiResponse> {
  return await makeRequest(buildPostRequestToUploadAttachment(uri, effectiveHash, file));
}

/**
 * Convert a Blob to a base64 string (without the `data:` prefix) for shipping
 * the PNG to the backend fallback over the JSON `callRemote` wire. Uses
 * FileReader rather than `blob.arrayBuffer()` for jsdom compatibility in tests.
 */
export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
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
 * Build PUT request config for updating attachment properties.
 */
function buildPutRequestToUpdateAttachmentProperties(
  pageId: string,
  attachmentId: string,
  versionNumber: number,
  hash: string
): RequestConfig {
  return {
    url: buildAttachmentBasePath(pageId) + '/' + attachmentId,
    type: 'PUT',
    contentType: 'application/json',
    // A rejected PUT must not read as success (#801): a JSON 4xx/5xx body is
    // otherwise returned as data and the upload is reported as succeeded.
    throwOnHttpError: true,
    data: {
      minorEdit: true,
      id: attachmentId,
      type: 'attachment',
      version: { number: versionNumber },
      metadata: { comment: hash }
    }
  };
}

// ============================================================================
// Attachment Name & Link Functions
// ============================================================================

/**
 * The single definition of the backup-PNG filename. Exported because the byline
 * modal resolves thumbnails by matching this exact name against a page's
 * attachments (utils/byline/thumbnails.ts) — if the convention ever changes,
 * both sides must move together or thumbnails silently stop resolving.
 */
export function attachmentNameByIdentifier(id: string): string {
  return `zenuml-${id}.png`;
}

// ============================================================================
// Attachment CRUD Operations
// ============================================================================

/**
 * Thrown when the Confluence v1 attachment API rejects the upload because the
 * page is still a draft.  The API returns HTTP 200 with a body like:
 *   {"statusCode":404,"message":"No content found … status : draft"}
 * We surface this as a typed error so the outer catch can handle it without
 * re-throwing (draft pages are expected — not a bug).
 */
export class DraftPageError extends Error {
  constructor(body: string) {
    super(`Attachment upload skipped — page is a draft: ${body}`);
    this.name = 'DraftPageError';
  }
}

/**
 * Thrown when toPng() returns null — the diagram is empty, not yet rendered,
 * or the capture node is absent. Treated as a skip (not a failure) so the
 * caller doesn't log it as an error and it doesn't break the save flow.
 */
class ToPngError extends Error {
  constructor() {
    super('Diagram is empty or not yet rendered — PNG capture skipped.');
    this.name = 'ToPngError';
  }
}

/**
 * Thrown when the Confluence attachment API responds with a non-2xx HTTP
 * status — either reported directly on the `Response` object, or wrapped in
 * the response body (`{"statusCode": 403, ...}`).  Carrying the status as a
 * structured field lets the analytics catch label these uniformly as
 * `http_403` / `http_401` / etc. instead of opaque `Error` / `UnknownError`,
 * which made the upload-failure data unusable in Mixpanel.
 */
class AttachmentUploadHttpError extends Error {
  /** e.g. 'PermissionException' — undefined when the body carries no class. */
  readonly confluenceErrorClass?: string;

  constructor(public readonly status: number, body: string) {
    const detail = extractConfluenceMessage(body);
    super(`Confluence attachment API returned ${status}: ${detail.slice(0, 200)}`);
    this.name = 'AttachmentUploadHttpError';
    this.confluenceErrorClass = parseConfluenceErrorClass(detail);
  }
}

/**
 * Pull the diagnostic part out of a Confluence v1 error body.
 *
 * The v1 API wraps every error in a fixed ~180-char envelope:
 *   {"statusCode":403,"data":{"authorized":true,"valid":true,"errors":[],
 *    "successful":true},"message":"com.atlassian…Exception: <the actual reason>"}
 * Both this error's message and the `error_message` analytics property are
 * capped at 200 chars, so the envelope alone consumed the entire budget and
 * every recorded failure ended mid-class-name ("…api.BadReques"). `http_400`
 * was 21% of failures and completely undiagnosable, and JQL substring matches
 * for the exception class returned zero (#392). Keep the `message` field so
 * the 200 chars are spent on the reason instead of the wrapper.
 */
export function extractConfluenceMessage(body: string): string {
  try {
    const parsed = JSON.parse(body);
    if (typeof parsed?.message === 'string' && parsed.message) return parsed.message;
  } catch {
    // The body may be a TRUNCATED envelope — the app-fallback backend caps the
    // body it relays at 500 chars — so JSON.parse fails on an otherwise
    // well-formed prefix. Salvage the message field textually before giving up.
    const salvaged = /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(body);
    if (salvaged?.[1]) return salvaged[1];
  }
  // Not a Confluence envelope: an HTML error page, a plain-text body, or one
  // of our own backend strings. Keep it as-is.
  return body;
}

/**
 * Low-cardinality Confluence exception class for grouping in Mixpanel, parsed
 * out of the fully-qualified name (`com.atlassian.…api.PermissionException:
 * …` -> `PermissionException`). Undefined when the body carries no class.
 */
export function parseConfluenceErrorClass(detail: string): string | undefined {
  return /(?:^|[.\s])([A-Za-z]+Exception)\b/.exec(detail)?.[1];
}

/**
 * Pull an HTTP status out of an arbitrary thrown value.  Covers three shapes
 * we see in production:
 *   1. `AttachmentUploadHttpError.status` / `ForgeRequestError.status` (our
 *      typed errors — the latter is a non-JSON body from `forgeRequest`)
 *   2. `e.status` (Forge bridge surface on some failures)
 *   3. `e.xhr.status` (legacy XHR-style error)
 * Returns undefined when no status is recoverable.
 */
function extractHttpStatus(e: unknown): number | undefined {
  if (e instanceof AttachmentUploadHttpError || e instanceof ForgeRequestError) return e.status;
  const obj = e as { status?: unknown; xhr?: { status?: unknown } } | null | undefined;
  const candidate = obj?.status ?? obj?.xhr?.status;
  return typeof candidate === 'number' ? candidate : undefined;
}

/**
 * Build a stable, low-cardinality label for the `event_label` field on
 * `attachment_upload_failed`.  Mixpanel aggregates on this — keep it bucketed,
 * not free-form strings.  Examples:
 *   - `http_403`        — Confluence rejected the upload (permissions, etc.)
 *   - `http_404`        — page or content gone
 *   - `non_json_http_502` — `forgeRequest` got a body that wasn't JSON (an
 *                         HTML error/login page) with that status. Kept apart
 *                         from `http_<status>` because the response is a page,
 *                         not a Confluence error envelope.
 *   - `SyntaxError`     — body wasn't JSON on a path that has no status
 *   - `non_error_thrown` — something other than an Error was thrown
 *   - `Error`           — fallback (anonymous Error with no useful name)
 *   - `app_no_access`   — the app-authenticated fallback 404'd, i.e. the APP
 *                         cannot see the page (restricted space it isn't a
 *                         member of). Distinct from a user-side `http_404`,
 *                         which means the parent page isn't published yet and
 *                         is recorded as a skip rather than a failure (#211).
 */
function buildFailureLabel(
  e: unknown,
  httpStatus: number | undefined,
  viaAppFallback = false,
): string {
  if (httpStatus === 404 && viaAppFallback) return 'app_no_access';
  if (e instanceof ForgeRequestError && e.nonJson) return `non_json_http_${e.status}`;
  if (typeof httpStatus === 'number') return `http_${httpStatus}`;
  if (e instanceof Error) return e.name || 'Error';
  return 'non_error_thrown';
}

/**
 * Resolve the host page's real status, for classifying the 404-skip bucket.
 *
 * The skip's whole justification is "the parent page isn't published yet", and
 * the event was meant to carry `content_status` so that a 404 on a *current*
 * page would stand out as a genuine regression rather than hide in the benign
 * bucket. In production that property is undefined on 100% of skipped events:
 * it comes from `forgeGlobal.forgeContext.extension.content.status`, which the
 * surfaces emitting these skips never populate — so the guard rail could not
 * fire and ~1,470 skips/5d sat in one undifferentiated bucket (#392). One v2
 * GET on the failure path (a few hundred a day, not per render) makes it real.
 *
 * Never throws. `forgeRequest` does not check `res.ok`, so a missing page comes
 * back as a v2 error envelope rather than an exception — hence the explicit
 * `errors[].status` check. Anything unresolvable degrades to 'unknown'; the
 * classification is diagnostic only and must never affect the upload outcome.
 */
async function resolvePageStatus(pageId: string | undefined): Promise<string> {
  if (!pageId) return 'unknown';
  try {
    const page = await global.apWrapper.request(`/api/v2/pages/${pageId}`);
    if (typeof page?.status === 'string' && page.status) return page.status;
    if (page?.errors?.[0]?.status === 404) return 'not_found';
    return 'unknown';
  } catch (e) {
    return extractHttpStatus(e) === 404 ? 'not_found' : 'unknown';
  }
}

/**
 * The editor owns its PNG until the background worker records the outcome.
 * A viewer must not replace that attempt with its own "generating" state.
 * Bound the wait for abandoned attempts. The attachment itself, never a
 * cached success flag, decides whether backfill is still needed.
 */
async function awaitMermaidWriter(pageId: string, id: string) {
  const { requestConfluence } = await import('@forge/bridge');
  const lifetime = 30_000;
  const deadline = Date.now() + lifetime;
  for (let delay = 250; ; delay = Math.min(delay * 2, 4000)) {
    const state = await readPngState((path: string) => requestConfluence(path), pageId, id);
    if (state.kind === 'error') return { expectedVersion: undefined };
    if (state.kind === 'absent') return { expectedVersion: null };
    if (state.kind !== 'ok' || state.value.state !== 'generating'
      || Date.now() - state.value.updatedAt >= lifetime) return { expectedVersion: state.version };
    if (Date.now() >= deadline) return null; // another active writer took over
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}

/**
 * Try to get existing attachment for current macro.
 * Returns the attachment with highest version number, or false if none found.
 */
async function tryGetAttachment(identifierOverride?: string): Promise<AttachmentWithLinks | false> {
  const pageId = await global.apWrapper._getCurrentPageId();
  const identifier = identifierOverride ?? await getIdentifier();
  const attachmentName = attachmentNameByIdentifier(identifier!);
  // A rate-limited lookup (429) must throw: read as "no attachment" it sends a
  // create that meets the existing name and adds to the limit. A JSON error of
  // any other status still goes on to the create.
  const attachments = await global.apWrapper.getAttachmentsV2(pageId, { filename: attachmentName }, { throwOnHttpError: true })
    .catch((e) => {
      if (e instanceof ForgeRequestError && !e.nonJson && e.status !== 429) return [];
      throw e;
    }) as AttachmentWithLinks[];
  const descending = attachments.sort((a, b) => (b.version?.number ?? 0) - (a.version?.number ?? 0));
  return descending.length > 0 && descending[0];
}

/** v1 answer for "a new attachment with this name already exists" (#75). */
const SAME_FILE_NAME_RE = /Cannot add a new attachment with same file name/i;

function isSameFileNameError(e: unknown): boolean {
  return e instanceof AttachmentUploadHttpError && e.status === 400 && SAME_FILE_NAME_RE.test(e.message);
}

/** Wait before the second v2 re-read; long enough for the v2 index to catch up. */
export const SAME_NAME_V2_REREAD_DELAY_MS = 1500;

/** Re-read immediately after the create conflict, then once after the index catch-up delay. */
async function findAttachmentViaV2(
  pageId: string,
  attachmentName: string,
  progress: AttachmentWriteProgress,
): Promise<AttachmentWithLinks | 'no_match' | 'lookup_failed'> {
  let lookupFailed = false;
  progress.lookupHttpStatus = 200;
  const read = async () => {
    const found = await global.apWrapper.getAttachmentsV2(pageId, { filename: attachmentName }, { throwOnHttpError: true })
      .catch((e) => {
        lookupFailed = true;
        progress.lookupHttpStatus = extractHttpStatus(e);
        return [];
      }) as AttachmentWithLinks[];
    return found
      .filter((a) => a?.id && (!a.title || a.title === attachmentName))
      .sort((a, b) => (b.version?.number ?? 0) - (a.version?.number ?? 0))[0];
  };
  const first = await read();
  if (first) return first;
  await new Promise((resolve) => setTimeout(resolve, SAME_NAME_V2_REREAD_DELAY_MS));
  return (await read()) ?? (lookupFailed ? 'lookup_failed' : 'no_match');
}

/**
 * Turn the raw upload response into AttachmentMeta, surfacing the two
 * "HTTP 200 with an error wrapped in the body" shapes the v1 API produces:
 *   - draft page:  {"statusCode":404,"message":"… status : draft"}  → DraftPageError
 *   - wrapped 4xx: {"statusCode":403, …}                            → AttachmentUploadHttpError
 * The wrapped-status check now covers BOTH the new-attachment and new-version
 * paths, so a 200-wrapped 403 on either path reaches the app fallback
 * (previously only the new-attachment path looked, so wrapped-403s on updates
 * slipped through uncaught).
 */
export function parseUploadResult(
  response: ApiResponse,
  target: UploadTarget,
  effectiveHash: string,
): AttachmentMeta {
  // Parse defensively: the new-version `/data` endpoint can return a non-JSON
  // body (e.g. plain "success"), so an unparseable body just means there's no
  // wrapped error to surface — not a failure on its own.
  let parsed: any;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    parsed = undefined;
  }

  if (parsed) {
    // Option B: Confluence v1 wraps a 404 in a 200 body when the page is a draft.
    if (parsed.statusCode === 404 && String(parsed.message ?? '').includes('status : draft')) {
      throw new DraftPageError(response.body);
    }
    // Generalisation: any wrapped 4xx/5xx in a 200 body becomes a typed HTTP
    // error so the `http_<status>` label applies and the 401/403 fallback fires.
    if (typeof parsed.statusCode === 'number' && parsed.statusCode >= 400) {
      throw new AttachmentUploadHttpError(parsed.statusCode, response.body);
    }
  }

  // A new version reuses the known id + the version we're bumping to; the v1
  // `/data` response doesn't need parsing for the id.
  if (target.isUpdate) {
    return { attachmentId: target.attachmentId!, versionNumber: target.versionNumber, hash: effectiveHash };
  }

  // A brand-new attachment must yield its id from the v1 results envelope.
  const results = parsed?.results ?? parsed?.data?.results;
  if (!results?.length) {
    throw new Error(`Upload succeeded but response has no results: ${response.body}`);
  }
  return { attachmentId: results[0].id as string, versionNumber: 1, hash: effectiveHash };
}

/**
 * Recover a viewer-only 401/403 (issue #166) by re-running the COMPLETE write
 * — attachment data AND the metadata-comment PUT — server-side as the *app*,
 * via the `/forge-upload-attachment` Cloudflare remote (which receives the app
 * system token as `x-forge-oauth-system`). The app holds
 * `write:attachment:confluence`, so it succeeds where the viewer was denied.
 *
 * A backend `{ ok:false }` is surfaced as AttachmentUploadHttpError so the
 * outer analytics catch labels it `http_<status>` exactly like the direct
 * path — Mixpanel queries stay agnostic to which path produced the failure.
 */
async function uploadAttachmentViaApp(
  pageId: string,
  target: UploadTarget,
  file: File,
  effectiveHash: string,
  opts?: { async?: boolean },
  attemptId?: string,
  progress?: AttachmentWriteProgress,
): Promise<AttachmentMeta> {
  const dataBase64 = await blobToBase64(file);
  // The backup is named after the id the macro refers to. When that diagram is
  // gone and a copy on this page stands in, the backend checks the copy.
  const contentId = recoveredContentId(file.name.replace(/^zenuml-|\.(png|json)$/g, ''));
  let raw: unknown;
  try {
    raw = await callRemote('/forge-upload-attachment', 'POST', {
      pageId,
      ...(target.attachmentId ? { attachmentId: target.attachmentId } : {}),
      attachmentName: file.name,
      ...(isEditingHostPage() ? { editing: true } : {}),
      ...(contentId ? { contentId } : {}),
      hash: effectiveHash,
      versionNumber: target.versionNumber,
      ...(attemptId ? { pngAttemptId: attemptId } : {}),
      dataBase64,
      contentType: file.type,
      // Async mode: the backend acks after validation and completes the write
      // in waitUntil (survives editor teardown). See createAttachmentIfContentChanged.
      ...(opts?.async ? { async: true } : {}),
    });
  } catch (e) {
    // callRemote throws on a non-2xx transport response (e.g. the function
    // itself 500'd); normalise so the failure is labelled consistently.
    throw new AttachmentUploadHttpError(extractHttpStatus(e) ?? 0, `app fallback transport error: ${(e as Error)?.message ?? e}`);
  }
  const result: any = typeof raw === 'string' ? JSON.parse(raw) : raw;
  if (progress && typeof result?.lookupStatus === 'number') progress.lookupHttpStatus = result.lookupStatus;
  if (!result?.ok) {
    throw new AttachmentUploadHttpError(
      typeof result?.status === 'number' ? result.status : 0,
      String(result?.body ?? 'app fallback failed'),
    );
  }
  // Async mode acks with { ok:true, queued:true } — the real attachmentId
  // isn't known yet (the write happens server-side after the response). Return
  // the snapshot version and an empty id; callers use this only for telemetry.
  return {
    attachmentId: String(result.attachmentId ?? target.attachmentId ?? ''),
    versionNumber: typeof result.versionNumber === 'number' ? result.versionNumber : target.versionNumber,
    hash: effectiveHash,
  };
}

/**
 * Update attachment properties (metadata) after upload.
 */
async function updateAttachmentProperties(pageId: string, attachmentMeta: AttachmentMeta): Promise<void> {
  const result: any = await makeRequest(buildPutRequestToUpdateAttachmentProperties(
    pageId,
    attachmentMeta.attachmentId,
    attachmentMeta.versionNumber,
    attachmentMeta.hash
  ));
  // The v1 POST can answer HTTP 200 with the failure wrapped in the body
  // ({"statusCode":403,…}, see parseUploadResult); apply the same check to the
  // PUT's parsed body in case the v1 properties endpoint does the same. A
  // successful PUT returns the attachment object, which has no `statusCode`.
  if (typeof result?.statusCode === 'number' && result.statusCode >= 400) {
    throw new AttachmentUploadHttpError(result.statusCode, JSON.stringify(result));
  }
}

/** Filled in by writeAttachment as it goes, so a caller can read it after a throw. */
export interface AttachmentWriteProgress {
  /** Set when the viewer's POST was denied and the app wrote (or tried to). */
  fallbackFromStatus?: number;
  /** Both reads missed, or at least one failed and neither found a match. */
  sameNameRecoveryOutcome?: 'no_match' | 'lookup_failed';
  /** `lookup_http_status` on the outcome events (see analytics/types.ts). */
  lookupHttpStatus?: number;
}

export interface AttachmentWriteResult {
  meta: AttachmentMeta;
  /** The target actually written; differs from the input after a same-name recovery. */
  target: UploadTarget;
  viaAppFallback: boolean;
  /** Set when the create POST hit v1's "same file name" 400 and we recovered (#75). */
  recoveredFrom?: 'same_name_400';
  /** Another writer already stored this exact comment: nothing more was written. */
  skippedDuplicate: boolean;
}

/** A new version of `existing`, or a new attachment when there is none. */
export function uploadTargetFor(
  pageId: string,
  existing?: { id: string; version?: { number?: number } },
): UploadTarget {
  const base = buildAttachmentBasePath(pageId);
  return existing
    ? { isUpdate: true, attachmentId: existing.id, versionNumber: (existing.version?.number ?? 0) + 1, uri: `${base}/${existing.id}/data` }
    : { isUpdate: false, versionNumber: 1, uri: base };
}

/**
 * Write one page attachment (the PNG backup and the JSON source snapshot):
 * as the viewing user, recovering a "same file name" 400 on a create, and,
 * when `appFallback` is set, rerunning a denied (401/403) data POST as the app.
 * `effectiveHash` is the comment written and the key a same-name re-read
 * compares. Throws the final error; `progress` says whether the app was tried.
 */
export async function writeAttachment(
  w: {
    pageId: string;
    target: UploadTarget;
    file: File;
    effectiveHash: string;
    appFallback: boolean;
    attemptId?: string;
    onAppFallbackStart?: (status: number) => void;
  },
  progress: AttachmentWriteProgress = {},
): Promise<AttachmentWriteResult> {
  const { pageId, file, effectiveHash } = w;
  const attachmentName = file.name;
  const base = buildAttachmentBasePath(pageId);
  let target = w.target;
  let meta: AttachmentMeta;
  let recoveredFrom: 'same_name_400' | undefined;
  let skippedDuplicate = false;
  // Only a denied data POST can rerun the whole write as the app.
  let stage: 'post' | 'put' = 'post';
  const postAndParse = async (t: UploadTarget): Promise<AttachmentMeta> =>
    parseUploadResult(await postAttachmentAsUser(t.uri, effectiveHash, file), t, effectiveHash);
  try {
    try {
      meta = await postAndParse(target);
    } catch (createError) {
      // Another writer can take the name after the existence check. Only a
      // create conflict enters recovery, and only a match can become an update.
      if (target.isUpdate || !isSameFileNameError(createError)) throw createError;
      const existing = await findAttachmentViaV2(pageId, attachmentName, progress);
      if (typeof existing === 'string') {
        progress.sameNameRecoveryOutcome = existing;
        throw createError;
      }
      recoveredFrom = 'same_name_400';
      if (existing.comment === effectiveHash) {
        // A racing writer (#75) stored this exact content first; uploading
        // again would add a byte-identical version.
        skippedDuplicate = true;
        target = { isUpdate: true, attachmentId: existing.id, versionNumber: existing.version?.number ?? 0, uri: `${base}/${existing.id}/data` };
        meta = { attachmentId: existing.id, versionNumber: target.versionNumber, hash: effectiveHash };
      } else {
        target = uploadTargetFor(pageId, existing);
        meta = await postAndParse(target);
      }
    }
    stage = 'put';
    if (!skippedDuplicate) await updateAttachmentProperties(pageId, meta);
  } catch (e) {
    // Viewer-only users (issue #166) lack attachment-write permission on the
    // page even though the app does. On 401/403 — whether a real HTTP status
    // or a 200-wrapped statusCode — re-run the WHOLE write (data + the
    // properties PUT) server-side as the app. Every other failure (network,
    // 5xx, parse) re-throws so we don't burn the Forge remote on cases the
    // app can't fix anyway.
    // Only a denied POST qualifies. Once the POST succeeded the attachment
    // (new) or its next version (update) already exists, so rerunning the
    // write as the app would be rejected as a duplicate name (create) or add
    // an extra version whose PUT conflicts (update). A 401/403 on the
    // properties PUT therefore re-throws and is recorded as a labelled
    // failure instead (#801).
    if (!(w.appFallback && stage === 'post' && e instanceof AttachmentUploadHttpError && (e.status === 401 || e.status === 403))) {
      throw e;
    }
    progress.fallbackFromStatus = e.status;
    w.onAppFallbackStart?.(e.status);
    meta = await uploadAttachmentViaApp(pageId, target, file, effectiveHash, undefined, w.attemptId, progress);
    return {
      meta, target, viaAppFallback: true, skippedDuplicate: false,
      ...(recoveredFrom ? { recoveredFrom } : {}),
    };
  }
  return {
    meta, target, viaAppFallback: false, skippedDuplicate,
    ...(recoveredFrom ? { recoveredFrom } : {}),
  };
}

// ============================================================================
// Main Export
// ============================================================================

/**
 * Create or update attachment if diagram content has changed.
 * Uses MD5 hash to detect content changes.
 *
 * Guards against concurrent execution to prevent 409/503 errors when
 * multiple 'diagramLoaded' events fire simultaneously.
 *
 * `diagramType` is optional — when callers pass it (zenuml/mermaid/graph/openapi/embed)
 * it flows into the analytics events so we can correlate per diagram type.
 *
 * Emits the following events alongside the existing `upload_attachment`:
 *   - `attachment_upload_succeeded` (event_label: 'created' | 'updated', plus version_number)
 *   - `attachment_upload_failed`    (event_label: failure reason, plus error fields)
 * Each carries the same join keys (page_id, custom_content_id, cloud_id, ...)
 * used by the backend `macro_export_*` events in src/export.js.
 *
 * `_succeeded` gives us a denominator for computing the true upload failure rate.
 */
async function createAttachmentIfContentChanged(
  content: string,
  diagramType?: string,
  opts?: { customContentId?: string; fromSave?: boolean; backgroundRetry?: boolean },
): Promise<void> {
  const hash = md5(content);
  const ctx = await buildUploadContext(hash, diagramType);
  // #212: the editor save path passes the just-saved customContentId explicitly,
  // because for a NEW macro the editor context doesn't carry it yet. When
  // provided it overrides every id source below (guard, lookup, telemetry) so
  // the attachment lands under the correct `zenuml-<id>.png` name.
  const overrideId = opts?.customContentId;
  if (overrideId) {
    ctx.custom_content_id = overrideId;
    ctx.attachment_name = `zenuml-${overrideId}.png`;
  }

  // ZEN-1170 Defect 1: central guard for legacy macros that have no
  // customContentId yet. getIdentifier() / the attachment naming chain
  // derives the filename from context.extension.config.customContentId;
  // without one, every legacy macro on every page would write/lookup
  // `zenuml-undefined.png` and collide. Skip the entire attachment write
  // — the next save migrates the macro and subsequent calls write the
  // correctly-named attachment. Centralised here so embed/swagger/other
  // viewer call sites are covered without per-caller guards.
  // ADR-0013 (review item 11): a flagged macro has no id in its config;
  // getIdentifier (behind ctx.custom_content_id) resolved it by draftKey.
  const resolvedCustomContentId = overrideId ?? resolveEffectiveCustomContentId(forgeGlobal.forgeContext) ?? ctx.custom_content_id;
  // A Connect-era macro ({uuid, updatedAt}, no id) that the viewer recovered
  // from its legacy storage: back it up as zenuml-<uuid>.png so PDF/Word/email
  // export can show it (src/lib/legacyMacroUuid.js). A valid UUID is required,
  // so the zenuml-undefined.png collision the guard exists for cannot return.
  const legacyUuid = resolvedCustomContentId ? undefined : legacyMacroUuid(forgeGlobal.forgeContext?.extension?.config);
  const macroCustomContentId = resolvedCustomContentId ?? legacyUuid;
  if (!macroCustomContentId) {
    return;
  }
  // A legacy macro is backed up only when this iframe restored its diagram from
  // storage on THIS page (legacyBackupEligibility.ts): never a cross-page copy,
  // never a starter example shown because the data was not found, never empty.
  if (legacyUuid && (!isLegacyRestoredOnThisPage(legacyUuid) || !content?.trim())) {
    return;
  }
  // The identifier the lookup and the upload name use. For a legacy macro it
  // is the uuid; getIdentifier() would return undefined there.
  const identifierOverride = overrideId ?? legacyUuid;
  if (legacyUuid) {
    ctx.attachment_name = attachmentNameByIdentifier(legacyUuid);
    ctx.legacy_uuid = legacyUuid;
  }

  // The guard above used to do double duty. It read only
  // `extension.config.customContentId`, which is unset in a dashboard modal
  // ("My API Documents" → View/Edit — the surface forge-swagger-editor calls
  // `isDashboardEdit`), so those modals returned early as a side effect of the
  // id being empty. Widening the read to resolveEffectiveCustomContentId is
  // right for the pasted-macro case, but it also makes the id non-empty there,
  // and a dashboard modal has NO page: the upload would have nowhere to land
  // and would only produce a failing request plus attachment_upload_failed
  // noise on a path that was previously silent. Check page context explicitly,
  // so that surface still returns early for its own stated reason.
  let attachmentPageId = '';
  try {
    attachmentPageId = await global.apWrapper._getCurrentPageId();
  } catch {
    attachmentPageId = '';
  }
  if (!attachmentPageId) {
    return;
  }

  // A diagram that lives on another page is backed up here by editors and the
  // current publisher (src/lib/pageBackupRule.ts). Two cases are on this page by
  // construction: a save, which creates a new record for a diagram of another
  // page (saveCustomContentV2), and a legacy macro (checked above).
  const home = loadedBackupHome(macroCustomContentId);
  const scope = opts?.fromSave || legacyUuid ? 'here' : pageBackupScopeHere(attachmentPageId, home);

  // Ensure this method will NOT be called multiple times at the same time.
  // There's an issue when diagram is edited through page edit, multiple 'diagramLoaded'
  // events are fired afterwards, thus multiple calls to this method at (almost) same time,
  // caused 409 or 503 error.
  if (window.createAttachmentInProgress) {
    return;
  }

  // Option A: skip if the page is still a draft.
  // `isDisplayMode()` in ApWrapper2 returns true for inline-preview iframes (not modal),
  // so callers fire this function before the user has published the page.
  // The v1 attachment API only accepts status=current pages — a draft page returns a
  // wrapped 404 body, causing a misleading "no results" error downstream.
  if (forgeGlobal.forgeContext?.extension?.content?.status === 'draft') {
    if (opts?.fromSave) {
      const startedAt = Date.now();
      await recordPngState(attachmentPageId, macroCustomContentId, 'waiting_for_publish',
        crypto.randomUUID(), startedAt, hash, undefined, 'editor', true);
    }
    return;
  }

  // A recent 429 on this site means Confluence is rate-limiting this user's
  // requests; a view-time backfill now would only add to them. Defer it: the
  // first view after the cooldown retries. The save-time write is a single
  // user action, so it always tries.
  const rateLimitSite = getCloudId() ?? 'unknown';
  const cooldownRemainingMs = opts?.fromSave ? 0 : rateLimitCooldownRemainingMs(rateLimitSite);
  if (cooldownRemainingMs > 0) {
    trackAnalyticsEvent('attachment_upload_deferred', {
      feature_area: 'macro', surface: 'viewer',
      page_id: ctx.page_id, custom_content_id: resolvedCustomContentId,
      attachment_name: ctx.attachment_name,
      cooldown_remaining_ms: cooldownRemainingMs,
    });
    return;
  }

  // View-time backup only: a page where this account's upload, and the app
  // fallback after it, was refused with a 403 PermissionException in the last
  // 24 h is not retried (utils/attachment/permissionDenialMemo.ts). The save-time
  // write is a single user action, so it always tries.
  const accountId = forgeGlobal.forgeContext?.accountId;
  const denialKey: DenialKey | undefined = !opts?.fromSave && accountId
    ? { siteKey: rateLimitSite, pageId: attachmentPageId, accountId }
    : undefined;

  // Set when this call leads the page's upload attempt for denialKey
  // (utils/attachment/permissionDenialFlight.ts); settled in the finally.
  let denialFlight: DenialFlight | undefined;
  let permissionDenied = false;
  // The user-side write got a 401/403 and the app fallback then failed for
  // another reason: every other macro would repeat the user-side 401/403, so
  // they skip for the rest of this page load (no 24 h memo).
  let fallbackFailed = false;
  let uploadAllowed = false;

  window.createAttachmentInProgress = true;

  // Set once the user-side write 401/403s and the app-authenticated fallback is
  // attempted. Everything recorded after that point describes the APP's write,
  // not the user's — which changes both how a 404 must be classified (see the
  // catch below) and what the recorded status means. Stamped onto
  // `attachment_upload_failed` so the two populations are separable in
  // Mixpanel instead of only recoverable by count-matching against
  // `attachment_upload_app_fallback_started` at 10% sampling (#392).
  const writeProgress: AttachmentWriteProgress = {};
  // The write this attempt makes (new attachment or new version), for the
  // denial kind a 401/403 records in the PNG state.
  let uploadIsUpdate: boolean | undefined;
  const pngAttemptId = crypto.randomUUID();
  const pngStartedAt = Date.now();
  let pngAttemptStarted = false;
  let pngCaptureCompleted = false;

  try {
    if (scope === 'not_editing' && !(await editingOrPublishing(attachmentPageId))) return;
    const attachment = await tryGetAttachment(identifierOverride);
    // metaKey encodes content, diagramType, and a version token so that:
    // (a) existing pre-iTXt attachments get one forced re-upload to backfill
    //     the embedded source chunk, and (b) type changes with same content
    //     still trigger a re-upload (diagramType in key).
    // uploadAttachment always stores metaKey as the comment (iTXt is best-effort),
    // preventing infinite re-uploads when toPng() returns a non-PNG blob.
    // When diagramType is absent injection is skipped, so no version token.
    const metaKey = diagramType ? `${hash}|${diagramType}|itxt:v1` : hash;
    if (!attachment || metaKey !== attachment.comment) {
      if (scope !== 'here' && !(await mayWritePageBackup(attachmentPageId, macroCustomContentId, home))) return;
      // Denial already known: this page load first (memory, then the macro
      // iframes' shared in-flight attempt), then the 24 h localStorage memo.
      // Several macros on one page start together; only the first uploads,
      // the others wait for its result (permissionDenialFlight.ts).
      const check = denialKey ? await checkUploadDenial(denialKey) : undefined;
      denialFlight = check?.flight;
      const denial = check?.denial;
      if (denialKey && denial) {
        trackAnalyticsEvent('attachment_upload_suppressed', {
          feature_area: 'macro', surface: 'viewer',
          page_id: ctx.page_id, custom_content_id: resolvedCustomContentId,
          attachment_name: ctx.attachment_name,
          suppress_reason: denial.reason,
          suppress_source: denial.source,
          ...(denial.reason === 'permission_denied' ? { http_status: 403 } : {}),
          suppressed_count: noteSuppressedRetry(denialKey),
          denied_age_ms: Date.now() - denial.deniedAt,
        });
        return;
      }
      const mermaidBackfill = diagramType === 'mermaid' && !opts?.fromSave;
      // An earlier 401/403 this PNG still remembers. If this attempt lands, the
      // success event says so and how long the backup was missing or stale.
      let previousDenial: ReturnType<typeof pngStateDenial> = null;
      const beginAttempt = async (expectedVersion?: number | null) => {
        const result = await recordPngState(attachmentPageId, macroCustomContentId, 'generating',
          pngAttemptId, pngStartedAt, hash, undefined, opts?.fromSave ? 'editor' : 'viewer', true, expectedVersion,
          { onPrevious: (value) => { previousDenial = pngStateDenial(value) ?? previousDenial; } });
        pngAttemptStarted = result === 'written';
        return result;
      };
      if (!mermaidBackfill) await beginAttempt();
      const isUpdate = Boolean(attachment);
      const pageId = await global.apWrapper._getCurrentPageId();
      const identifier = identifierOverride ?? await getIdentifier();
      const attachmentName = attachmentNameByIdentifier(identifier!);
      let target = uploadTargetFor(pageId, attachment || undefined);
      uploadIsUpdate = target.isUpdate;

      trackEvent('version:' + target.versionNumber, 'upload_attachment', 'export', ctx);

      // Render once — the same PNG bytes feed the user attempt AND the fallback.
      const captureStartedAt = performance.now();
      const { blob, effectiveHash } = await renderAttachmentPng(
        hash, content, diagramType, opts?.fromSave ? 'editor' : 'viewer');
      pngCaptureCompleted = true;
      // Publish timing: only the save-time capture is on the publish path (a
      // view-time backfill is not), and only a produced PNG is timed — a failed
      // capture throws above and records nothing.
      if (opts?.fromSave) recordPublishStep('attachment_capture_ms', captureStartedAt);

      // Save-time path (perf/publish-async-backup): the editor blocks its
      // dialog close on this write only because view.submit tears down the
      // iframe. Hand the PNG to the backend in async mode — it acks after
      // validation and finishes the Confluence POST+PUT in waitUntil, which
      // survives the teardown. So the client blocks on capture + a fast ack
      // (~1.5–3.5s) instead of capture + the full upload (~3–8s). The user is
      // the page editor here, so the app-token read-check always passes.
      if (opts?.fromSave) {
        await uploadAttachmentViaApp(pageId, target, new File([blob], attachmentName, { type: 'image/png' }), effectiveHash, { async: true }, pngAttemptId);
        // Not "succeeded": the write completes server-side after we return, so
        // this is a queued signal. The view-time backfill + downstream
        // macro_export_* events measure the ultimate outcome.
        trackEvent(isUpdate ? 'updated' : 'created', 'attachment_upload_queued', 'export', {
          ...ctx,
          version_number: target.versionNumber,
          from_save: true,
        });
        return;
      }

      if (mermaidBackfill) {
        // Capture is speculative. Decide ownership against the state at
        // commit time, including when page properties are unavailable.
        const claim = await awaitMermaidWriter(pageId, macroCustomContentId);
        if (!claim) return;
        if (/^\d+$/.test(macroCustomContentId)) {
          const { requestConfluence } = await import('@forge/bridge');
          if (!await currentMermaidBackup(macroCustomContentId, hash, path => requestConfluence('/wiki' + path))) return;
        }
        const latest = await tryGetAttachment(identifierOverride);
        if (latest && (latest.comment === effectiveHash || !attachment
          || latest.id !== attachment.id || latest.version?.number !== attachment.version?.number)) return;
        target = uploadTargetFor(pageId, latest || undefined);
        uploadIsUpdate = target.isUpdate;
        // A read-only viewer can still use the app fallback. Only an
        // observed competing claim invalidates the attachment snapshot.
        if (await beginAttempt(claim.expectedVersion) === 'superseded') return;
      }

      const written = await writeAttachment({
        pageId, target, effectiveHash, attemptId: pngAttemptId,
        file: new File([blob], attachmentName, { type: 'image/png' }),
        // A legacy uuid-only backup is written only with the viewer's own
        // permission: the app never adds a new file name to a page on behalf
        // of a user who cannot write attachments there.
        appFallback: !legacyUuid,
        onAppFallbackStart: (status) => {
          // Emit BEFORE the fallback call so attempts are counted even when the
          // backend itself throws. `fallback_from_status` is the headline join.
          trackEvent(`http_${status}`, 'attachment_upload_app_fallback_started', 'export', {
            ...ctx,
            fallback_from_status: status,
          });
        },
      }, writeProgress);
      const { meta: attachmentMeta, viaAppFallback, recoveredFrom, skippedDuplicate } = written;
      target = written.target;
      if (viaAppFallback) {
        trackEvent(`http_${writeProgress.fallbackFromStatus}`, 'attachment_upload_app_fallback_succeeded', 'export', {
          ...ctx,
          fallback_from_status: writeProgress.fallbackFromStatus,
          fallback_attachment_id: attachmentMeta.attachmentId,
        });
      }

      uploadAllowed = true;
      // Success path — gives us a denominator for `_failed` and tells the
      // `created` vs `updated` story. Emit only once the write (and its
      // properties PUT) really landed, whether via the user or the app path.
      trackEvent(target.isUpdate ? 'updated' : 'created', 'attachment_upload_succeeded', 'export', {
        ...ctx,
        version_number: attachmentMeta.versionNumber,
        attachment_id: attachmentMeta.attachmentId,
        via_app_fallback: viaAppFallback,
        ...(recoveredFrom ? { recovered_from: recoveredFrom, recovered_read_via: 'v2' } : {}),
        ...(skippedDuplicate ? { skipped_duplicate: true } : {}),
        ...(writeProgress.lookupHttpStatus !== undefined ? { lookup_http_status: writeProgress.lookupHttpStatus } : {}),
        ...(opts?.fromSave ? { from_save: true } : {}),
        ...recoveryProps(previousDenial),
      });
      await recordPngState(pageId, macroCustomContentId, 'ready', pngAttemptId,
        pngStartedAt, hash, attachmentMeta.attachmentId, opts?.fromSave ? 'editor' : 'viewer');
    }
  } catch (e: any) {
    const httpStatus = extractHttpStatus(e);
    const fallbackFromStatus = writeProgress.fallbackFromStatus;
    const viaAppFallback = fallbackFromStatus !== undefined;
    // Only failures that say the write cannot work for anyone on this page:
    // no response, a 5xx, or the app also lacking access (401/403/404). A 413
    // (this PNG is too large) or another 4xx is about this attachment only.
    fallbackFailed = viaAppFallback && (
      !httpStatus || httpStatus >= 500 || [401, 403, 404, 429].includes(httpStatus));
    // 429: Confluence is rate-limiting this user. The write did not fail, it
    // was refused for now, and the next view after the cooldown retries it.
    // Start the site-wide cooldown so the other macros' backfills stand down
    // too, and record it as its own outcome rather than a failure.
    if (httpStatus === 429) {
      const cooldown = startRateLimitCooldown(
        rateLimitSite,
        e instanceof ForgeRequestError ? e.retryAfter : undefined,
      );
      if (pngAttemptStarted) await recordPngState(attachmentPageId, macroCustomContentId,
        'upload_failed', pngAttemptId, pngStartedAt, hash, undefined, opts?.fromSave ? 'editor' : 'viewer');
      trackAnalyticsEvent('attachment_upload_rate_limited', {
        feature_area: 'macro', surface: opts?.fromSave ? 'editor' : 'viewer',
        page_id: ctx.page_id, custom_content_id: resolvedCustomContentId,
        attachment_name: ctx.attachment_name,
        http_status: 429,
        failed_request: e instanceof ForgeRequestError ? e.endpoint
          : e instanceof AttachmentUploadHttpError ? 'POST attachment data' : 'unknown',
        ...(writeProgress.lookupHttpStatus !== undefined ? { lookup_http_status: writeProgress.lookupHttpStatus } : {}),
        retry_after_source: cooldown.source,
        ...(cooldown.retryAfterS !== undefined ? { retry_after_s: cooldown.retryAfterS } : {}),
        cooldown_ms: cooldown.cooldownMs,
      });
      return;
    }
    // A 404 on the attachment POST means the parent page is not (yet) an
    // addressable published v1 content: it's an unpublished/draft/uncommitted
    // page. This reaches us in three shapes, all of which are the SAME benign
    // situation:
    //   - DraftPageError            — 200-wrapped {"statusCode":404,… "status : draft"}
    //   - AttachmentUploadHttpError(404) via parseUploadResult — the generic
    //     200-wrapped {"statusCode":404,… "NotFoundException"} (the shape that
    //     dominates production; the narrow "status : draft" match missed it)
    //   - AttachmentUploadHttpError(404) via makeRequest — a real HTTP 404
    // The app cannot attach to a non-published parent, and the next *published*
    // view backfills the PNG, so this is NOT a hard upload failure. Counting it
    // as `http_404` mislabeled ~5k events/month (62% of mermaid's "failures"),
    // buried the real upload-failure signal, and the re-throw spammed the
    // console on every draft re-render. Record it as a low-severity skip (10%
    // sampled, see eventSampling.ts) carrying content_status/content_type so we
    // keep a denominator AND can catch a real regression.
    //
    // The benign reading holds ONLY for a 404 the *user's* write produced.
    // Once the app-authenticated fallback has run, a 404 is the app saying it
    // cannot see the page at all (a space the app isn't a member of) — the
    // dominant failure mode of the fallback, 59% of its failures per #211.
    // Skipping those buried the single most common way the fallback fails, so
    // a post-fallback 404 falls through to the genuine-failure path below and
    // is labelled `app_no_access` there (#392).
    //
    // A non-JSON 404 (ForgeRequestError) is not that situation either: it is an
    // HTML page, not Confluence's NotFound envelope, so it stays a failure.
    //
    // A JSON-status 404 (ForgeRequestError with nonJson false) can only come from
    // the properties PUT after the user's POST succeeded, so the parent exists:
    // it is not the unpublished-parent case either.
    const isForgeRequestError = e instanceof ForgeRequestError;
    const isNonJsonResponse = e instanceof ForgeRequestError && e.nonJson;
    if (e instanceof DraftPageError || (httpStatus === 404 && !viaAppFallback && !isForgeRequestError)) {
      if (pngAttemptStarted) await recordPngState(attachmentPageId, macroCustomContentId,
        'waiting_for_publish', pngAttemptId, pngStartedAt, hash, undefined, opts?.fromSave ? 'editor' : 'viewer');
      // Both branches are the 404-class skip; DraftPageError carries no numeric
      // status of its own, so normalise to 404 for a consistent denominator.
      // `content_status` is resolved from the API rather than taken from the
      // (empty) extension context, so 'current' here really does mean "the
      // parent IS published" — the regression signal this bucket promised.
      trackEvent(
        e instanceof DraftPageError ? 'draft_page' : 'unpublished_parent',
        'attachment_upload_skipped',
        'export',
        {
          ...ctx,
          http_status: httpStatus ?? 404,
          content_status: ctx.content_status ?? await resolvePageStatus(ctx.page_id),
        },
      );
      return;
    }
    // ToPngError: diagram is empty or not yet rendered. The Viewer already shows
    // an empty state for blank diagrams. Skip the upload — don't count as a
    // failure.
    if (e instanceof ToPngError) {
      if (pngAttemptStarted) await recordPngState(attachmentPageId, macroCustomContentId,
        'generation_failed', pngAttemptId, pngStartedAt, hash, undefined, opts?.fromSave ? 'editor' : 'viewer');
      // ADR-0013 batch 1 (G4): no toast; retry once in the background after
      // the render has had time to settle. A later view retries again.
      if (!opts?.backgroundRetry && content?.trim() && (await isLocalFirstSyncEnabled())) {
        setTimeout(() => {
          void createAttachmentIfContentChanged(content, diagramType, { ...opts, backgroundRetry: true }).catch(() => undefined);
        }, BACKUP_CAPTURE_RETRY_MS);
      }
      return;
    }
    if (pngAttemptStarted) await recordPngState(attachmentPageId, macroCustomContentId,
      !pngCaptureCompleted ? 'generation_failed' : httpStatus === 401 || httpStatus === 403 ? 'upload_denied' : 'upload_failed',
      pngAttemptId, pngStartedAt, hash, undefined, opts?.fromSave ? 'editor' : 'viewer', false, undefined,
      uploadIsUpdate === undefined ? {} : { deniedKind: uploadIsUpdate ? 'update' : 'create' });
    // The function still throws (callers wrap this in try/catch already), but we
    // now record the failure with full join-key context so it can be correlated
    // with the backend `macro_export_failed` event.
    //
    // event_label is the headline grouping in Mixpanel — it MUST be low
    // cardinality. Prior version emitted `e.name` which collapsed 70% of fails
    // to `UnknownError` (any non-Error throwable) and another 24% to bare
    // `Error` (anonymous `new Error(...)`), losing the HTTP status hidden in
    // the message. Use `http_<status>` when we can recover it.
    const errorName = (e instanceof Error && e.name) ? e.name : (e == null ? 'null' : typeof e);
    const errorMessageText = errorMessage(e);
    const label = buildFailureLabel(e, httpStatus, viaAppFallback);
    // Explicit 'none' rather than omission — see NO_CONFLUENCE_ERROR_CLASS in
    // SnapshotAttachment.ts. An absent property cannot be told apart from an
    // unparseable class, nor from an event that predates this field.
    const confluenceErrorClass =
      (e instanceof AttachmentUploadHttpError ? e.confluenceErrorClass : undefined) || 'none';
    // The app fallback was refused too: the next views would only repeat it.
    // Report this one and skip the upload on this page for 24 h.
    permissionDenied = Boolean(denialKey) && httpStatus === 403 && viaAppFallback
      && confluenceErrorClass === 'PermissionException';
    const denialMemoized = permissionDenied && markUploadDenied(denialKey!);
    trackEvent(label, 'attachment_upload_failed', 'export', {
      ...ctx,
      error_name: errorName,
      error_message: errorMessageText,
      http_status: httpStatus,
      ...(writeProgress.lookupHttpStatus !== undefined ? { lookup_http_status: writeProgress.lookupHttpStatus } : {}),
      via_app_fallback: viaAppFallback,
      ...(viaAppFallback ? { fallback_from_status: fallbackFromStatus } : {}),
      confluence_error_class: confluenceErrorClass,
      ...(denialMemoized ? { denial_memoized: true } : {}),
      // ForgeRequestError only: which call got the response (the attachments GET
      // or the properties PUT). The response_* properties describe a non-JSON
      // body, so a JSON-status error (opt-in throwOnHttpError) does not carry them.
      ...(isForgeRequestError ? { failed_request: e.endpoint } : {}),
      ...(isNonJsonResponse ? {
        response_content_type: e.contentType || 'none',
        response_title: e.htmlTitle ?? 'none',
      } : {}),
    });
    throw e;
  } finally {
    window.createAttachmentInProgress = false;
    // Release the macros waiting on this attempt: they skip on a denial or a
    // failed app fallback, run their own upload after a success, and pass the
    // lead on otherwise.
    denialFlight?.settle(permissionDenied ? 'denied'
      : uploadAllowed ? 'allowed'
      : fallbackFailed ? 'stopped'
      : 'none');
  }
}

export default createAttachmentIfContentChanged;
