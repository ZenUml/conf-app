
import api, { route, routeFromAbsolute } from '@forge/api';
import { readPngDimensions } from './lib/pngDimensions.js';
import { decideExportSample } from './lib/exportSampling.js';
import { describePngStateFailure, readPngState, writePngState } from './lib/pngExportState.js';
import { legacyMacroUuid } from './lib/legacyMacroUuid.js';
import { errorMessage } from './lib/errors.js';
import { parseRetryAfterMs } from './lib/retryAfter.js';

// ---------------------------------------------------------------------------
// Analytics — Phase 1 instrumentation (spec: docs/superpowers/specs/2026-05-12-pdf-export-paywall-strategy-design.md)
//
// Events are sent directly to Mixpanel /import from this Forge backend function.
// Requires MIXPANEL_TOKEN to be set as a Forge variable:
//   forge variables set MIXPANEL_TOKEN <token> -e staging
//   forge variables set MIXPANEL_TOKEN <token> -e production
//
// NEVER emit page_viewed / page_updated from this function — those are
// intentionally excluded from Mixpanel (see forge-user-behavior.ts).
// ---------------------------------------------------------------------------

/**
 * Extracts structured export context from the adfExport payload.
 *
 * Format detection: Word sets context.content.id at the top level;
 * PDF sets context.extension.content.id (see lines 13–15 below).
 *
 * Also extracts `pageId` and `customContentId` so every event (incl.
 * `macro_export_requested`) can carry the join keys we use to correlate
 * with frontend `attachment_upload_*` events.
 */
// conf-app#435: maps the custom content's `diagramType` field (see
// src/model/Diagram/Diagram.ts DiagramType, and the same fallback pattern in
// src/model/ContentProvider/Persistence.ts's DIAGRAM_TYPE_TO_MACRO_TYPE) to the
// MacroTypeValue used across analytics (src/utils/analytics/catalog.ts). Not
// imported directly — export.js runs in the Forge functions bundle, kept free
// of the frontend/Vue module graph — so the mapping is duplicated here.
const DIAGRAM_TYPE_TO_MACRO_TYPE = {
  sequence: 'sequence',
  mermaid: 'mermaid',
  markdown: 'markdown',
  plantuml: 'plantuml',
  graph: 'graph',
  OpenAPI: 'openapi',
  AsyncAPI: 'asyncapi',
  embed: 'embed',
};

/**
 * Resolves the exported macro's diagram type for analytics sizing (#435:
 * "macro_export_* events carry no diagram type, so export failures can't be
 * sized per type"). export.js otherwise never fetches custom content — it
 * only resolves the attachment by filename — so this is a dedicated GET,
 * accepted per #435's "route 2" (one extra Confluence API call per export)
 * since folding this into #434's server-side-render work isn't scheduled yet.
 *
 * Returns 'none' — the same "type didn't resolve" sentinel the frontend
 * already uses (Persistence.ts's DIAGRAM_TYPE_TO_MACRO_TYPE fallback) — for
 * every case where the type genuinely cannot be determined: no
 * customContentId (nothing to look up — the `missing_custom_content_id`
 * failure path), a non-2xx custom-content response (content deleted, page
 * restricted, asApp() lacking read access), a non-JSON raw body, or a raw
 * body with no (or an unrecognized) `diagramType` field. Recording 'none'
 * explicitly (rather than omitting the property) matters: an absent property
 * and an unknown type look identical in a Mixpanel query, and #435 exists
 * because of exactly that ambiguity.
 */
/**
 * The single custom-content read for an export invocation.
 *
 * Both consumers below need the SAME parsed body — `macro_type` (#435) reads
 * `diagramType`, and the PlantUML server render (#434 slice 1) reads
 * `diagramType` + `plantUmlCode`. They were built independently and each
 * fetched it, which made every export issue two identical GETs. The handler
 * now calls this once and stores the result on `ctx`; nothing here is cached
 * across invocations, because a warm Forge container would then serve a stale
 * body for content edited in between.
 *
 * Returns the parsed raw body, or null on any lookup/parse failure.
 */
export async function fetchCustomContentParsed(customContentId) {
  if (!customContentId) return null;
  try {
    const response = await api
      .asApp()
      .requestConfluence(route`/wiki/api/v2/custom-content/${customContentId}?body-format=raw`);
    if (!response.ok) {
      console.debug(`Export: custom-content lookup ${response.status} for ${customContentId}`);
      return null;
    }
    const customContent = await response.json();
    const rawValue = customContent?.body?.raw?.value;
    if (!rawValue) return null;
    return JSON.parse(rawValue);
  } catch (e) {
    console.warn(`Export: custom-content lookup failed for ${customContentId}:`, e?.message);
    return null;
  }
}

/** Maps an already-parsed body to its macro_type, with the 'none' sentinel. */
export function macroTypeFromParsed(parsed) {
  return DIAGRAM_TYPE_TO_MACRO_TYPE[parsed?.diagramType] ?? 'none';
}

