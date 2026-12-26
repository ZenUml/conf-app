import { toClientDomain } from '../../src/lib/clientDomain';
import { productTypeForAppId } from '../metrics-cache/snapshot/common';
import { json } from '../OkResponse';
import type { ForgeRequestData } from '../utils/authenticate';
/// <reference types="@cloudflare/workers-types" />

// Site-level usage summary for the "Plan and usage" globalPage (Lite paywall
// redesign phase 2). Reads the SAME KV aggregate the daily
// `lite-macro-count-daily` scheduled trigger already writes (metricsKey in
// functions/admin/metrics-inspect/index.ts) — no new data pipeline, just a
// tenant-facing read of data that already exists for internal debugging.
//
// Auth: a valid Forge invocation token, checked by functions/_middleware.ts.
// The site and the product come from that token, never from the request URL.
// Lite only: the daily trigger covers Lite alone. Other products' counts are
// written only when someone opens a diagram, so their sum is not a site total.
//
// KNOWN GAP (documented, not fixed here): macro-count snapshots are known to
// jump between reads (see docs/... paywall skill note on count-source
// mismatches) — the response's `lastUpdated` / `ageHours` let the caller show
// a staleness hint rather than presenting the number as an exact live count.

interface SpaceMetrics {
  space: string;
  total: number;
  isLite: boolean;
  lastUpdated?: string;
}

interface DomainData {
  domain: string;
  spaces: Record<string, SpaceMetrics>;
}

interface Env {
  confluence_plugin_features: KVNamespace;
}

const MACROS_LIMIT = 100;
const STALE_THRESHOLD_HOURS = 24;

function metricsKey(domain: string): string {
  return `metrics:${domain}:lite`;
}

const NO_STORE = { 'Cache-Control': 'no-store' };

export const onRequestGet: PagesFunction<Env, string, ForgeRequestData> = async ({ env, data }) => {
  if (productTypeForAppId(data.forgeContext?.forgeAppId ?? '') !== 'lite') {
    return json({ error: 'lite_only' }, { status: 403, headers: NO_STORE });
  }

  const domain = toClientDomain(data.forgeContext?.siteUrl ?? '');
  if (!domain) return json({ error: 'site_unresolved' }, { status: 403, headers: NO_STORE });

  let domainData: DomainData | null = null;
  try {
    domainData = (await env.confluence_plugin_features.get(metricsKey(domain), 'json')) as DomainData | null;
  } catch (e) {
    console.error('plan-usage: KV read failed', e);
  }

  const spaces = domainData ? Object.values(domainData.spaces) : [];
  const totalMacros = spaces.reduce((sum, s) => sum + (s.total || 0), 0);
  // Every space with at least one stored diagram, for the "Where diagrams are
  // used" section. The page lists each space's pages lazily through the
  // viewer's own Confluence session; this is only the index of spaces to
  // offer, read from the same aggregate as the totals above. `total` counts
  // custom-content records (stored diagrams), not macro placements.
  const spaceSummaries = spaces
    .filter((s) => (s.total || 0) > 0 && typeof s.space === 'string' && s.space)
    .map((s) => ({ spaceKey: s.space, macroCount: s.total, lastUpdated: s.lastUpdated ?? null }))
    .sort((a, b) => b.macroCount - a.macroCount || a.spaceKey.localeCompare(b.spaceKey));
  const overLimitSpaces = spaces
    .filter((s) => s.total >= MACROS_LIMIT)
    .map((s) => ({ spaceKey: s.space, macroCount: s.total }))
    .sort((a, b) => b.macroCount - a.macroCount);
  const lastUpdated = spaces
    .map((s) => s.lastUpdated)
    .filter((s): s is string => Boolean(s))
    .sort()
    .pop() || null;
  const ageHours = lastUpdated
    ? (Date.now() - new Date(lastUpdated).getTime()) / (1000 * 60 * 60)
    : null;

  return json({
    domain,
    hasData: domainData !== null,
    totalMacros,
    spaceCount: spaces.length,
    macrosLimit: MACROS_LIMIT,
    overLimitSpaces,
    spaces: spaceSummaries,
    lastUpdated,
    isStale: ageHours === null ? null : ageHours > STALE_THRESHOLD_HOURS,
  }, { headers: NO_STORE });
};
