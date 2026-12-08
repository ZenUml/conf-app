import api, { route, getAppContext } from '@forge/api';
import { kvs } from '@forge/kvs';
import { FeatureFlags } from '@forge/feature-flags';
import { InvocationError, InvocationErrorCode } from '@forge/events';
import { createDraftPage, createCustomContentForMacro, publishDraft } from './createDemoPage';
import { heading, paragraph, macroExtension } from './demoPageContent';
import { variantForAppId, isHoldout, USAGE_PRODUCTS, SHARED_USAGE, samplePageTitles } from './sample-page-variants';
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
//   { state: 'retry_pending', guards, at }           a Forge retry is due
//   { state: 'failed', attempts, guards, at }        NOT terminal
// The claim is written with keyPolicy FAIL_IF_EXISTS, so concurrent or
// repeated deliveries cannot both create. Deleting or archiving the page never
// clears 'done', so a removed page is not recreated.

export const MARKER_KEY = 'sample-page:site';
export const FLAG_ID = 'sample-page-enabled';
// Neutral name: the label shows on every variant's page, Diagramly included.
export const SAMPLE_LABEL = 'sample-diagrams';
export const PAGE_PROPERTY_KEY = 'sample-diagrams';
// Forge retries a lifecycle trigger "up to 4 times" when the handler returns
// an InvocationError (life-cycle events docs). retryContext.retryCount counts
// the retries already made. The delivery with retryCount 3 is treated as the
// last, so the 'failed' marker and event are written even if Forge stops one
// retry earlier than the docs say.
export const MAX_RETRIES = 3;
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
  const res = await searchCql(query);
  if (!res.ok) throw new StepError('search', res.status);
  return res.count;
}

async function searchCql(query) {
  const res = await api
    .asApp()
    .requestConfluence(route`/wiki/rest/api/search?cql=${query}&limit=1`, { headers: { accept: 'application/json' } });
  if (!res.ok) return { ok: false, status: res.status };
  const body = await res.json();
  return { ok: true, count: (body && body.results && body.results.length) || 0 };
}

const quoted = (values) => values.map((v) => `"${v}"`).join(', ');

// Which of our apps already has diagrams on the site, or null. Content types
// first, since they name the product exactly; then macros on pages, which also
// cover an app that is no longer installed. See USAGE_PRODUCTS.
async function findExistingUsage() {
  for (const { product, contentTypes } of USAGE_PRODUCTS) {
    const res = await searchCql(`type in (${quoted(contentTypes)})`);
    // 400: the type is not registered because that app is not installed here.
    if (!res.ok && res.status !== 400) throw new StepError('search', res.status);
    if (res.ok && res.count > 0) return { product, via: 'content_type' };
  }
  for (const { product, macroKeys } of [...USAGE_PRODUCTS, SHARED_USAGE]) {
    if ((await cql(`macro in (${quoted(macroKeys)})`)) > 0) return { product, via: 'macro' };
  }
  return null;
}

