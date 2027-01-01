import { currentMermaidBackup } from '../src/lib/mermaidBackup';
import { confirmPageBackup, isCurrentPublisher, readBackupSource } from '../src/lib/pageBackupRule';
import { toClientDomain } from "../src/lib/clientDomain";
import { isConfluenceId } from "./utils/ids";
import { OkResponse } from "./OkResponse";
import type { ForgeRequestData } from "./utils/authenticate";
import { requireForgeUserToken } from "./utils/forgeUserToken";
import { mixpanelTrack } from "./service/mixpanelService";
import { getAtlassianInstanceClientDomain } from "./utils/dbUtils";
import type { D1Database } from "@cloudflare/workers-types";
import { describePngStateFailure, pngStateDenial, writePngState } from "../src/lib/pngExportState.js";
import { decideDecemberEmergencySample } from "../src/lib/decemberEmergencySampling.js";

// ---------------------------------------------------------------------------
// Attachment-upload fallback (issue #166)
//
// Background
// ----------
// The macro viewer (src/model/Attachment.ts) uploads the diagram-backup PNG via
// @forge/bridge.requestConfluence, which runs as the *viewing user*. ~13.8% of
// those uploads 403 because the viewer lacks attachment-write permission on the
// page — even though the app itself holds `write:attachment:confluence`. Those
// silently-missing attachments are the upstream of the bulk of
// `macro_export_failed → attachment_not_found`.
//
// This endpoint is the fallback the frontend calls ONLY when the user-side
// upload returns 401/403. It re-runs the COMPLETE write (attachment data + the
// metadata-comment PUT) as the *app* using the app system token, so the cached
// PNG lands even for viewer-only users.
//
// Why a Cloudflare remote and not a Forge resolver / web trigger
// --------------------------------------------------------------
// The macros are wired to `resolver: { endpoint: remote-connect }`, so the
// frontend has no path to a local Forge function (`api.asApp()` / web-trigger
// URLs both need a frontend→FaaS hop that the macro resolver doesn't provide).
// The existing remote already receives the app token: a Forge remote with
// `auth.appSystemToken.enabled` gets `x-forge-oauth-system` injected on every
// invocation (the sibling `x-forge-oauth-user` is what forge-custom-content.ts
// already uses). So the app-authenticated write fits the proven
// callRemote → invokeRemote → Cloudflare path with no manifest module changes.
//
// Auth / trust model
// ------------------
// 1. `/forge-upload-attachment` is in AUTHENTICATED_PATHS (functions/_middleware.ts),
//    so the request is rejected unless it carries a valid Forge invocation token
//    from this app. `data.forgeContext.apiBaseUrl` is derived from that *verified*
//    token — never from the (user-controlled) request body.
// 2. The payload's pageId/attachmentName are attacker-controllable, so before
//    writing as the app we confirm the *calling user* can read the target page
//    (GET as `x-forge-oauth-user`). This stops a user using the app's elevated
//    scope to write to pages they can't even see (confused-deputy).
// 3. The attachment name carries the diagram's id. When that diagram lives on
//    another page, the write follows the same rule as the browser
//    (src/lib/pageBackupRule.ts), checked here again with the calling user's
//    token: the user can edit the target page, and the diagram's own page and
//    the pages above it are open to view. Anything unknown means no write.
// 4. attachmentName is constrained to our own `zenuml-<id>.{png,json}`
//    namespace, and the extension must agree with the declared contentType.
//    A PNG payload is additionally size- and magic-byte-checked. We only ever
//    write our own artifacts.
//
// Wire contract (frontend → here)
//   { pageId: string, attachmentId?: string, attachmentName: string,
//     contentId?: string, hash: string, versionNumber?: number,
//     pngBase64?: string, dataBase64?: string, contentType?: string,
//     async?: boolean }
//   attachmentId present  → new version of an existing attachment
//   attachmentId absent   → brand-new attachment
//   contentId             → the copy on this page that stands in for a deleted
//                            diagram the attachment is named after
//   async: true           → save-time fire-and-forget (see below)
//   contentType           → one of ALLOWED_CONTENT_TYPES; defaults to
//                            'image/png' when absent (legacy callers). Must
//                            agree with attachmentName's extension.
//   pngBase64 / dataBase64 → exactly one of these carries the base64 payload.
//                            `pngBase64` is the legacy PNG-only field, kept for
//                            backward compatibility with clients mid-rollout;
//                            `dataBase64` is the generic field new callers
//                            (e.g. the diagram-source JSON snapshot,
//                            zenuml-<ccId>.json) use, together with
//                            `contentType: 'application/json'`.
//
// Response (always HTTP 200 so callRemote doesn't throw on logical failures)
//   success: { ok: true,  attachmentId: string, versionNumber: number, lookupStatus?: number }
//   queued:  { ok: true,  queued: true }              (async mode)
//   failure: { ok: false, status: number, body: string, lookupStatus?: number }
// The frontend wraps `{ ok:false }` in AttachmentUploadHttpError so the existing
// `http_<status>` analytics labels stay path-agnostic.
//
// Async mode (save-time latency, perf/publish-async-backup)
// ---------------------------------------------------------
// At editor save the frontend blocks the dialog close on the whole write
// (capture + POST + PUT ~3–8s) only because view.submit tears down the iframe
// and would abort an in-flight client-side upload. When the caller passes
// `async: true` we do the cheap synchronous validation, ACK immediately with
// `{ ok:true, queued:true }`, and finish the read-check + upload + PUT inside
// `waitUntil` — which keeps THIS worker alive past the response, so the write
// survives the client teardown. Failures are not surfaced to the caller: it has
// already closed the editor and the view-time backfill remains the net.
//
// They ARE reported to Mixpanel from here, though — `attachment_upload_async_
// succeeded` / `_failed`, see reportAsyncOutcome (#392). The browser tracker
// cannot observe this write (its iframe is gone), so before that the outcome
// existed only as a console.warn and ~34% of all upload attempts had no
// success/failure signal at all.
// ---------------------------------------------------------------------------