export async function resolveMacroType(customContentId) {
  if (!customContentId) return 'none';
  return macroTypeFromParsed(await fetchCustomContentParsed(customContentId));
}

export function extractExportContext(payload) {
  const format = payload.exportType ?? (payload.context?.content?.id || payload.context?.contentId ? 'word' : 'pdf');

  const cloudId = payload.context?.cloudId ?? 'unknown';

  const siteUrl = payload.context?.siteUrl;
  let clientDomain = cloudId;
  if (siteUrl) {
    try {
      const hostname = new URL(siteUrl).hostname.toLowerCase();
      const match = /^([a-z0-9-_]+)\.atlassian\.net$/.exec(hostname);
      clientDomain = match ? match[1] : hostname;
    } catch (_) { clientDomain = siteUrl; }
  }

  const spaceKey = payload.context?.spaceKey ?? payload.context?.extension?.space?.key ?? 'unknown';

  const accountId = payload.context?.accountId ?? null;

  // Page → Word puts contentId at top level; PDF nests under context.extension.content.id.
  const pageId = payload.context?.content?.id
    ?? payload.context?.contentId
    ?? payload.context?.extension?.content?.id
    ?? null;

  // Macro instance → Word puts it on context.config; PDF on extensionPayload.config.
  const customContentId = payload.context?.config?.customContentId
    ?? payload.extensionPayload?.config?.customContentId
    ?? null;
  // ADR-0013: a flagged macro names its content by draftKey until it is Bound.
  const rawDraftKey = payload.context?.config?.draftKey ?? payload.extensionPayload?.config?.draftKey ?? null;
  const draftKey = typeof rawDraftKey === 'string' && /^[A-Za-z0-9-]{16,64}$/.test(rawDraftKey) ? rawDraftKey : null;

  // Connect-era uuid-only macro: its backup PNG is named after the uuid
  // (src/lib/legacyMacroUuid.js). Only used when there is no customContentId.
  // Word, PDF and body.view put the config in different places; read them all,
  // as for customContentId above.
  const macroConfigs = [payload.context?.config, payload.extensionPayload?.config, payload.config]
    .filter((c) => c && typeof c === 'object');
  const legacyUuid = customContentId || draftKey
    ? null
    : (macroConfigs.map((c) => legacyMacroUuid(c)).find(Boolean) ?? null);
  // Keys only, never values: sizes the remaining missing_custom_content_id
  // causes (empty config, unresolved draftKey, ...) without copying content.
  const macroConfigKeys = [...new Set(macroConfigs.flatMap((c) => Object.keys(c)))]
    .filter((k) => !k.startsWith('_')).sort().join(',');
  // 'empty': a config object is there but holds no key of ours (only
  // `_`-prefixed host keys, or none): a macro instance with no parameters at
  // all. 'absent': no config object anywhere in the payload.
  const macroConfigState = macroConfigs.length === 0 ? 'absent' : macroConfigKeys ? 'present' : 'empty';

  const attachmentName = customContentId
    ? `zenuml-${customContentId}.png`
    : legacyUuid ? `zenuml-${legacyUuid}.png` : null;

  // macroType is resolved separately (async, requires a custom-content GET —
  // see resolveMacroType) and attached to the context by the caller before
  // the first trackExportEvent call; default to 'none' ("not yet resolved")
  // so a caller that forgets the step still emits an explicit sentinel
  // instead of a silently absent property.
  return { format, cloudId, clientDomain, spaceKey, accountId, pageId, customContentId, draftKey, legacyUuid, macroConfigKeys, macroConfigState, attachmentName, macroType: 'none' };
}

// ---------------------------------------------------------------------------
// TEMPORARY DIAGNOSTIC (#554) — identify what triggers `exportType: 'other'`.
//
// Measured on production 2026-08-19..25: `other` is 87,608 of 93,786 adfExport
// invocations and 46,417 of 47,878 export failures. Atlassian documents
// `exportType` only as `pdf`, `word` or `other`, with `other` as the catch-all,
// and the Developer Console groups invocations by our own function name, so
// nothing we hold today names the caller. Several tenants fire this on a fixed
// schedule (one alternates 20/10 invocations every hour around the clock;
// another fires ~3,100 inside a single hour each day), and two accounts swept
// 262 and 257 distinct spaces in a week — the shape of a scheduled export tool.
//
// Delete this block, `redactPayloadShape`, and its call site once #554 names
// the trigger.
// ---------------------------------------------------------------------------

/** Sample rate for the #554 payload-shape log. 1% of ~12,500 invocations/day. */
const OTHER_EXPORT_SHAPE_SAMPLE_RATE = 0.01;

/**
 * Keys whose values can carry page or diagram content rather than structure.
 * Their subtrees are reduced to key names only, so the diagnostic never copies
 * customer content into the app log.
 */
