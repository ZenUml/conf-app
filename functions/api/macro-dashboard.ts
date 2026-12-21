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
  const firstDate = start.slice(0, 10);
  const lastDate = end.slice(0, 10);
  if (cursor !== null && (extra !== undefined || !cursorTime || !Number.isSafeInteger(after) || after < 1
    || (kind === 'events' && (!/^\d{4}-\d{2}-\d{2}$/.test(cursorTime) || cursorTime < firstDate || cursorTime > lastDate))
    || (kind === 'coverage' && (!utcTime(cursorTime) || cursorTime <= start)))) {
    return errorResponse(400, 'invalid_cursor');
  }

  const rows = kind === 'events'
    ? env.DB.prepare(`
        SELECT id, eventDate AS cursorTime, event, eventTime, addonKey AS product,
               cloudId, clientDomain AS siteName, eventId
        FROM AnalyticsEventFact
        WHERE eventDate BETWEEN ? AND ? AND (eventDate, id) > (?, ?)
          AND eventTime >= ? AND eventTime < ?
          AND eventSource = 'forge_dashboard' AND addonKey = ?
        ORDER BY eventDate, id LIMIT ?
      `).bind(firstDate, lastDate, cursorTime ?? firstDate, after, start, end, product, limit + 1)
    : env.DB.prepare(`
        SELECT id, completeUntil AS cursorTime, cloudId, completeFrom AS start, completeUntil AS end
        FROM MacroDashboardCompleteInterval
        WHERE product = ? AND completeFrom < ? AND completeUntil > ?
          AND (completeUntil, id) > (?, ?)
        ORDER BY completeUntil, id LIMIT ?
      `).bind(product, end, start, cursorTime ?? start, after, limit + 1);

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
      SELECT completeUntil FROM MacroDashboardCompleteInterval
      WHERE product = starts.product ORDER BY completeUntil DESC LIMIT 1
    ) AS lastCompleteAt
    FROM MacroDashboardIngestStart AS starts WHERE product = ? LIMIT 1
  `).bind(product).first<{ firstVerifiedIngestAt: string; lastCompleteAt: string | null }>();
  return json({ ...page, firstVerifiedIngestAt: null, lastCompleteAt: null, ...watermark }, { headers });
};