// Only our own derived artifacts — `zenuml-<customContentId>.png` (backup
// screenshot) or `zenuml-<customContentId>.json` (diagram-source snapshot,
// docs/superpowers/plans/2026-07-18-diagram-source-snapshot-attachments.md).
// Rejects path traversal and anything outside our namespace.
const ATTACHMENT_NAME_RE = /^zenuml-[A-Za-z0-9._-]+\.(png|json)$/;
const MAX_PAYLOAD_BYTES = 5 * 1024 * 1024; // generous ceiling for a diagram screenshot or snapshot
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47]; // "\x89PNG"

// contentType allowlist -> the file extension it must be paired with. Keeps
// the namespace guard just as tight as the PNG-only original: a caller can't
// smuggle an arbitrary MIME type in, and can't mismatch name vs. declared type.
const ALLOWED_CONTENT_TYPES: Record<string, string> = {
  'image/png': 'png',
  'application/json': 'json',
};

// Which leg of the write died. Async mode reports this as `failure_stage` —
// without it a server-side failure is a single opaque bucket, and the async
// path carries ~34% of all upload attempts (#392).
type UploadStage = 'read_check' | 'backup_rule' | 'upload' | 'properties_put' | 'handler_error';

// `lookupStatus`: HTTP status of the same-name lookup, set only when one ran
// and Confluence answered it.
type UploadResult = (
  | { ok: true; attachmentId: string; versionNumber: number }
  | { ok: false; status: number; body: string; stage: UploadStage; pageStatus?: string }
) & { lookupStatus?: number };

interface Env {
  MIXPANEL_TOKEN?: string;
  DB?: D1Database;
}

/**
 * Pull the diagnostic part out of a Confluence v1 error body.
 *
 * Mirrors `extractConfluenceMessage` in src/model/Attachment.ts — duplicated
 * rather than imported because functions/ and src/ are separate builds (the
 * same reason analyticsTypes.ts duplicates the event catalog). Keep the two in
 * sync.
 *
 * Every v1 error is wrapped in a ~180-char envelope
 * ({"statusCode":404,"data":{…},"message":"com.atlassian…"}) and this event
 * caps `failure_reason` at 200 chars, so the envelope alone consumed the whole
 * budget: verified on lite-stg, every stored reason was exactly 200 chars and
 * cut mid-sentence at "…No content found with id : Con". The frontend fixed
 * this for its own events; the backend reporter shipped without it (#392).
 */
function extractConfluenceMessage(body: string): string {
  try {
    const parsed = JSON.parse(body);
    if (typeof parsed?.message === 'string' && parsed.message) return parsed.message;
  } catch {
    // Possibly a truncated envelope (bodies are capped at 500 chars upstream),
    // so JSON.parse fails on a well-formed prefix — salvage it textually.
    const salvaged = /"message"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(body);
    if (salvaged?.[1]) return salvaged[1];
  }
  return body;
}

/**
 * Confluence refused the app's own attachment write with a PermissionException:
 * the app account lacks attachment permission in that space or behind a page
 * restriction. Which write it refused, from the message: a new attachment
 * ("User not permitted to create attachments for content: …") or a new
 * version ("You do not have permission to update this Attachment"). Only a
 * refused update leaves an older PNG in place for exports to show.
 */
export function appPermissionDenial(result: UploadResult): 'create' | 'update' | 'unknown' | null {
  if (result.ok || result.status !== 403 || result.stage !== 'upload') return null;
  if (!/PermissionException/.test(result.body)) return null;
  if (/not permitted to create attachment/i.test(result.body)) return 'create';
  if (/permission to update/i.test(result.body)) return 'update';
  return 'unknown';
}