const SHAPE_LOG_CONTENT_KEYS = new Set([
  'parameters', 'body', 'value', 'title', 'text', 'content', 'macroParams',
]);

/**
 * Reduces a payload to a shape-only view for diagnostic logging: object keys
 * survive, long strings collapse to `String(<length>)`, arrays report their
 * length and first entries, and recursion stops at depth 4. Short strings are
 * kept because the identifying signal we are looking for is one — an app key,
 * a module key, or an enum value.
 */
export function redactPayloadShape(value, depth = 0, key = '') {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.length > 80 ? `String(${value.length})` : value;
  if (typeof value !== 'object') return value;
  if (Array.isArray(value)) {
    if (depth >= 4) return `Array(${value.length})`;
    return { _len: value.length, _sample: value.slice(0, 2).map((v) => redactPayloadShape(v, depth + 1)) };
  }
  const entries = Object.entries(value);
  if (depth >= 4) return `Object(${entries.length})`;
  if (SHAPE_LOG_CONTENT_KEYS.has(key)) return { _keys: entries.map(([k]) => k) };
  return Object.fromEntries(entries.map(([k, v]) => [k, redactPayloadShape(v, depth + 1, k)]));
}

/**
 * Common join-key fields included on every export tracking event so we can
 * left-join to the frontend `attachment_upload_*` events on
 * (cloud_id, custom_content_id, page_id). Also carries `macro_type` (#435)
 * so export failures/successes can be sized per diagram type.
 */
export function joinKeyProps(ctx) {
  return {
    account_id: ctx.accountId,
    client_domain: ctx.clientDomain,
    cloud_id: ctx.cloudId,
    space_key: ctx.spaceKey,
    page_id: ctx.pageId,
    custom_content_id: ctx.customContentId,
    attachment_name: ctx.attachmentName,
    format: ctx.format,
    macro_type: ctx.macroType ?? 'none',
    ...(ctx.legacyUuid ? { legacy_uuid: ctx.legacyUuid } : {}),
  };
}

/**
 * Sends a single event to Mixpanel /import.
 * Awaited — Forge's serverless runtime kills pending promises when the handler returns,
 * so fire-and-forget is not reliable here.
 * Uses a 3-second timeout so a slow Mixpanel call never blocks the export response.
 * Never throws — a tracking failure must never break the export function.
 */