// Search (CQL) does not return trashed content, so a sample page that is in
// the trash would be missed after a reinstall. The v2 pages list can filter by
// exact title and status, trashed included; a purged page is gone from both.
// Every variant's title is looked up: a site with any of our sample pages is
// not new.
async function siteHasSamplePage(variant) {
  if ((await cql(`type = page and label = "${SAMPLE_LABEL}"`)) > 0) return true;
  for (const title of samplePageTitles(variant)) {
    const res = await api
      .asApp()
      .requestConfluence(route`/wiki/api/v2/pages?title=${title}&status=current,archived,trashed&limit=1`, {
        headers: { accept: 'application/json' },
      });
    if (!res.ok) throw new StepError('sample_page_lookup', res.status);
    const body = await res.json();
    if (((body && body.results && body.results.length) || 0) > 0) return true;
  }
  return false;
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
    paragraph(`To add a diagram to any page, type /diagram in the editor and choose "${variant.insertMacroTitle}".`),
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

async function finishSkipped(reason, variant, context, event, terminal, extra = {}) {
  if (terminal) {
    await kvs.set(MARKER_KEY, { state: 'skipped', reason, at: new Date(Date.now()).toISOString() });
  }
  await trackSamplePageEvent(
    'sample_page_skipped',
    distinctIdFor(event, context),
    { ...baseProps(variant, context, event), reason, ...extra },
    [String(context.installContext), reason],
  );
  log('skipped', { reason, installContext: context.installContext });
  return { outcome: 'skipped', reason };
}

// Test sites can fall in the holdout arm. A non-production environment may
// turn the holdout off with the Forge variable SAMPLE_PAGE_HOLDOUT=off;
// production ignores it, so the experiment split cannot be bypassed there.
function holdoutDisabledForTesting(environmentType) {
  return process.env.SAMPLE_PAGE_HOLDOUT === 'off' && String(environmentType || '').toUpperCase() !== 'PRODUCTION';
}

export async function handleInstalled(event, context = {}) {
  if (!event || event.eventType !== 'avi:forge:installed:app') {
    log('not_an_install', { eventType: event && event.eventType, eventKeys: Object.keys(event || {}) });
    return { outcome: 'not_an_install' };
  }
  const appCtx = getAppContext();
  const variant = variantForAppId(appCtx && appCtx.appAri && appCtx.appAri.appId);
  if (!variant) return { outcome: 'unsupported_variant' };
  const installContext = context.installContext;
  const retryCount = (event.retryContext && event.retryContext.retryCount) || 0;
  // Key names only: the payload shape is checked on the first tunnel run.
  log('invoked', { eventKeys: Object.keys(event), contextKeys: Object.keys(context || {}), retryCount });
  if (!installContext) {
    // Without it the flag cannot target the site and the holdout hash would
    // put every such site in one arm.
    log('no_install_context', {});
    return { outcome: 'no_install_context' };
  }

  if (!(await isFlagOn(installContext, appCtx.environmentType))) {
    return finishSkipped('flag_off', variant, context, event, false);
  }

  let blocking;
  try {
    blocking = await claim();
  } catch (e) {
    return retryOrFail(e, retryCount, variant, context, event, null);
  }
  let guards = null;
  if (blocking) {
    if (TERMINAL.has(blocking.state)) return { outcome: 'already_done', state: blocking.state };
    const age = Date.now() - Date.parse(blocking.at || 0);
    const fresh = Number.isFinite(age) && age < CLAIM_STALE_MS;
    if (blocking.state === 'claimed' && fresh) return { outcome: 'in_progress' };
    // A retry_pending marker belongs to Forge's own retry; a duplicate first
    // delivery leaves it alone.
    if (blocking.state === 'retry_pending' && fresh && retryCount === 0) return { outcome: 'in_progress' };
    // Stale claim, retry_pending, or an earlier 'failed': take it over and
    // keep the guard result, so content orphaned by the failed attempt cannot
    // turn into an existing_usage skip.
    guards = blocking.guards || null;
    await kvs.set(MARKER_KEY, { state: 'claimed', at: new Date(Date.now()).toISOString(), guards });
  }

  if (!guards) {
    try {
      // Listing first: it is the positive control. Right after install the
      // app user may not see content yet (life-cycle docs), and then every
      // search below would come back empty and look like a new site.
      const choice = await chooseMostActiveSpace(Date.now());
      if (choice.pagesSeen === 0) {
        if (retryCount < MAX_RETRIES) throw new StepError('empty_listing', 200);
        return finishSkipped('no_space', variant, context, event, true);
      }
      // Sample page first: its diagrams would otherwise read as usage.
      if (await siteHasSamplePage(variant)) return finishSkipped('existing_sample_page', variant, context, event, true);
      const usage = await findExistingUsage();
      if (usage) {
        return finishSkipped('existing_usage', variant, context, event, true, {
          existing_product: usage.product,
          existing_via: usage.via,
        });
      }
      if (!choice.space) return finishSkipped('no_space', variant, context, event, true);
      guards = { space: choice.space, editors: choice.editors };
    } catch (e) {
      return retryOrFail(e, retryCount, variant, context, event, null);
    }
    // Holdout last, so both arms are sites that would get a page.
    if (isHoldout(installContext) && !holdoutDisabledForTesting(appCtx.environmentType)) {
      return finishSkipped('holdout', variant, context, event, true, {
        group: 'holdout',
        space_key: guards.space.key,
        editors_30d: guards.editors,
      });
    }
  }

  let pageId;
  try {
    pageId = await createSamplePage(variant, guards.space);
  } catch (e) {
    return retryOrFail(e, retryCount, variant, context, event, guards);
  }

  // The page exists from here on. Nothing below may trigger a retry, or a
  // failure would produce a second page.
  const createdAt = new Date(Date.now()).toISOString();
  try {
    await tagPage(pageId);
    await kvs.set(MARKER_KEY, { state: 'done', pageId, spaceKey: guards.space.key, createdAt });
  } catch (e) {
    log('marker_write_failed', { pageId, error: String(e && e.message) });
  }
  await trackSamplePageEvent(
    'sample_page_created',
    distinctIdFor(event, context),
    {
      ...baseProps(variant, context, event),
      group: 'treatment',
      space_key: guards.space.key,
      page_id: pageId,
      editors_30d: guards.editors,
    },
    [String(context.installContext), pageId],
  );
  log('created', { installContext, pageId, spaceKey: guards.space.key, editors: guards.editors });
  return { outcome: 'created', pageId, spaceKey: guards.space.key };
}

// guards: null when the guards have not passed yet (the retry re-checks them
// and re-claims atomically), else { space, editors } carried to the retry.
async function retryOrFail(error, retryCount, variant, context, event, guards) {
  log('attempt_failed', { retryCount, step: error && error.step, error: String(error && error.message) });
  const at = new Date(Date.now()).toISOString();
  if (retryCount < MAX_RETRIES) {
    if (guards) {
      await kvs.set(MARKER_KEY, { state: 'retry_pending', at, guards }).catch(() => {});
    } else {
      await kvs.delete(MARKER_KEY).catch(() => {});
    }
    return new InvocationError({
      retryAfter: RETRY_AFTER_SECONDS,
      retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
      retryData: { step: error && error.step },
    });
  }
  await kvs.set(MARKER_KEY, { state: 'failed', attempts: retryCount + 1, at, guards }).catch(() => {});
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
  // One line per invocation: the title filter should keep these rare.
  log('removal_seen', { removal, pageId, markerState: marker && marker.state, matches: !!marker && String(marker.pageId) === pageId });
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
      group: 'treatment',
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