/**
 * Pick the event name and label for an async outcome.
 *
 * The interesting case is a 404 from the upload leg. The sync path already
 * treats that as a benign skip (`attachment_upload_skipped`) because the host
 * page usually isn't published yet, so v1 has no `current` content to attach
 * to — and #392's whole thesis is that recording that as an error destroys the
 * error signal. Shipping the async reporter without the same rule recreated
 * exactly that: on lite-stg every one of the 14 async events was a `_failed`
 * with http 404, i.e. an all-benign bucket masquerading as a 100% failure rate.
 *
 * A 404 is only benign when the page really is unpublished, so `pageStatus`
 * (from the read-check the upload already performs) decides:
 *   - not `current`  -> benign skip, the async twin of the sync 404 skip
 *   - `current`      -> the app genuinely cannot see the page (#211) ->
 *                       a real failure, labelled `app_no_access` to match the
 *                       frontend's vocabulary
 *   - unknown        -> stays a failure. Never assume benign without evidence;
 *                       `content_status: 'unknown'` makes the gap visible.
 * A 401/403 on this path stays a failure regardless — the caller is the page
 * editor, so an app-auth denial at save time is a real anomaly (the same rule
 * the snapshot path settled on in #387).
 */
function classifyAsyncOutcome(
  result: UploadResult,
): { event: 'attachment_upload_async_succeeded' | 'attachment_upload_async_failed' | 'attachment_upload_async_skipped'; label: string } {
  if (result.ok) return { event: 'attachment_upload_async_succeeded', label: 'succeeded' };
  // Still a failure (no PNG was written), but a permission gap on the
  // customer's side, not a fault in the write. Was `http_403` before.
  if (appPermissionDenial(result)) return { event: 'attachment_upload_async_failed', label: 'app_not_permitted' };
  if (result.status === 404 && result.stage === 'upload') {
    if (result.pageStatus && result.pageStatus !== 'current') {
      return { event: 'attachment_upload_async_skipped', label: 'page_not_published' };
    }
    if (result.pageStatus === 'current') {
      return { event: 'attachment_upload_async_failed', label: 'app_no_access' };
    }
  }
  return { event: 'attachment_upload_async_failed', label: `http_${result.status}` };
}

/**
 * Report the terminal outcome of an async (save-time) write.
 *
 * The whole point of async mode is that we ack before the write finishes and
 * the caller's iframe is torn down — so the browser tracker cannot report this
 * outcome, and until now nothing did: the failure path was a `console.warn`
 * inside `waitUntil`. That left ~34% of all upload attempts (1,821 of ~5,350
 * in a 5-day sample) with no success/failure signal at all, on the SAVE path
 * specifically, which is the one that matters most (#392).
 *
 * `attachment_upload_queued` (frontend, unsampled) is the denominator: every
 * queued upload should produce exactly one event here. Never throws — telemetry
 * must not be able to break a write that has already been acked.
 */
async function reportAsyncOutcome(
  env: Env | undefined,
  forgeContext: ForgeRequestData['forgeContext'],
  params: { pageId: string; attachmentName: string; contentType: string },
  result: UploadResult,
  // The 401/403 the PNG state remembered before this write (pngStateDenial).
  previousDenial: ReturnType<typeof pngStateDenial> = null,
): Promise<void> {
  const token = env?.MIXPANEL_TOKEN;
  if (!token) return; // not configured (local dev / tests) — nothing to report to

  try {
    let clientDomain: string | undefined;
    if (env?.DB) {
      try {
        // D1 stores the site host; Mixpanel client_domain is the client domain.
        clientDomain = toClientDomain(await getAtlassianInstanceClientDomain(env.DB, forgeContext?.cloudId) ?? '') || undefined;
      } catch {
        // Attribution is a nice-to-have; never lose the event over it.
      }
    }

    const outcome = classifyAsyncOutcome(result);
    const deniedOperation = appPermissionDenial(result);

    await mixpanelTrack(
      {
        event: outcome.event,
        user_account_id: forgeContext?.accountId,
        feature_area: 'macro',
        surface: 'backend',
        event_category: 'export',
        // Mirrors the frontend's `event_label` grouping so the two sides of the
        // funnel break down the same way.
        event_label: outcome.label,
        page_id: params.pageId,
        attachment_name: params.attachmentName,
        content_type: params.contentType,
        cloud_id: forgeContext?.cloudId,
        client_domain: clientDomain,
        from_save: true,
        lookup_http_status: result.lookupStatus,
        ...(result.ok
          ? {
              attachment_id: result.attachmentId, version_number: result.versionNumber,
              ...(previousDenial ? {
                recovered_from_state: 'upload_denied',
                recovered_after_ms: Math.max(0, Date.now() - previousDenial.deniedAt),
                denied_operation: previousDenial.deniedKind ?? 'unknown',
              } : {}),
            }
          : {
              ...(deniedOperation ? { denied_operation: deniedOperation } : {}),
              http_status: result.status,
              failure_stage: result.stage,
              // The Confluence `message`, not the envelope that used to eat the
              // entire 200-char budget.
              failure_reason: extractConfluenceMessage(result.body).slice(0, 200),
              // What made this a skip rather than a failure (or vice versa) —
              // the same guard rail the sync path carries.
              content_status: result.pageStatus ?? 'unknown',
            }),
      },
      token,
      env,
    );
  } catch (e: any) {
    console.warn('forge-upload-attachment: async outcome report failed', e?.message ?? e);
  }
}