export async function trackExportEvent(eventName, properties) {
  // Forge variables are scoped by environment. Staging deploys set this flag;
  // production leaves it unset so real export telemetry continues.
  if (process.env.MIXPANEL_DISABLED === 'true') return;
  const token = process.env.MIXPANEL_TOKEN;
  if (!token) {
    console.debug('Export: MIXPANEL_TOKEN not set — skipping analytics');
    return;
  }
  // Quota sampling (src/lib/exportSampling.js). Null means "drop this one";
  // otherwise the returned props carry the `sample_rate` stamp that lets a
  // count be extrapolated as `count / sample_rate`.
  const sampleProps = decideExportSample(eventName);
  if (sampleProps === null) return;
  try {
    const body = JSON.stringify([{
      event: eventName,
      properties: {
        token,
        time: Math.floor(Date.now() / 1000),
        distinct_id: properties.account_id ?? properties.client_domain ?? 'forge_export',
        // Mixpanel requires $insert_id to be at most 36 bytes and contain only
        // alphanumeric characters or hyphens. A previous semantic key included
        // the event, cloud, page and macro identities plus a timestamp; Mixpanel
        // stored only its first 36 characters, before the page and macro identity,
        // so same-tenant exports still collided. A UUID fits the contract and is
        // unique per handler event, including same-millisecond macro exports.
        //
        // Measured 2026-08-16: `exportMacro` ran 12,407 times in 24h on Lite
        // production (Developer Console, invocations grouped by Source) while
        // Mixpanel recorded 65 `macro_export_requested` for the same day. The
        // the UUID below is what separates those collapsed events.
        //
        // ANALYSIS BREAK: counts before and after this ships are not comparable.
        // A rise in export volume on the changeover date is this fix landing,
        // not a change in user behaviour.
        $insert_id: crypto.randomUUID(),
        source: 'forge_export',
        ...properties,
        // The sampler returns the final absolute rate. Caller metadata must
        // not replace it or make downstream extrapolation wrong.
        ...sampleProps,
      },
    }]);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3000);

    try {
      const response = await fetch('https://api.mixpanel.com/import?strict=1', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Basic ${btoa(`${token}:`)}`,
        },
        body,
        signal: controller.signal,
      });

      if (!response.ok) {
        const text = await response.text();
        console.warn(`Export: Mixpanel import failed (${response.status}): ${text}`);
      }
    } finally {
      clearTimeout(timeout);
    }
  } catch (e) {
    console.warn('Export: analytics tracking error:', e?.message);
  }
}

// A Forge function is stopped after 25 s, and `timeoutSeconds` does not apply
// to adfExport. No wait may end later than 10 s after the export started; the
// rest is left for the reads after it and for two analytics calls (3 s each).
const RATE_LIMIT_WAIT_WINDOW_MS = 10_000;
const RATE_LIMIT_MAX_RETRIES = 2;
const RATE_LIMIT_FIRST_DELAY_MS = 1000;

/**
 * Retries the Confluence reads an export cannot do without when they answer
 * 429, and only then. Create one per export: the retries and the wait window
 * are shared by all its reads, so an export sends at most two extra requests.
 *
 * Waits for Retry-After, or 1 s then 2 s when it is absent, unparseable or
 * shorter. Up to 30% is added so that the macros of one page, which export in
 * parallel, do not all retry at the same moment. When the wait does not fit,
 * the 429 is returned at once and `rateLimited` becomes true.
 */
export function createExportReader() {
  const waitUntil = Date.now() + RATE_LIMIT_WAIT_WINDOW_MS;
  let retriesLeft = RATE_LIMIT_MAX_RETRIES;
  const reader = {
    rateLimited: false,
    async read(request) {
      for (let backoff = RATE_LIMIT_FIRST_DELAY_MS; ; backoff *= 2) {
        const response = await request();
        if (response?.status !== 429) return response;
        const delay = Math.max(backoff, parseRetryAfterMs(response.headers?.get('retry-after')) ?? 0);
        const timeLeft = waitUntil - Date.now();
        if (retriesLeft === 0 || delay > timeLeft) {
          reader.rateLimited = true;
          return response;
        }
        retriesLeft -= 1;
        await new Promise((resolve) => setTimeout(resolve, Math.min(delay * (1 + 0.3 * Math.random()), timeLeft)));
      }
    },
  };
  return reader;
}

/**
 * Spreads fallback telemetry into an event's properties. Returns {} when the
 * fallback path wasn't taken so we don't bloat every export event.
 */
function fallbackProps(info) {
  if (!info) return {};
  const out = { used_asuser_fallback: true };
  if (info.status !== null) out.fallback_http_status = info.status;
  if (info.error_name !== null) out.fallback_error_name = info.error_name;
  return out;
}

/**
 * Reads custom content at most ONCE per export, and only when a caller on a
 * failure path actually needs it. Memoised on `ctx`, so repeated failure
 * telemetry reads share the single request.
 *
 * Also sets `ctx.macroType`, which is why a failure event carries the real type
 * while `macro_export_requested` / `macro_export_succeeded` carry `'none'` —
 * the success path deliberately never reads (see the handler comment).
 */
async function ensureCustomContentParsed(ctx) {
  if (ctx.customContentParsed === undefined) {
    ctx.customContentParsed = await fetchCustomContentParsed(ctx.customContentId);
    ctx.macroType = macroTypeFromParsed(ctx.customContentParsed);
  }
  return ctx.customContentParsed;
}

/**
 * Reads the export PNG's own pixel width/height without downloading the
 * whole file: a byte-Range request for the first 32 bytes is enough to cover
 * the PNG signature + IHDR chunk (see src/lib/pngDimensions.js). If the
 * Confluence attachment endpoint ignores the Range header it just returns the
 * full file — readPngDimensions only reads the leading bytes it needs either
 * way, so correctness doesn't depend on Range support, only bandwidth does.
 *
 * Never throws: a failure here must not fail the whole export (the diagram
 * still exports, just without a declared intrinsic size — the pre-existing
 * mediaSingle-only-width behavior). Logged with console.error and surfaced
 * via the `media_width_px`/`media_height_px: null` telemetry on the success
 * event, so the degrade stays visible rather than silently masked.
 *
 * `usedAsUser` picks the SAME identity that resolved the attachments lookup
 * (asApp() vs the asUser() 404-fallback, see the handler) — a page asApp()
 * can't read is a page it likely can't download from either, so this avoids
 * a doomed second asApp() call on the fallback path.
 */
async function fetchPngDimensions(linksBase, downloadLink, attachmentName, pageId, usedAsUser) {
  const downloadUrl = `${linksBase}${downloadLink}`;
  try {
    const requester = usedAsUser ? api.asUser() : api.asApp();
    // requestConfluence rejects a plain string URL at runtime — @forge/api
    // requires a Route built from the `route` tagged template, or (as here,
    // where the full absolute URL is already known from `_links.base` +
    // `downloadLink`) `routeFromAbsolute`, which strips it down to the
    // pathname+search a Route carries. See the ReadonlyRoute brand check in
    // @forge/api's safeUrl.js — a bare string throws
    // "You must create your route using the 'route' export from
    // '@forge/api'", which is exactly the production error this fixes.
    const response = await requester.requestConfluence(routeFromAbsolute(downloadUrl), {
      headers: { Range: 'bytes=0-31' },
    });
    if (!response.ok) {
      throw new Error(`png_header_fetch_failed_${response.status}`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    return readPngDimensions(buffer);
  } catch (error) {
    console.error(`Export: failed to read PNG dimensions for ${attachmentName} on page ${pageId}:`, error);
    return null;
  }
}


// ADR-0013 (review item 11): diagram content types of every variant, so a
// flagged macro's draftKey can be resolved without knowing which app runs.
const DRAFT_KEY_CONTENT_TYPES = [
  'ac:com.zenuml.confluence-addon-lite:zenuml-content-sequence',
  'ac:com.zenuml.confluence-addon-lite:zenuml-content-graph',
  'ac:com.zenuml.confluence-addon:zenuml-content-sequence',
  'ac:com.zenuml.confluence-addon:zenuml-content-graph',
  'ac:gptdock-confluence:gpt-custom-content-key',
];

/**
 * The content a flagged macro (draftKey, no content id) names, looked up on
 * the host page only (ADR-0013 5.4), newest when there are two. Null when not
 * found or unreadable. Only runs for flagged macros, which are rare.
 */
export async function resolveDraftKeyContentId(pageId, draftKey, reader = createExportReader()) {
  let best = null;
  for (const type of DRAFT_KEY_CONTENT_TYPES) {
    try {
      let response = await reader.read(() => api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/custom-content?type=${type}&body-format=raw&limit=250`));
      for (let page = 0; response?.ok && page < 20; page++) {
      const json = await response.json();
      for (const child of json?.results ?? []) {
        const raw = child?.body?.raw?.value;
        if (typeof raw !== 'string' || !raw.includes(draftKey)) continue;
        let body;
        try { body = JSON.parse(raw); } catch { continue; }
        if (body?.draftKey !== draftKey || !child?.id) continue;
        const at = Date.parse(child?.version?.createdAt ?? '') || 0;
        if (!best || at > best.at) best = { id: String(child.id), at };
      }
      // Follow pagination (review: the 250 cap must not hide content).
      const next = json?._links?.next;
      const base = json?._links?.base ?? '';
      if (!next) break;
      const nextRoute = routeFromAbsolute(next.startsWith('http') ? next : `${base.replace(/\/wiki$/, '')}${next.startsWith('/wiki') ? next : `/wiki${next}`}`);
      response = await reader.read(() => api.asApp().requestConfluence(nextRoute));
      }
    } catch (error) {
      console.warn(`Export: draftKey lookup failed for ${type}`, error?.message ?? error);
    }
  }
  return best?.id ?? null;
}

