import api, { route, getAppContext } from '@forge/api';
import { kvs } from '@forge/kvs';
import { FeatureFlags } from '@forge/feature-flags';
import { InvocationError, InvocationErrorCode } from '@forge/events';
import { createDraftPage, createCustomContentForMacro, publishDraft } from './createDemoPage';
import { heading, paragraph, macroExtension } from './demoPageContent';
import { variantForAppId, isHoldout } from './sample-page-variants';
import { chooseMostActiveSpace } from './sample-page-space';
import { trackSamplePageEvent } from './sample-page-analytics';

// One sample page per site, created asApp when the app is newly installed.
// Design: docs/superpowers/specs/2026-12-07-sample-page-new-install-design.md
//
// Marker (Forge KVS, per installation), key MARKER_KEY:
//   { state: 'claimed', at }                         an invocation is working
//   { state: 'done', pageId, spaceKey, createdAt }   terminal
//   { state: 'skipped', reason, at }                 terminal (existing_usage,
//                                                    existing_sample_page,
//                                                    holdout, no_space)
//   { state: 'failed', attempts, at }                NOT terminal
// The claim is written with keyPolicy FAIL_IF_EXISTS, so concurrent or
// repeated deliveries cannot both create. Deleting or archiving the page never
// clears 'done', so a removed page is not recreated.

export const MARKER_KEY = 'sample-page:site';
export const FLAG_ID = 'sample-page-enabled';
export const SAMPLE_LABEL = 'zenuml-sample-page';
export const PAGE_PROPERTY_KEY = 'zenuml-sample-page';
// Forge retries a lifecycle trigger "up to 4 times" when the handler returns
// an InvocationError (life-cycle events docs). retryContext.retryCount counts
// the retries already made.
export const MAX_RETRIES = 4;
const RETRY_AFTER_SECONDS = 120;
// A claim older than this belongs to a crashed invocation.
const CLAIM_STALE_MS = 10 * 60 * 1000;

const TERMINAL = new Set(['done', 'skipped']);

class StepError extends Error {
  constructor(step, status, detail) {
    super(`${step} failed (${status})${detail ? `: ${String(detail).slice(0, 300)}` : ''}`);
    this.step = step;
    this.status = status;
  }
}

function log(event, fields) {
  console.log(JSON.stringify({ event: `sample_page_${event}`, ...fields }));
}

async function isFlagOn(installContext, environmentType) {
  const flags = new FeatureFlags();
  try {
    await flags.initialize({ environment: String(environmentType || 'development').toLowerCase() });
    return flags.checkFlag(
      { identifiers: { installContext }, attributes: { installContext } },
      FLAG_ID,
      false,
    );
  } catch (e) {
    log('flag_error', { error: String(e && e.message) });
    return false;
  } finally {
    try {
      flags.shutdown();
    } catch {
      // ignore
    }
  }
}

// Atomic claim. Returns null when this invocation owns the claim, else the
// marker that blocked it.
async function claim() {
  const value = { state: 'claimed', at: new Date(Date.now()).toISOString() };
  try {
    await kvs.set(MARKER_KEY, value, { keyPolicy: 'FAIL_IF_EXISTS' });
    return null;
  } catch (e) {
    const existing = await kvs.get(MARKER_KEY);
    if (existing === undefined) throw e; // not a conflict: let the caller retry
    return existing;
  }
}