// The read-check → attachment-data POST → properties PUT, shared by the
// synchronous (401/403 fallback) and the async (save-time) modes. Returns a
// plain result object rather than a Response so the caller decides how to
// surface it (respond now, or log inside waitUntil).
async function doUpload(
  apiBaseUrl: string,
  systemToken: string,
  userToken: string,
  p: {
    pageId: string;
    attachmentId?: string;
    attachmentName: string;
    contentId?: string;
    editing: boolean;
    accountId?: string;
    hash: string;
    versionNumber?: number;
    bytes: Uint8Array;
    contentType: string;
  },
): Promise<UploadResult> {
  // ---- authz: confirm the calling user can read the target page ----------
  // The app token can write to any page; gate on the user actually having
  // access to the content they claim to be viewing.
  //
  // Use the v2 endpoint (/api/v2/pages/{id}) — NOT the v1 /rest/api/content/{id}.
  // The v1 Confluence REST API returns 410 Gone for OAuth 2.0 tokens (the
  // x-forge-oauth-user 3LO token here), verified live on lite-stg. Every
  // working user-token path in this repo (export.js asUser, forge-custom-content)
  // uses v2 for exactly this reason.
  const pageReadUrl = `${apiBaseUrl}/api/v2/pages/${p.pageId}`;
  const readResp = await fetch(pageReadUrl, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${userToken}` },
  });
  if (!readResp.ok) {
    console.warn(`forge-upload-attachment: user read check failed (${readResp.status}) for page ${p.pageId}`);
    // No answer is not a refusal: the browser remembers a 403 for a week.
    const status = readResp.status === 429 ? 429 : readResp.status >= 500 ? 502 : 403;
    return { ok: false, status, body: `caller cannot access page ${p.pageId} (read check ${readResp.status})`, stage: 'read_check' };
  }

  // The read-check response already carries the page's status — keep it. It is
  // the only thing that tells a benign upload 404 ("page isn't published yet",
  // so v1 has no `current` content to attach to) apart from a real one ("the
  // app cannot see this page at all", #211). Without it both are just `404`
  // and the async path cannot classify its own dominant outcome (#392).
  // Never fatal: an unreadable body leaves the status unknown, which the
  // reporter treats as a failure rather than silently assuming benign.
  let pageStatus: string | undefined;
  let publisher = false;
  try {
    const page = JSON.parse(await readResp.text());
    pageStatus = page?.status;
    publisher = isCurrentPublisher(page, p.accountId);
  } catch {
    pageStatus = undefined;
  }

  // ---- page backup rule ---------------------------------------------------
  let rateLimited = false;
  let editLookupFailed = false;
  const readAsUser = async (path: string) => {
    const response = await fetch(apiBaseUrl + path, { method: 'GET', headers: { Accept: 'application/json', Authorization: `Bearer ${userToken}` } });
    rateLimited ||= response.status === 429;
    return response;
  };
  const source = await readBackupSource(p.attachmentName, p.contentId, readAsUser);
  const refusal = source ? await confirmPageBackup({
    hostPageId: p.pageId,
    contentId: source.id,
    home: source.home,
    // The page editor is not visible from here; permission to edit the page is.
    editing: async () => {
      if (!p.editing && !publisher) return false;
      const response = await readAsUser(`/api/v2/pages/${p.pageId}/operations`).catch(() => undefined);
      editLookupFailed = !response?.ok;
      const permitted = response?.ok ? (await response.json().catch(() => undefined) as any)?.operations : undefined;
      return Array.isArray(permitted) && permitted.some((o: any) => o?.operation === 'update' && o?.targetType === 'page');
    },
    read: readAsUser,
  }) : 'home_unknown';
  if (refusal) {
    const refused = refusal === 'source_restricted' || refusal === 'other_space' || (refusal === 'not_editing' && !editLookupFailed);
    // Nothing is written either way, but a lookup without an answer is not a
    // refusal: the browser remembers a 403 for a week.
    if (!refused) {
      return { ok: false, status: rateLimited ? 429 : 502, body: `page backup not written: ${refusal}`, stage: 'backup_rule', pageStatus };
    }
    // The status is for app versions without the rule, which ask on every view.
    // On a 403 they stop the snapshots of this page for a week, but also stop
    // the page's other image backups, so an image answers 409.
    return { ok: false, status: p.contentType === 'image/png' ? 409 : 403, body: `page backup not written: ${refusal}`, stage: 'backup_rule', pageStatus };
  }

  // ---- upload the attachment data as the app -----------------------------
  // The editor has already closed by the time a queued upload runs. Only
  // the source still saved in Confluence can replace this macro's PNG.
  const mermaidId = p.contentType === 'image/png' && p.hash.endsWith('|mermaid|itxt:v1')
    && /^zenuml-(\d+)\.png$/.exec(p.attachmentName)?.[1];
  if (mermaidId && !await currentMermaidBackup(mermaidId, p.hash.split('|')[0], async () => Response.json(source!.content))) {
    return { ok: false, status: 409, stage: 'upload', body: 'Mermaid source superseded' };
  }

  const blob = new Blob([p.bytes], { type: p.contentType });
  const form = new FormData();
  form.append('minorEdit', 'true');
  form.append('comment', String(p.hash));
  form.append('file', blob, String(p.attachmentName));

  // v1 attachment API. apiBaseUrl is the api.atlassian.com/ex/confluence/{cloudId}
  // gateway, which proxies the /wiki context — paths are appended WITHOUT /wiki
  // (see functions/utils/confluenceUtils.ts which calls /api/v2/... the same way).
  const attachmentBase = `${apiBaseUrl}/rest/api/content/${p.pageId}/child/attachment`;
  let attachmentId = p.attachmentId;
  let finalVersion = typeof p.versionNumber === 'number' && p.versionNumber > 0 ? p.versionNumber : 1;
  const uploadUrl = attachmentId
    ? `${apiBaseUrl}/rest/api/content/${p.pageId}/child/attachment/${p.attachmentId}/data`
    : `${apiBaseUrl}/rest/api/content/${p.pageId}/child/attachment`;

  const postData = (url: string) => fetch(url, {
    method: 'POST',
    // X-Atlassian-Token: no-check disables the XSRF check for the multipart
    // attachment endpoint. Do NOT set Content-Type — fetch derives the
    // multipart boundary from the FormData body.
    headers: { 'X-Atlassian-Token': 'no-check', Authorization: `Bearer ${systemToken}` },
    body: form,
  });
  let uploadResp = await postData(uploadUrl);
  let uploadText = await uploadResp.text();
  const statusOf = (response: Response, text: string): number => {
    if (!response.ok) return response.status;
    try {
      const status = JSON.parse(text)?.statusCode;
      if (typeof status === 'number' && status >= 400) return status;
    } catch { /* v1 updates can return a plain-text success body. */ }
    return response.status;
  };
  let uploadStatus = statusOf(uploadResp, uploadText);
  let lookupStatus: number | undefined;
  if (!attachmentId && uploadStatus === 400 && /Cannot add a new attachment with same file name/i.test(uploadText)) {
    // The caller's existence check can miss a name Confluence already holds,
    // including a competing upload. Look it up as the app and retry at most one
    // data POST. The caller's page read check above still applies to every
    // write. v2 only: the v1 attachment list answers 410 to the app.
    let existing: any;
    try {
      const lookup = await fetch(`${apiBaseUrl}/api/v2/pages/${p.pageId}/attachments?filename=${encodeURIComponent(p.attachmentName)}`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${systemToken}` },
      });
      lookupStatus = lookup.status;
      if (!lookup.ok) console.warn(`forge-upload-attachment: same-name lookup ${lookup.status} page=${p.pageId} name=${p.attachmentName}`);
      // Rate-limited: write nothing more, as the browser's own lookup does. A
      // later view writes the attachment.
      if (lookup.status === 429) {
        return { ok: false, status: 429, body: 'same-name lookup rate-limited', stage: 'upload', pageStatus, lookupStatus };
      }
      if (lookup.ok) {
        const results = JSON.parse(await lookup.text())?.results;
        if (Array.isArray(results)) existing = results
          .filter((item: any) => item.title === p.attachmentName && item.id && Number.isInteger(item.version?.number) && item.version.number > 0)
          .sort((a: any, b: any) => b.version.number - a.version.number)[0];
      }
    } catch { /* A failed re-read preserves the original create error. */ }
    if (existing) {
      attachmentId = String(existing.id);
      finalVersion = existing.version.number;
      if (existing.comment === p.hash) {
        return { ok: true, attachmentId, versionNumber: finalVersion, lookupStatus };
      }
      finalVersion += 1;
      uploadResp = await postData(`${attachmentBase}/${encodeURIComponent(attachmentId)}/data`);
      uploadText = await uploadResp.text();
      uploadStatus = statusOf(uploadResp, uploadText);
    } else {
      // Confluence just refused the name, yet the lookup did not return it
      // (production, week to 2026-12-04: none of the 30 same-name 400s here
      // recovered). The v1 collection PUT is Confluence's create-or-update: it
      // resolves the name itself and adds a version (verified through the
      // api.atlassian.com gateway on lite-stg, 2026-12-04). The Forge bridge
      // 404s this PUT, so only this server-side path can use it. A failed PUT
      // keeps the original 400.
      const upsertResp = await fetch(attachmentBase, {
        method: 'PUT',
        headers: { 'X-Atlassian-Token': 'no-check', Authorization: `Bearer ${systemToken}` },
        body: form,
      });
      const upsertText = await upsertResp.text();
      if (statusOf(upsertResp, upsertText) < 400 && upsertResp.ok) {
        try {
          const upserted = JSON.parse(upsertText)?.results?.[0];
          if (upserted?.id && Number.isInteger(upserted.version?.number) && upserted.version.number > 0) {
            attachmentId = String(upserted.id);
            finalVersion = upserted.version.number;
            uploadResp = upsertResp;
            uploadText = upsertText;
            uploadStatus = upsertResp.status;
          }
        } catch { /* Unparseable upsert body: keep the original 400. */ }
      }
    }
  }
  if (uploadStatus >= 400 || !uploadResp.ok) {
    console.warn(`forge-upload-attachment: upload ${uploadStatus} page=${p.pageId} name=${p.attachmentName}: ${uploadText.slice(0, 200)}`);
    return { ok: false, status: uploadStatus, body: uploadText.slice(0, 500), stage: 'upload', pageStatus, lookupStatus };
  }

  // New-attachment path: pull the id out of the v1 results envelope. For a
  // new version the frontend already knows the id, so fall back to it.
  let resolvedAttachmentId: string | null = attachmentId ?? null;
  try {
    const parsed = JSON.parse(uploadText);
    resolvedAttachmentId = parsed?.results?.[0]?.id ?? parsed?.data?.results?.[0]?.id ?? resolvedAttachmentId;
  } catch {
    // Non-JSON body — keep whatever id we already have.
  }
  if (!resolvedAttachmentId) {
    return { ok: false, status: 502, body: `upload succeeded but response had no attachment id: ${uploadText.slice(0, 200)}`, stage: 'upload', lookupStatus };
  }

  // ---- mirror updateAttachmentProperties: stamp the comment as the app ----
  // Keeps end state identical to the successful user path so the frontend's
  // hash-based change detection (attachment.comment === metaKey) still skips
  // future re-uploads.
  const putResp = await fetch(`${apiBaseUrl}/rest/api/content/${p.pageId}/child/attachment/${resolvedAttachmentId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${systemToken}`,
    },
    body: JSON.stringify({
      minorEdit: true,
      id: resolvedAttachmentId,
      type: 'attachment',
      version: { number: finalVersion },
      metadata: { comment: String(p.hash) },
    }),
  });
  if (!putResp.ok) {
    const putText = await putResp.text();
    console.warn(`forge-upload-attachment: properties PUT ${putResp.status} attachment=${resolvedAttachmentId}: ${putText.slice(0, 200)}`);
    return { ok: false, status: putResp.status, body: putText.slice(0, 500), stage: 'properties_put', lookupStatus };
  }

  return { ok: true, attachmentId: String(resolvedAttachmentId), versionNumber: finalVersion, lookupStatus };
}