/**
 * Read-only diagnostic for an unexplained missing PNG (Dec 2026: on one
 * site, PNGs that exported on 12-18 were absent from 12-19 on).
 * Answers two questions the plain `?filename=` lookup cannot: is the file
 * still on the page but trashed or archived, and does the page still hold
 * ANY attachments (a bulk removal empties both ours and everyone else's).
 * Uses the identity that just read the attachment list. Two GETs, only on
 * the not-found path; never throws, never writes.
 */
export async function probeMissingAttachment(requester, pageId, attachmentName) {
  const out = {};
  try {
    const other = await requester.requestConfluence(
      route`/wiki/api/v2/pages/${pageId}/attachments?filename=${attachmentName}&status=trashed&status=archived&limit=5`);
    if (other.ok) {
      const first = (await other.json())?.results?.[0];
      out.attachment_other_status = first?.status ?? 'none';
    } else {
      out.attachment_other_status = `http_${other.status}`;
    }
  } catch (error) {
    out.attachment_other_status = 'probe_threw';
    console.warn(`Export: trashed-attachment probe failed for ${attachmentName} on page ${pageId}: ${error?.message}`);
  }
  try {
    const all = await requester.requestConfluence(route`/wiki/api/v2/pages/${pageId}/attachments?limit=250`);
    if (all.ok) {
      const json = await all.json();
      const results = Array.isArray(json?.results) ? json.results : [];
      out.page_attachment_count = results.length;
      out.page_zenuml_attachment_count = results.filter((a) => String(a?.title ?? '').startsWith('zenuml-')).length;
      out.page_attachment_count_capped = Boolean(json?._links?.next);
    } else {
      out.page_attachment_probe_http_status = all.status;
    }
  } catch (error) {
    out.page_attachment_probe_http_status = -1;
    console.warn(`Export: page attachment probe failed on page ${pageId}: ${error?.message}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Export handler
// ---------------------------------------------------------------------------

export const handler = async (payload) => {
  const ctx = extractExportContext(payload);
  const reader = createExportReader();
  // ADR-0013 (review item 11): a flagged macro exports the content its
  // draftKey names on the host page.
  if (!ctx.customContentId && ctx.draftKey && ctx.pageId) {
    const found = await resolveDraftKeyContentId(ctx.pageId, ctx.draftKey, reader);
    if (found) {
      ctx.customContentId = found;
      ctx.attachmentName = `zenuml-${found}.png`;
    }
  }
  const { pageId, customContentId, attachmentName } = ctx;
  // The PNG lifecycle state is keyed by the same identifier as the attachment
  // name: the customContentId, or the legacy uuid for a Connect-era macro.
  const pngStateId = customContentId ?? ctx.legacyUuid;

  // #554 diagnostic — see redactPayloadShape above. Sampled, shape only.
  if (ctx.format === 'other' && Math.random() < OTHER_EXPORT_SHAPE_SAMPLE_RATE) {
    console.log(`Export #554: exportType=other payload shape ${JSON.stringify(redactPayloadShape(payload))}`);
  }

  // NO custom-content read on the success path. Measured on Lite production
  // 2026-08-16: `exportMacro` runs 12,407 times/day, 40.3% of ALL Forge
  // function invocations for the app — far more than the ~185/day of
  // `macro_export_requested` Mixpanel records, for reasons not yet established.
  // Reading custom content eagerly therefore added an HTTP round-trip to 40% of
  // invocations, against a month-end compute projection already at ~94% of the
  // free allowance.
  //
  // The read is now deferred to the paths that genuinely need it — the failure
  // events and the PlantUML server render, both of which already sit behind a
  // failed attachment lookup. `ensureCustomContentParsed` memoises it on `ctx`,
  // so those paths still make exactly one read between them.
  //
  // Consequence, accepted deliberately: `macro_export_requested` and
  // `macro_export_succeeded` carry `macro_type: 'none'`. Analysis gets the
  // COMPOSITION of failures by type, not a per-type failure RATE — the
  // denominator is gone. #434's sizing needs the composition, which survives.
  await trackExportEvent('macro_export_requested', joinKeyProps(ctx));

  try {
    if (!customContentId && reader.rateLimited) {
      await trackExportEvent('macro_export_failed', {
        ...joinKeyProps(ctx),
        failure_reason: 'custom_content_api_429',
        http_status: 429,
      });
      return createErrorDocument(RATE_LIMITED_MESSAGE);
    }

    if (!customContentId && !ctx.legacyUuid) {
      console.warn(`Export: no customContentId, page ${pageId}`);
      await trackExportEvent('macro_export_failed', {
        ...joinKeyProps(ctx),
        // A macro whose config holds no key at all is told apart from one
        // whose config lacks an id (or has no config): both were
        // `missing_custom_content_id` before.
        failure_reason: ctx.macroConfigState === 'empty' ? 'empty_macro_config' : 'missing_custom_content_id',
        macro_config_keys: ctx.macroConfigKeys,
        macro_config_state: ctx.macroConfigState,
      });
      return createErrorDocument("Diagram content not available for export");
    }

    let response = await reader.read(() => api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/attachments?filename=${attachmentName}`));

    // asApp() returns 404 for pages the app principal can't read (space restrictions, page restrictions).
    // Fall back to asUser(), which has the exporting user's permissions. Keep the original 404 if asUser
    // also fails so analytics still records `attachments_api_404` with the right failure_reason.
    //
    // The fallback path is the new failure mode introduced by switching to asApp() (issue #74) —
    // track usage so we can measure how often it triggers and whether it succeeds.
    let fallbackInfo = null;
    let usedAsUser = false;
    if (!response.ok && response.status === 404) {
      fallbackInfo = { used: true, status: null, error_name: null };
      try {
        const userResponse = await reader.read(() => api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}/attachments?filename=${attachmentName}`));
        fallbackInfo.status = userResponse.status;
        if (userResponse.ok) {
          response = userResponse;
          usedAsUser = true;
        } else if (userResponse.status === 429) {
          // The page was never checked as the user, so do not report the app's 404.
          response = userResponse;
        }
      } catch (e) {
        fallbackInfo.error_name = e?.name ?? 'UnknownError';
        console.warn(`Export: asUser() fallback threw for ${attachmentName} on page ${pageId}: ${e?.message}`);
      }
    }

    if (!response.ok) {
      const errorBody = await response.text();
      console.error(`Export: attachments API ${response.status} for ${attachmentName} on page ${pageId}`, errorBody);
      // #654: when the asUser() retry threw NEEDS_AUTHENTICATION_ERR there was no user
      // credential (guest, anonymous, or server-side export). That says nothing about the
      // page, so it must not be recorded as a missing/unreadable page (`attachments_api_404`).
      let failureReason;
      if (response.status === 401 || response.status === 403) {
        failureReason = 'needs_authentication';
      } else if (fallbackInfo?.error_name === 'NEEDS_AUTHENTICATION_ERR') {
        failureReason = 'no_user_credential';
      } else {
        failureReason = `attachments_api_${response.status}`;
      }
      // Failure path — resolve the type here so this event is sizeable by
      // diagram type. The success path never reaches this and never reads.
      await ensureCustomContentParsed(ctx);
      await trackExportEvent('macro_export_failed', {
        ...joinKeyProps(ctx),
        failure_reason: failureReason,
        http_status: response.status,
        ...fallbackProps(fallbackInfo),
      });
      return createErrorDocument(response.status === 429
        ? RATE_LIMITED_MESSAGE
        : `Failed to fetch attachments: ${response.status}`);
    }

    const attachmentsData = await response.json();

    if (!attachmentsData?.results?.length) {
      console.debug(`Export: ${attachmentName} not found on page ${pageId}`);

      // The attachment lookup succeeded and returned no file. Only now may a
      // remembered lifecycle state explain the missing image. Use the same
      // Confluence identity that successfully read the attachment list.
      const requester = usedAsUser ? api.asUser() : api.asApp();
      const propertyRequest = (url, method, body) => requester.requestConfluence(
        routeFromAbsolute(new URL(url, payload.context?.siteUrl ?? 'https://example.atlassian.net').href),
        { method, ...(body ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}) },
      );
      const propertyFailures = [];
      const propertyFailure = (operation, error) => {
        console.warn(`Export: PNG state ${operation} failed: ${error?.message}`);
        propertyFailures.push({ operation, error });
      };
      const reportPropertyFailures = async () => {
        for (const failure of propertyFailures.splice(0)) {
          const { outcome, ...described } = describePngStateFailure(failure.operation, failure.error);
          await trackExportEvent(outcome === 'skipped' ? 'png_export_state_persistence_skipped' : 'png_export_state_persistence_failed', {
            ...joinKeyProps(ctx), png_export_property_operation: failure.operation,
            ...described, surface: 'backend',
          });
        }
      };
      const stored = await readPngState(propertyRequest, pageId, pngStateId, propertyFailure);
      await reportPropertyFailures();
      const known = stored.kind === 'ok' && stored.value.state !== 'ready';
      const probe = await probeMissingAttachment(requester, pageId, attachmentName);
      if (known) {
        await trackExportEvent('macro_export_placeholder_shown', {
          ...joinKeyProps(ctx),
          png_export_placeholder_reason: stored.value.state,
          ...fallbackProps(fallbackInfo),
          ...probe,
        });
        return createErrorDocument(PNG_PLACEHOLDER_MESSAGE);
      }

      // Failure telemetry still needs the real diagram type. The removed
      // PlantUML server-render fallback used to trigger this lazy read as a
      // side effect; keep the diagnostic behavior without the external fetch.
      await ensureCustomContentParsed(ctx);
      await trackExportEvent('macro_export_failed', {
        ...joinKeyProps(ctx),
        failure_reason: 'attachment_not_found',
        ...fallbackProps(fallbackInfo),
        ...probe,
      });
      if (stored.kind !== 'error') {
        const now = Date.now();
        const wrote = await writePngState(propertyRequest, {
          pageId, customContentId: pngStateId, state: 'missing', attemptId: `export-${crypto.randomUUID()}`,
          startedAt: now, startAttempt: true,
          expectedVersion: stored.kind === 'absent' ? null : stored.version,
        }, propertyFailure, now);
        await reportPropertyFailures();
        if (wrote) await trackExportEvent('png_export_state_changed', {
          ...joinKeyProps(ctx), png_export_state: 'missing', surface: 'backend',
        });
      }
      return createErrorDocument(PNG_PLACEHOLDER_MESSAGE);
    }

    const attachment = attachmentsData.results[0];
    // The v2 attachments list normally carries a top-level `_links.base`, but
    // some tenants/proxies return a 200 body without it (the unexpected-shape
    // case that crashed the upload path as `_links.base` TypeError until that
    // path moved to V2). Guard the read so a missing `_links` surfaces as a
    // tracked `macro_export_failed` instead of an opaque runtime TypeError.
    const baseUrl = attachmentsData._links?.base;
    if (!baseUrl) {
      console.error(`Export: attachments response missing _links.base for ${attachmentName} on page ${pageId}`);
      await trackExportEvent('macro_export_failed', {
        ...joinKeyProps(ctx),
        failure_reason: 'missing_links_base',
        ...fallbackProps(fallbackInfo),
      });
      return createErrorDocument("Failed to resolve the diagram download link. Please reopen the Confluence page to regenerate the image, then export again.");
    }

    // The export ADF must reference the PNG as a native Confluence media file,
    // never as an external URL — see createMediaDocument below. Without a
    // fileId there is nothing to reference, so surface it instead of degrading.
    if (!attachment.fileId) {
      console.error(`Export: attachment ${attachmentName} on page ${pageId} carries no fileId`);
      await trackExportEvent('macro_export_failed', {
        ...joinKeyProps(ctx),
        failure_reason: 'missing_file_id',
        ...fallbackProps(fallbackInfo),
      });
      return createErrorDocument('Diagram image reference not available for export');
    }

    console.info(`Export: found ${attachmentName} on page ${pageId}`);

    // The file media node is sized from the media file's own metadata, not
    // from mediaSingle's width/widthType hint — measured on lite-stg
    // 2026-08-19: with no width attrs the placed image was 1.77in; with a
    // mediaSingle width hint (either percentage or an equal-valued pixel
    // count) it was 5.38in, never the 6.68in the previous `type: "external"`
    // node produced for the same page. Declaring the image's own intrinsic
    // width/height directly on the media node (not just on mediaSingle) is
    // the ADF-documented way to give a file node a natural size; see
    // fetchPngDimensions below for how those pixels are read without a full
    // download.
    const dimensions = await fetchPngDimensions(baseUrl, attachment.downloadLink, attachmentName, pageId, usedAsUser);

    await trackExportEvent('macro_export_succeeded', {
      ...joinKeyProps(ctx),
      ...fallbackProps(fallbackInfo),
      media_width_px: dimensions?.width ?? null,
      media_height_px: dimensions?.height ?? null,
    });

    return createMediaDocument(attachment.fileId, pageId, dimensions);

  } catch (error) {
    const errorName = error?.name ?? 'UnknownError';
    const errorMessageText = errorMessage(error);
    const errorStatus = error?.status;
    const isKnownError = errorName === 'NEEDS_AUTHENTICATION_ERR';
    const failureReason = isKnownError ? 'needs_authentication' : `unexpected_error:${errorName}`;
    const errorStack = !isKnownError
      ? String(error?.stack ?? '').slice(0, 500)
      : undefined;
    console.error('Export function error:', error);
    await trackExportEvent('macro_export_failed', {
      ...joinKeyProps(ctx),
      failure_reason: failureReason,
      error_name: errorName,
      error_message: errorMessageText,
      error_stack: errorStack,
      http_status: errorStatus,
    });
    return createErrorDocument("Error generating export content");
  }
};

