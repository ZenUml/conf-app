/// <reference types="@cloudflare/workers-types" />
import { BYLINE_OFF_PROPERTY_KEY } from '../../src/lib/bylineOff';
import { productTypeForAppId } from '../metrics-cache/snapshot/common';

/**
 * Hides or shows both Lite links under page titles ("Diagrams Lite", "View as
 * diagram") on the sites we list. Runbook: docs/ops/byline-links.md.
 *
 * scripts/byline-links.mjs writes one KV_FEATURE_FLAGS key per site. An app
 * property can be written only with a token of that site's installation, and we
 * store none, so the change is made during the next request the site sends by
 * itself: a page update, the daily job or an install event.
 *
 * A site without a key is never touched. `shown` is a state of its own: it
 * takes the property away again, which a deleted key would not.
 */
export const BYLINE_LINKS_PREFIX = 'byline-links:';
const TIMEOUT_MS = 5000;
const PROPERTY_PATH = `/api/v2/app/properties/${BYLINE_OFF_PROPERTY_KEY}`;

export interface BylineLinksEntry {
  state: 'hidden' | 'shown';
  by: string;
  at: string;
  ref: string;
}

export const bylineLinksKey = (cloudId: string) => BYLINE_LINKS_PREFIX + cloudId.toLowerCase();

/** Null for anything but a complete entry, so a broken one changes nothing. */
export function parseBylineLinksEntry(raw: string | null): BylineLinksEntry | null {
  if (!raw) return null;
  try {
    const { state, by, at, ref } = JSON.parse(raw) ?? {};
    if (state !== 'hidden' && state !== 'shown') return null;
    return [by, at, ref].every((v) => typeof v === 'string' && v) ? { state, by, at, ref } : null;
  } catch {
    return null;
  }
}

function property(apiBaseUrl: string, appToken: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${apiBaseUrl}${PROPERTY_PATH}`, {
    ...init,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${appToken}` },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

/** Confluence's own "no such property" answer; any other 404 says nothing about the state. */
const isAbsent = async (res: Response) => res.status === 404 && (await res.text()).includes('property_not_found');

/** `null` = could not be read. */
export async function readBylineHidden(apiBaseUrl: string, appToken: string): Promise<boolean | null> {
  try {
    const res = await property(apiBaseUrl, appToken);
    if (res.ok) return true;
    return (await isAbsent(res)) ? false : null;
  } catch {
    return null;
  }
}

async function writeBylineHidden(apiBaseUrl: string, appToken: string, hidden: boolean): Promise<boolean> {
  const res = await property(apiBaseUrl, appToken, hidden
    // The value must be a JSON object; displayConditions only test that the key exists.
    ? { method: 'PUT', body: JSON.stringify({ off: 'true' }) }
    : { method: 'DELETE' });
  return res.ok || (!hidden && (await isAbsent(res)));
}

export type BylineLinksSource = 'page_updated' | 'daily_job' | 'app_installed';

interface SyncEnv {
  KV_FEATURE_FLAGS?: KVNamespace;
  DB?: { prepare(query: string): { bind(...values: unknown[]): { run(): Promise<unknown> } } };
  EXPECTED_FORGE_ENVIRONMENT_TYPE?: string;
}

/** Site and app as the verified Forge token names them. Never pass request data here. */
interface VerifiedSite {
  cloudId?: string;
  forgeAppId?: string;
  apiBaseUrl?: string;
  environmentType?: string;
}

/**
 * Brings the site to the state on the list. Runs in the background and never
 * throws: whatever fails is tried again on the site's next request.
 */
export function syncBylineLinks(
  waitUntil: (promise: Promise<unknown>) => void,
  env: SyncEnv,
  site: VerifiedSite | undefined,
  request: Request,
  source: BylineLinksSource,
): void {
  const appToken = request.headers.get('x-forge-oauth-system');
  const { cloudId, forgeAppId, apiBaseUrl, environmentType } = site ?? {};
  const { KV_FEATURE_FLAGS: kv, DB: db, EXPECTED_FORGE_ENVIRONMENT_TYPE: expected } = env;
  if (!kv || !db || !appToken || !cloudId || !apiBaseUrl || productTypeForAppId(forgeAppId ?? '') !== 'lite') return;
  // Each environment has its own app property, so another one says nothing about this list.
  if (expected && environmentType !== expected) return;

  waitUntil((async () => {
    const entry = parseBylineLinksEntry(await kv.get(bylineLinksKey(cloudId)));
    if (!entry) return;
    const wanted = entry.state === 'hidden';
    const current = await readBylineHidden(apiBaseUrl, appToken);
    if (current === null) throw new Error('state unreadable');
    const changed = current !== wanted;
    if (changed && !(await writeBylineHidden(apiBaseUrl, appToken, wanted))) throw new Error('write refused');
    // One row per entry, and one more when the site had lost the state, for example after a reinstall.
    await db.prepare(`INSERT INTO BylineLinksLog (cloudId, step, state, setBy, ref, setAt, source)
      SELECT ?1, 'applied', ?2, ?3, ?4, ?5, ?6 WHERE ?7 = 1 OR NOT EXISTS (
        SELECT 1 FROM BylineLinksLog WHERE cloudId = ?1 AND setAt = ?5 AND step = 'applied' AND state = ?2)`)
      .bind(cloudId.toLowerCase(), entry.state, entry.by, entry.ref, entry.at, source, changed ? 1 : 0).run();
  })().catch((error) => {
    console.warn('[byline-links] not applied, retried on the next request', {
      source, reason: error instanceof Error ? error.message : 'unknown_error',
    });
  }));
}