export const onRequest = async ({
  request,
  data,
  env,
  waitUntil,
}: {
  request: Request;
  data: ForgeRequestData;
  env?: Env;
  waitUntil?: (promise: Promise<any>) => void;
}) => {
  try {
    // apiBaseUrl comes from the verified invocation token (set by the auth
    // middleware), NOT the request body — this binds the write to the caller's
    // own tenant.
    const apiBaseUrl = data.forgeContext?.apiBaseUrl;
    if (!apiBaseUrl) {
      return OkResponse({ ok: false, status: 401, body: 'missing forge context (apiBaseUrl)' });
    }

    const systemToken = request.headers.get('x-forge-oauth-system');
    if (!systemToken) {
      return OkResponse({ ok: false, status: 401, body: 'missing x-forge-oauth-system header — not a valid app-token Forge request' });
    }
    // We rely on the user token to confirm the caller can see the page before
    // writing as the app.
    const userToken = requireForgeUserToken(request);
    if (userToken instanceof Response) return userToken;

    const body: any = await request.json();
    const {
      pageId, attachmentId, attachmentName, contentId, hash, versionNumber,
      pngBase64, dataBase64, contentType: rawContentType, async: asyncMode, pngAttemptId,
    } = body ?? {};

    // ---- input validation (confused-deputy mitigation) --------------------
    if (!pageId || !isConfluenceId(String(pageId))) {
      return OkResponse({ ok: false, status: 400, body: 'invalid pageId' });
    }
    if (!attachmentName || !ATTACHMENT_NAME_RE.test(String(attachmentName))) {
      return OkResponse({ ok: false, status: 400, body: 'invalid attachmentName (must be zenuml-<id>.png or zenuml-<id>.json)' });
    }

    // contentType defaults to image/png for backward compatibility with
    // legacy callers that only ever sent a PNG and never set this field.
    const contentType = String(rawContentType ?? 'image/png');
    if (!(contentType in ALLOWED_CONTENT_TYPES)) {
      return OkResponse({ ok: false, status: 400, body: `invalid contentType (must be one of: ${Object.keys(ALLOWED_CONTENT_TYPES).join(', ')})` });
    }
    // The attachmentName's extension and the declared contentType must agree —
    // this is what stops "upload a PNG under a .json name" (or vice versa)
    // from smuggling the wrong bytes into the wrong-looking artifact.
    const nameExt = String(attachmentName).slice(String(attachmentName).lastIndexOf('.') + 1).toLowerCase();
    if (ALLOWED_CONTENT_TYPES[contentType] !== nameExt) {
      return OkResponse({ ok: false, status: 400, body: `attachmentName extension (.${nameExt}) does not match contentType (${contentType})` });
    }

    // Exactly one of the legacy `pngBase64` field and the generic `dataBase64`
    // field must carry the payload — both keeps backward compatibility with
    // in-flight Forge rollouts while giving new callers (e.g. the JSON
    // snapshot) a type-agnostic field name.
    if (dataBase64 !== undefined && pngBase64 !== undefined) {
      return OkResponse({ ok: false, status: 400, body: 'provide only one of dataBase64 or pngBase64' });
    }
    const payloadBase64 = dataBase64 ?? pngBase64;
    if (!hash || !payloadBase64) {
      return OkResponse({ ok: false, status: 400, body: 'missing hash or data (pngBase64/dataBase64)' });
    }

    let bytes: Uint8Array;
    try {
      const binary = atob(String(payloadBase64));
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    } catch {
      return OkResponse({ ok: false, status: 400, body: 'payload is not valid base64' });
    }
    if (bytes.length > MAX_PAYLOAD_BYTES) {
      return OkResponse({ ok: false, status: 413, body: `payload too large (${bytes.length} bytes)` });
    }
    // Magic-byte check applies only to the PNG payload — an application/json
    // payload is arbitrary text bytes; the namespace + extension/contentType
    // consistency check above is its guard.
    if (contentType === 'image/png' && (bytes.length < 8 || !PNG_MAGIC.every((b, i) => bytes[i] === b))) {
      return OkResponse({ ok: false, status: 400, body: 'payload is not a PNG' });
    }

    const params = {
      pageId: String(pageId), attachmentId, attachmentName: String(attachmentName),
      ...(contentId ? { contentId: String(contentId) } : {}),
      editing: body.editing === true, accountId: data.forgeContext?.accountId,
      hash: String(hash), versionNumber, bytes, contentType,
    };

    // Async (save-time) mode: validation has passed, so ACK now and finish the
    // read-check + upload + PUT in waitUntil — that keeps the worker alive past
    // this response, surviving the client iframe teardown that motivates the
    // path. Failures are logged only (the editor has already closed; the
    // view-time backfill is the safety net). See the header comment.
    if (asyncMode) {
      const reportParams = {
        pageId: params.pageId,
        attachmentName: params.attachmentName,
        contentType,
      };
      let previousDenial: ReturnType<typeof pngStateDenial> = null;
      const recordTerminalState = async (r: UploadResult) => {
        if (contentType !== 'image/png' || typeof pngAttemptId !== 'string' || !/^[\w-]{8,80}$/.test(pngAttemptId)) return;
        // A failed user read-check never authorizes an app-token page write.
        // A thrown handler has unknown authorization progress, so skip too.
        if (!r.ok && (r.stage === 'read_check' || r.stage === 'backup_rule' || r.stage === 'handler_error')) return;
        const customContentId = /^zenuml-(\d+)\.png$/.exec(String(attachmentName))?.[1];
        if (!customContentId) return;
        const state = r.ok ? 'ready'
          : r.stage === 'upload' && r.status === 404 && r.pageStatus && r.pageStatus !== 'current' ? 'waiting_for_publish'
          : r.status === 401 || r.status === 403 ? 'upload_denied' : 'upload_failed';
        const requestProperty = (url: string, method: string, value?: unknown) => fetch(`${apiBaseUrl}${url.replace(/^\/wiki/, '')}`, {
          method,
          headers: { Authorization: `Bearer ${systemToken}`, Accept: 'application/json',
            ...(value ? { 'Content-Type': 'application/json' } : {}) },
          ...(value ? { body: JSON.stringify(value) } : {}),
        });
        try {
          const propertyFailures: Array<{ operation: string; error: unknown }> = [];
          const changed = await writePngState(requestProperty, {
            pageId: String(pageId), customContentId, state, attemptId: pngAttemptId,
            startedAt: Date.now(), contentHash: String(hash),
            ...(r.ok ? { attachmentId: r.attachmentId } : {}),
            deniedKind: appPermissionDenial(r) ?? undefined,
            onPrevious: (value: unknown) => { previousDenial = pngStateDenial(value); },
          }, (operation: string, error: unknown) => {
            console.warn(`forge-upload-attachment: PNG state ${operation} failed`, error);
            propertyFailures.push({ operation, error });
          });
          if (env?.MIXPANEL_TOKEN) {
            for (const failure of propertyFailures) {
              // The app token gets a 404 from the properties endpoint whenever
              // the app's own upload could not reach the page (a draft, or an
              // app without permission there): an expected skip, not a fault.
              const { outcome, ...described } = describePngStateFailure(failure.operation, failure.error);
              await mixpanelTrack({
                event: outcome === 'skipped' ? 'png_export_state_persistence_skipped' : 'png_export_state_persistence_failed',
                feature_area: 'macro', surface: 'backend',
                page_id: String(pageId), custom_content_id: customContentId,
                cloud_id: data.forgeContext?.cloudId, user_account_id: data.forgeContext?.accountId,
                attachment_name: String(attachmentName),
                png_export_property_operation: failure.operation, ...described,
              }, env.MIXPANEL_TOKEN, env);
            }
            // December 2026 emergency window: keep 10%, stamped (src/lib/decemberEmergencySampling.js).
            const changedSample = changed ? decideDecemberEmergencySample('png_export_state_changed') : null;
            if (changedSample) await mixpanelTrack({
              ...changedSample,
              event: 'png_export_state_changed', feature_area: 'macro', surface: 'backend',
              page_id: String(pageId), custom_content_id: customContentId, png_export_state: state,
              cloud_id: data.forgeContext?.cloudId, user_account_id: data.forgeContext?.accountId,
              attachment_name: String(attachmentName),
            }, env.MIXPANEL_TOKEN, env);
          }
        } catch (error) {
          console.warn('forge-upload-attachment: PNG state update failed', error);
        }
      };
      const work = doUpload(apiBaseUrl, systemToken, userToken, params)
        .then(async (r) => {
          if (!r.ok) console.warn(`forge-upload-attachment[async]: ${r.status} page=${pageId} name=${attachmentName}: ${r.body.slice(0, 200)}`);
          // The client is gone by now, so this is the ONLY place the outcome
          // can be recorded (#392).
          await recordTerminalState(r);
          await reportAsyncOutcome(env, data.forgeContext, reportParams, r, previousDenial);
        })
        .catch(async (e) => {
          console.error('forge-upload-attachment[async]: handler error', e);
          // A thrown handler is still an outcome — reporting only the returned
          // `{ok:false}` results would leave network/runtime errors invisible,
          // which is the exact blind spot this reporting exists to close.
          const failed: UploadResult = {
            ok: false,
            status: 0,
            body: String(e?.message ?? e).slice(0, 200),
            stage: 'handler_error',
          };
          await recordTerminalState(failed);
          await reportAsyncOutcome(env, data.forgeContext, reportParams, failed);
        });
      if (typeof waitUntil === 'function') {
        waitUntil(work);
      } else {
        // No waitUntil in this runtime (e.g. unit test) — await inline so the
        // upload still happens; the client already treats the ack as best-effort.
        await work;
      }
      return OkResponse({ ok: true, queued: true });
    }

    // Synchronous mode (existing 401/403 fallback): the caller is blocked on
    // the result, so run the write and surface it.
    const r = await doUpload(apiBaseUrl, systemToken, userToken, params);
    return r.ok
      ? OkResponse({ ok: true, attachmentId: r.attachmentId, versionNumber: r.versionNumber, lookupStatus: r.lookupStatus })
      : OkResponse({ ok: false, status: r.status, body: r.body, lookupStatus: r.lookupStatus });
  } catch (e: any) {
    console.error('forge-upload-attachment: handler error', e);
    return OkResponse({ ok: false, status: 0, body: `resolver error: ${e?.name ?? 'Error'}: ${String(e?.message ?? e).slice(0, 200)}` });
  }
};