// The reader of an exported PDF or Word file cannot act on a cause, and none
// of these states is a proven admin-only cause (ADR-0013 E1; upload_denied is
// any 401/403). One neutral line for every state; the state itself is in
// telemetry (png_export_placeholder_reason). IMPACT-MAP F39.
export const PNG_PLACEHOLDER_MESSAGE = "Diagram image isn't available in this export yet.";

// Shown when Confluence still answers 429 after the retries. The diagram may
// well exist, so the text must not say that it does not.
export const RATE_LIMITED_MESSAGE = "Confluence was busy, so this diagram couldn't be loaded for this export. Try exporting again later.";


// ---------------------------------------------------------------------------
// ADF helpers
// ---------------------------------------------------------------------------

export function createErrorDocument(message) {
  return {
    type: "doc",
    version: 1,
    content: [
      {
        type: "paragraph",
        content: [
          {
            type: "text",
            text: message
          }
        ]
      }
    ]
  };
}

/**
 * Builds the export document as a native Confluence media reference.
 *
 * A media node of type "external" pointing at the attachment download endpoint
 * needs a Confluence session. Confluence's own export pipeline has one; a
 * third-party exporter running outside the page context does not, so it
 * received 404 and dropped the image. Reproduced with Scroll PDF Exporter on
 * 2026-08-19 — see docs/debugging/scroll-pdf-export.md for the issue report.
 *
 * A file media node carries only the fileId and the page's media collection.
 * Every renderer resolves it with its own credentials, so the diagram keeps the
 * access control the page already has and no URL is published.
 *
 * `dimensions` is the export PNG's own {width, height} in px (fetchPngDimensions),
 * or null if that read failed. When known, it is declared BOTH on the media
 * node (its documented "intrinsic size" attrs) and on mediaSingle (the width
 * hint alone was measured insufficient — see the call site's comment) —
 * candidate fix for the placement-width regression tracked in this PR; not
 * yet confirmed against a real PDF export, see the PR body for the
 * pdfimages -list measurement.
 *
 * Falls back to the pre-existing mediaSingle-only 760px hint when dimensions
 * are unknown, matching the behavior this replaces.
 */
function createMediaDocument(fileId, pageId, dimensions) {
  const mediaAttrs = {
    "type": "file",
    "id": fileId,
    "collection": `contentId-${pageId}`,
  };
  const mediaSingleAttrs = { "layout": "center" };

  if (dimensions) {
    mediaAttrs.width = dimensions.width;
    mediaAttrs.height = dimensions.height;
    mediaSingleAttrs.width = dimensions.width;
    mediaSingleAttrs.widthType = "pixel";
  } else {
    mediaSingleAttrs.width = 760;
    mediaSingleAttrs.widthType = "pixel";
  }

  return {
    type: "doc",
    version: 1,
    content: [
      {
        "type": "mediaSingle",
        "attrs": mediaSingleAttrs,
        "content": [
          {
            "type": "media",
            "attrs": mediaAttrs
          }
        ]
      }
    ]
  };
}
