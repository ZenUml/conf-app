import type { D1Database } from '@cloudflare/workers-types';
import { toClientDomain } from '../../src/lib/clientDomain';
import { MACRO_DASHBOARD_BATCH_LIMIT, MACRO_DASHBOARD_EVENTS, MACRO_DASHBOARD_MAX_AGE_MS, type MacroDashboardReceipt } from '../../src/lib/macroDashboardEvents';
import { productTypeForAppId } from '../metrics-cache/snapshot/common';
import { OkResponse, response } from '../OkResponse';
import type { VerifiedForgeFit } from '../utils/authenticate';

const UUID_V4 = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const validEvents = new Set<string>(MACRO_DASHBOARD_EVENTS);

function canonicalSiteName(siteUrl: unknown): string | null {
  if (typeof siteUrl !== 'string' || !URL.canParse(siteUrl)) return null;
  const url = new URL(siteUrl);
  return url.protocol === 'https:' ? toClientDomain(url.hostname) : null;
}

function validReceipt(value: unknown, earliest: number): value is MacroDashboardReceipt {
  if (!value || typeof value !== 'object') return false;
  const { eventType, idempotencyKey, occurredAt } = value as Partial<MacroDashboardReceipt>;
  const timestamp = typeof occurredAt === 'string' ? Date.parse(occurredAt) : NaN;
  return timestamp >= earliest && new Date(timestamp).toISOString() === occurredAt
    && typeof eventType === 'string' && validEvents.has(eventType)
    && typeof idempotencyKey === 'string' && UUID_V4.test(idempotencyKey);
}

export async function ingestMacroDashboardEvents(
  db: D1Database,
  fit: VerifiedForgeFit,
  receipts: unknown,
  receivedAt: string,
): Promise<Response> {
  const earliest = Date.parse(receivedAt) - MACRO_DASHBOARD_MAX_AGE_MS;
  if (!Array.isArray(receipts) || !receipts.length || receipts.length > MACRO_DASHBOARD_BATCH_LIMIT
      || !receipts.every(receipt => validReceipt(receipt, earliest))) {
    return response(400, 'Expected 1–50 allowed dashboard events with UUID v4 idempotency keys and UTC timestamps no more than 48 hours old');
  }

  const product = productTypeForAppId(fit.forgeAppId);
  if (!product) return response(403, 'Unknown dashboard product');
  const principal = fit.payload.principal;
  const accountId = typeof principal === 'string' && principal.trim() ? principal : null;
  const events = receipts.map(({ eventType, idempotencyKey, occurredAt }) => [
    JSON.stringify(['forge_dashboard', product, fit.cloudId, eventType, idempotencyKey.toLowerCase()]),
    eventType,
    occurredAt < receivedAt ? occurredAt : receivedAt,
  ]);
  // One atomic statement, with a fixed number of parameters even for 50 rows.
  const write = await db.prepare(`
    INSERT INTO MacroDashboardEvent (eventId, event, occurredAt, product, cloudId, siteName, accountId, receivedAt)
    SELECT value ->> 0, value ->> 1, value ->> 2, ?, ?, ?, ?, ?
    FROM json_each(?) WHERE true
    ON CONFLICT (eventId) DO NOTHING
  `).bind(
    product, fit.cloudId, canonicalSiteName(fit.payload.context?.siteUrl), accountId, receivedAt,
    JSON.stringify(events),
  ).run();
  if (!write.success) throw new Error('Dashboard event batch failed to write');
  return OkResponse();
}
