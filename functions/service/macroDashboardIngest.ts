import type { D1Database } from '@cloudflare/workers-types';
import { toClientDomain } from '../../src/lib/clientDomain';
import type { MacroDashboardEvent } from '../../src/lib/macroDashboardEvents';
import { productTypeForAppId } from '../metrics-cache/snapshot/common';
import { OkResponse, response } from '../OkResponse';
import type { VerifiedForgeFit } from '../utils/authenticate';

const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;

function canonicalSiteName(siteUrl: unknown): string | null {
  if (typeof siteUrl !== 'string' || !URL.canParse(siteUrl)) return null;
  const url = new URL(siteUrl);
  return url.protocol === 'https:' ? toClientDomain(url.hostname) : null;
}

export async function ingestMacroDashboardEvent(
  db: D1Database,
  fit: VerifiedForgeFit,
  event: MacroDashboardEvent,
  key: unknown,
  receivedAt: string,
): Promise<Response> {
  if (typeof key !== 'string' || !UUID_V4.test(key)) {
    return response(400, 'Expected a UUID v4 idempotency key');
  }

  const product = productTypeForAppId(fit.forgeAppId);
  if (!product) return response(403, 'Unknown dashboard product');
  const principal = fit.payload.principal;
  const accountId = typeof principal === 'string' && principal.trim() ? principal : null;
  const eventId = JSON.stringify(['forge_dashboard', product, fit.cloudId, event, key.toLowerCase()]);

  await db.prepare(`
    INSERT INTO AnalyticsEventFact (
      eventId, event, action, sourceType, eventTime, eventDate,
      canonicalUserId, userAccountId, clientDomain, cloudId, isLite, addonKey, eventSource, r2Key
    ) VALUES (?, ?, ?, 'forge', ?, ?, ?, ?, ?, ?, ?, ?, 'forge_dashboard', '')
    ON CONFLICT (eventId) DO NOTHING
  `).bind(
    eventId, event, event, receivedAt, receivedAt.slice(0, 10),
    accountId, accountId, canonicalSiteName(fit.payload.context?.siteUrl), fit.cloudId, Number(product === 'lite'), product,
  ).run();
  return OkResponse();
}