async function cql(query) {
  const res = await api
    .asApp()
    .requestConfluence(route`/wiki/rest/api/search?cql=${query}&limit=1`, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new StepError('search', res.status);
  const body = await res.json();
  return (body && body.results && body.results.length) || 0;
}

async function siteHasDiagrams(variant) {
  const types = variant.usageContentTypes.map((t) => `"${t}"`).join(', ');
  return (await cql(`type in (${types})`)) > 0;
}

async function siteHasSamplePage() {
  return (await cql(`type = page and label = "${SAMPLE_LABEL}"`)) > 0;
}

function buildAdf(variant, macros, idToContentId, appCtx) {
  const forge = {
    appId: appCtx.appAri && appCtx.appAri.appId,
    environmentId: appCtx.environmentAri && appCtx.environmentAri.environmentId,
    environmentType: appCtx.environmentType,
  };
  const content = [
    paragraph(
      `These diagrams are live ${variant.appLabel} macros. Open one to see its source, edit it, or copy it into your own page.`,
    ),
  ];
  for (const macro of macros) {
    content.push(heading(2, macro.sectionTitle));
    content.push(paragraph(macro.sectionLead));
    content.push(
      macroExtension({ macroKey: macro.macroKey, customContentId: idToContentId[macro.id], ...forge }),
    );
  }
  content.push(heading(2, 'About this page'));
  content.push(
    paragraph(
      `This sample page was created by the ${variant.appLabel} app when it was installed on this site, so your team can see working diagrams and copy them. It is created once per site. If you delete it, we will not recreate it.`,
    ),
  );
  return { type: 'doc', version: 1, content };
}

export function samplePageTitle(variant) {
  return `Sample diagrams from ${variant.appLabel}`;
}

async function createSamplePage(variant, space) {
  const title = samplePageTitle(variant);
  const draft = await createDraftPage(space.id, title);
  if (!draft.ok) throw new StepError('draft', draft.status, draft.detail);

  const idToContentId = {};
  for (const macro of variant.macros) {
    const body = { ...macro.body, samplePageId: String(draft.pageId) };
    const cc = await createCustomContentForMacro({ ...macro, body }, draft.pageId, variant.contentType);
    if (!cc.ok) throw new StepError('custom_content', cc.status, cc.detail);
    idToContentId[macro.id] = cc.contentId;
  }

  const adf = buildAdf(variant, variant.macros, idToContentId, getAppContext());
  const published = await publishDraft(draft.pageId, space.id, adf, title, 'Sample page published');
  if (!published.ok) throw new StepError('publish', published.status, published.detail);
  return String(published.pageId);
}

// After publish: label (what the existing-sample-page guard searches for) and
// property (what readers of the page can check). Best effort; never retried.
async function tagPage(pageId) {
  const calls = [
    api.asApp().requestConfluence(route`/wiki/rest/api/content/${pageId}/label`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify([{ prefix: 'global', name: SAMPLE_LABEL }]),
    }),
    api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}/properties`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ key: PAGE_PROPERTY_KEY, value: { samplePage: true, createdAt: new Date(Date.now()).toISOString() } }),
    }),
  ];
  const results = await Promise.allSettled(calls);
  results.forEach((r, i) => {
    if (r.status === 'rejected' || !r.value.ok) {
      log('tag_failed', { pageId, what: i === 0 ? 'label' : 'property', status: r.status === 'rejected' ? 'error' : r.value.status });
    }
  });
}

function distinctIdFor(event, context) {
  if (event && event.installerAccountId) return event.installerAccountId;
  if (event && event.id) return `installation:${event.id}`;
  return `site:${siteId(context)}`;
}

function siteId(context) {
  return context.cloudId || String(context.installContext || '').split('/').pop() || null;
}

function baseProps(variant, context, event) {
  return {
    product_type: variant.productType,
    cloud_id: siteId(context),
    installation_id: (event && event.id) || null,
  };
}

async function finishSkipped(reason, variant, context, event, terminal) {
  if (terminal) {
    await kvs.set(MARKER_KEY, { state: 'skipped', reason, at: new Date(Date.now()).toISOString() });
  }
  await trackSamplePageEvent(
    'sample_page_skipped',
    distinctIdFor(event, context),
    { ...baseProps(variant, context, event), reason },
    [String(context.installContext), reason],
  );
  log('skipped', { reason, installContext: context.installContext });
  return { outcome: 'skipped', reason };
}

export async function handleInstalled(event, context = {}) {
  if (!event || event.eventType !== 'avi:forge:installed:app') return { outcome: 'not_an_install' };
  const appCtx = getAppContext();
  const variant = variantForAppId(appCtx && appCtx.appAri && appCtx.appAri.appId);
  if (!variant) return { outcome: 'unsupported_variant' };
  const installContext = context.installContext;

  if (!(await isFlagOn(installContext, appCtx.environmentType))) {
    return finishSkipped('flag_off', variant, context, event, false);
  }

  const retryCount = (event.retryContext && event.retryContext.retryCount) || 0;
  let blocking;
  try {
    blocking = await claim();
  } catch (e) {
    return retryOrFail(e, retryCount, variant, context, event, false);
  }
  if (blocking) {
    if (TERMINAL.has(blocking.state)) return { outcome: 'already_done', state: blocking.state };
    const age = Date.now() - Date.parse(blocking.at || 0);
    if (blocking.state === 'claimed' && Number.isFinite(age) && age < CLAIM_STALE_MS) {
      return { outcome: 'in_progress' };
    }
    // Stale claim or earlier 'failed': take it over.
    await kvs.set(MARKER_KEY, { state: 'claimed', at: new Date(Date.now()).toISOString() });
  }

  let space;
  try {
    if (await siteHasDiagrams(variant)) return finishSkipped('existing_usage', variant, context, event, true);
    if (await siteHasSamplePage()) return finishSkipped('existing_sample_page', variant, context, event, true);
    if (isHoldout(installContext)) return finishSkipped('holdout', variant, context, event, true);
    space = await chooseMostActiveSpace(Date.now());
    if (!space) return finishSkipped('no_space', variant, context, event, true);
  } catch (e) {
    return retryOrFail(e, retryCount, variant, context, event, true);
  }

  let pageId;
  try {
    pageId = await createSamplePage(variant, space.space);
  } catch (e) {
    return retryOrFail(e, retryCount, variant, context, event, true);
  }

  // The page exists from here on. Nothing below may trigger a retry, or a
  // failure would produce a second page.
  const createdAt = new Date(Date.now()).toISOString();
  try {
    await tagPage(pageId);
    await kvs.set(MARKER_KEY, { state: 'done', pageId, spaceKey: space.space.key, createdAt });
  } catch (e) {
    log('marker_write_failed', { pageId, error: String(e && e.message) });
  }
  await trackSamplePageEvent(
    'sample_page_created',
    distinctIdFor(event, context),
    { ...baseProps(variant, context, event), space_key: space.space.key, page_id: pageId, editors_30d: space.editors },
    [String(context.installContext), pageId],
  );
  log('created', { installContext, pageId, spaceKey: space.space.key, editors: space.editors });
  return { outcome: 'created', pageId, spaceKey: space.space.key };
}

async function retryOrFail(error, retryCount, variant, context, event, claimed) {
  log('attempt_failed', { retryCount, error: String(error && error.message) });
  if (retryCount < MAX_RETRIES) {
    // Release the claim so the retry re-claims atomically.
    if (claimed) await kvs.delete(MARKER_KEY).catch(() => {});
    return new InvocationError({
      retryAfter: RETRY_AFTER_SECONDS,
      retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
      retryData: { step: error && error.step },
    });
  }
  await kvs
    .set(MARKER_KEY, { state: 'failed', attempts: retryCount + 1, at: new Date(Date.now()).toISOString() })
    .catch(() => {});
  await trackSamplePageEvent(
    'sample_page_skipped',
    distinctIdFor(event, context),
    {
      ...baseProps(variant, context, event),
      reason: 'failed',
      failed_step: (error && error.step) || 'unknown',
      http_status: (error && error.status) || null,
    },
    [String(context.installContext), 'failed', String(retryCount)],
  );
  return { outcome: 'failed', step: error && error.step };
}

const REMOVAL_BY_EVENT = {
  'avi:confluence:trashed:page': 'trashed',
  'avi:confluence:archived:page': 'archived',
  'avi:confluence:deleted:page': 'deleted',
};

// Page trashed / archived / deleted. One KVS read per event; Confluence is
// never called. Records the first removal of the sample page and keeps the
// marker terminal.
export async function handleRemoved(event, context = {}) {
  const removal = REMOVAL_BY_EVENT[event && event.eventType];
  const pageId = event && event.content && String(event.content.id);
  if (!removal || !pageId) return { outcome: 'ignored' };
  const marker = await kvs.get(MARKER_KEY);
  if (!marker || marker.state !== 'done' || String(marker.pageId) !== pageId) return { outcome: 'ignored' };
  if (marker.removed) return { outcome: 'already_recorded' };
  await kvs.set(MARKER_KEY, { ...marker, removed: removal, removedAt: new Date(Date.now()).toISOString() });
  const appCtx = getAppContext();
  const variant = variantForAppId(appCtx && appCtx.appAri && appCtx.appAri.appId);
  await trackSamplePageEvent(
    'sample_page_removed',
    distinctIdFor(null, context),
    {
      product_type: variant ? variant.productType : 'unknown',
      cloud_id: siteId(context),
      page_id: pageId,
      space_key: marker.spaceKey,
      removal,
      days_since_created: Math.floor((Date.now() - Date.parse(marker.createdAt)) / 86400000),
    },
    [pageId, 'removed'],
  );
  return { outcome: 'recorded', removal };
}

export const installedHandler = handleInstalled;
export const removedHandler = handleRemoved;
