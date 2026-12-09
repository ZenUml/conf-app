// What our own D1 knows about a Confluence site, for headless MCP analytics:
// its domain when the call itself did not reveal one, and which of our apps
// it has installed.
//
// One /agent-link/mcp endpoint serves every variant (Full uses the Lite
// backend, ADR 0011), so the endpoint cannot say which app a site runs; the
// site's install records can. A site with more than one of our apps is
// 'multiple', one with none on record 'unknown'. Analytics only: a failed
// read costs the two properties, never the call.

import { VARIANTS, type Variant } from '../macroIdentity';

export type AppVariant = Variant | 'multiple' | 'unknown';

export interface SiteFacts {
  /** Bare subdomain, the form `is_internal_client_domain` matches. */
  clientDomain?: string;
  appVariant: AppVariant;
}

interface SiteDb {
  prepare(sql: string): {
    bind(...values: unknown[]): { first<T = unknown>(): Promise<T | null> };
  };
}

/** Per isolate: a site's domain and installs change rarely, and the lookup runs on every call. */
const CACHE_LIMIT = 500;
const cache = new Map<string, SiteFacts>();

/** `acme.atlassian.net`, `https://acme.atlassian.net` or `acme` → `acme`. */
export function bareDomain(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  const host = value.replace(/^https?:\/\//i, '').split('/')[0].toLowerCase();
  return host.replace(/\.atlassian\.net$/, '').slice(0, 80) || undefined;
}

function variantOf(appIds: string | null | undefined): AppVariant {
  const found = new Set<Variant>();
  for (const raw of (appIds ?? '').split(',')) {
    const id = raw.split('/').pop()?.trim();
    const profile = VARIANTS.find((v) => v.appId === id);
    if (profile) found.add(profile.variant);
  }
  if (found.size === 0) return 'unknown';
  return found.size === 1 ? [...found][0] : 'multiple';
}

/**
 * `knownDomain` is the site's domain when the caller already has it (a call
 * whose site came from accessible-resources). It matters for installs whose
 * ForgeInstallation row has no cloudId: 919 of 1,246 rows on 2026-12-07, most
 * of them `backfill` rows that carry only clientDomain. Those are matched by
 * domain, so a site D1 knows only by name is not reported 'unknown'.
 */
export async function siteFactsFor(db: SiteDb | undefined, cloudId: string | undefined, knownDomain?: string): Promise<SiteFacts> {
  if (!db || !cloudId) return { clientDomain: bareDomain(knownDomain), appVariant: 'unknown' };
  const key = `${cloudId}\n${bareDomain(knownDomain) ?? ''}`;
  const cached = cache.get(key);
  if (cached) return cached;
  try {
    const row = await db.prepare(
      `WITH site AS (
         SELECT COALESCE(
           (SELECT clientDomain FROM AtlassianInstance WHERE cloudId = ?1 AND clientDomain != ''),
           (SELECT clientDomain FROM ForgeInstallation
             WHERE cloudId = ?1 AND clientDomain IS NOT NULL AND clientDomain != ''
             ORDER BY createdAt DESC LIMIT 1),
           ?2
         ) AS clientDomain
       ),
       bare AS (SELECT LOWER(REPLACE(clientDomain, '.atlassian.net', '')) AS d, clientDomain FROM site)
       SELECT bare.clientDomain AS clientDomain,
         (SELECT group_concat(DISTINCT appId) FROM ForgeInstallation f
           WHERE f.cloudId = ?1
              OR (f.cloudId IS NULL AND bare.d IS NOT NULL AND bare.d != ''
                  AND LOWER(REPLACE(f.clientDomain, '.atlassian.net', '')) = bare.d)) AS appIds
       FROM bare`,
    ).bind(cloudId, bareDomain(knownDomain) ?? null).first<{ clientDomain?: string | null; appIds?: string | null }>();
    const facts = { clientDomain: bareDomain(row?.clientDomain ?? knownDomain), appVariant: variantOf(row?.appIds) };
    if (cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string);
    cache.set(key, facts);
    return facts;
  } catch {
    return { clientDomain: bareDomain(knownDomain), appVariant: 'unknown' };
  }
}

/** Tests only. */
export function clearSiteFactsCache(): void {
  cache.clear();
}

/**
 * The site this Atlassian account last viewed one of our diagrams on, from
 * DiagramAudience. It names the site of an MCP initialize when the user has
 * made no call yet and the grant cannot be read without a refresh: on
 * 2026-12-08, 18 of the 26 users whose initializes said 'unknown' had viewed a
 * diagram, each on one site, and for the four users whose calls did name a
 * site it was the same one.
 */
export async function lastViewedSiteOf(db: SiteDb | undefined, accountId: string): Promise<string | undefined> {
  if (!db) return undefined;
  try {
    const row = await db.prepare(
      'SELECT cloudId FROM DiagramAudience WHERE accountId = ?1 ORDER BY lastViewedAt DESC LIMIT 1',
    ).bind(accountId).first<{ cloudId?: string | null }>();
    return row?.cloudId || undefined;
  } catch {
    return undefined;
  }
}
