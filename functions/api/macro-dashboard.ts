import type { D1Database } from '@cloudflare/workers-types';
import { json } from '../OkResponse';
import { timingSafeEqual } from '../utils/deeplink';
import { getAuthorizationHeader } from '../utils/requestUtils';

interface Env {
  DB: D1Database;
  MACRO_DASHBOARD_READ_TOKEN?: string;
}

const PRODUCTS = new Set(['lite', 'full', 'diagramly', 'asyncapi']);
const MAX_RANGE_MS = 7 * 86_400_000;

function utcTime(value: string | null): string | null {
  if (!value || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)) return null;
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  const iso = new Date(timestamp).toISOString();
  return iso === value || iso.replace('.000Z', 'Z') === value ? iso : null;
}

function errorResponse(status: number, error: string) {
  return json({ error }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export const onRequest: PagesFunction<Env> = async ({ request, env }) => {
  if (request.method !== 'GET') return errorResponse(405, 'method_not_allowed');

  const token = getAuthorizationHeader(request);
  if (!env.MACRO_DASHBOARD_READ_TOKEN) return errorResponse(503, 'dashboard_reader_unconfigured');
  if (!token || !timingSafeEqual(token, env.MACRO_DASHBOARD_READ_TOKEN)) return errorResponse(401, 'unauthorized');

  const { searchParams } = new URL(request.url);
  const kind = searchParams.get('kind');
  const product = searchParams.get('product') ?? '';
  const start = utcTime(searchParams.get('start'));
  const end = utcTime(searchParams.get('end'));
  const limit = Number(searchParams.get('limit') ?? '100');
  if ((kind !== 'events' && kind !== 'coverage') || !PRODUCTS.has(product)
      || !start || !end || start >= end || Date.parse(end) - Date.parse(start) > MAX_RANGE_MS
      || !Number.isInteger(limit) || limit < 1 || limit > 500) {
    return errorResponse(400, 'invalid_query');
  }

  const cursor = searchParams.get('cursor');
  // The cursor contains the leading sort column followed by the unique SQLite row ID.
  const [cursorTime, rowId, extra] = cursor?.split('/') ?? [];
  const after = cursor === null ? 0 : Number(rowId);
  // Every certified interval is at most seven days, so an overlapping
  // interval cannot start before this bounded lookback.
  const earliest = kind === 'events' ? start : new Date(Date.parse(start) - MAX_RANGE_MS).toISOString();
  if (cursor !== null && (extra !== undefined || !cursorTime || !utcTime(cursorTime)
      || !Number.isSafeInteger(after) || after < 1 || cursorTime < earliest || cursorTime >= end)) {
    return errorResponse(400, 'invalid_cursor');
  }

  const rows = kind === 'events'
    ? env.DB.prepare(`
        SELECT id, occurredAt AS cursorTime, event, occurredAt AS eventTime,
               product, cloudId, siteName, eventId
        FROM MacroDashboardEvent
        WHERE product = ? AND occurredAt = ? AND id > ?
        UNION ALL
        SELECT id, occurredAt AS cursorTime, event, occurredAt AS eventTime,
               product, cloudId, siteName, eventId
        FROM MacroDashboardEvent
        WHERE product = ? AND occurredAt > ? AND occurredAt < ?
        ORDER BY cursorTime, id LIMIT ?
      `).bind(product, cursorTime ?? earliest, after, product, cursorTime ?? earliest, end, limit + 1)
    : env.DB.prepare(`
        SELECT id, completeFrom AS cursorTime, cloudId, completeFrom AS start, completeUntil AS end,
               CASE WHEN cloudId IS NULL THEN 'product' WHEN isComplete = 0 THEN 'site_exclusion' ELSE 'site' END AS scope
        FROM MacroDashboardCoverageInterval
        WHERE product = ? AND completeFrom = ? AND id > ? AND completeUntil > ?
        UNION ALL
        SELECT id, completeFrom AS cursorTime, cloudId, completeFrom AS start, completeUntil AS end,
               CASE WHEN cloudId IS NULL THEN 'product' WHEN isComplete = 0 THEN 'site_exclusion' ELSE 'site' END AS scope
        FROM MacroDashboardCoverageInterval
        WHERE product = ? AND completeFrom > ? AND completeFrom < ? AND completeUntil > ?
        ORDER BY cursorTime, id LIMIT ?
      `).bind(product, cursorTime ?? earliest, after, start, product, cursorTime ?? earliest, end, start, limit + 1);

  const { results } = await rows.all<{ id: number; cursorTime: string }>();
  const last = results[limit - 1];
  const page = {
    rows: results.slice(0, limit).map(({ id: _id, cursorTime: _cursorTime, ...row }) => row),
    nextCursor: results.length > limit ? `${last.cursorTime}/${last.id}` : null,
  };
  const headers = { 'Cache-Control': 'no-store' };
  if (kind === 'events') return json(page, { headers });

  const watermark = await env.DB.prepare(`
    SELECT firstVerifiedIngestAt, (
      SELECT completeUntil FROM MacroDashboardCoverageInterval
      WHERE product = starts.product AND isComplete = 1 ORDER BY completeUntil DESC LIMIT 1
    ) AS lastCompleteAt
    FROM MacroDashboardFirstIngest AS starts WHERE product = ? LIMIT 1
  `).bind(product).first<{ firstVerifiedIngestAt: string; lastCompleteAt: string | null }>();
  return json({ ...page, firstVerifiedIngestAt: null, lastCompleteAt: null, ...watermark }, { headers });
};
