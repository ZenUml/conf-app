import { MACRO_DASHBOARD_MAX_AGE_MS } from '../../../src/lib/macroDashboardEvents';

export const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const MAX_CATCH_UP_MS = 7 * DAY_MS;
export const ROUTE_BASELINE_MS = 14 * DAY_MS;

export const CAPTURE_RELEASES = {
  diagramly: '2026-12-21T11:16:59.271Z',
  lite: '2026-12-21T11:33:49.818Z',
  full: '2026-12-21T23:27:13.687Z',
  // Add asyncapi when a capture-enabled version is deployed.
} as const;

export type CoverageProduct = keyof typeof CAPTURE_RELEASES;
export const coverageProducts = Object.keys(CAPTURE_RELEASES) as CoverageProduct[];
export const iso = (ms: number) => new Date(ms).toISOString();
export const hourFloor = (ms: number) => Math.floor(ms / HOUR_MS) * HOUR_MS;
export const hourKey = (product: CoverageProduct, ms: number) => `${product}/${hourFloor(ms)}`;

interface RouteCounts { requests: number; errors: number; disabled: number }
export interface HealthSignals {
  routes: Map<string, RouteCounts>;
  views: Map<string, number>;
}
export type LoadHealthSignals = (from: number, until: number) => Promise<HealthSignals>;

interface Gap {
  hour: string;
  reasons: string[];
  requests: number;
  errors: number;
  disabled: number;
  views: number;
  receipts: number;
}

function routeIsAbnormal(product: CoverageProduct, hour: number, route: RouteCounts, routes: HealthSignals['routes']) {
  if (route.errors < 5) return false;
  const weekend = (ms: number) => [0, 6].includes(new Date(ms).getUTCDay());
  const rates: number[] = [];
  for (let offset = DAY_MS; offset <= ROUTE_BASELINE_MS; offset += DAY_MS) {
    const previous = routes.get(hourKey(product, hour - offset));
    if (previous?.requests && weekend(hour) === weekend(hour - offset)) {
      rates.push(previous.errors / previous.requests);
    }
  }
  rates.sort((a, b) => a - b);
  const middle = Math.floor(rates.length / 2);
  const median = rates.length % 2
    ? rates[middle]
    : ((rates[middle - 1] ?? 0) + (rates[middle] ?? 0)) / 2;
  const rate = route.errors / route.requests;
  return rate >= 0.05 && rate > 2.5 * median;
}

interface CoverageWindow {
  product: CoverageProduct;
  from: number;
  checkedUntil: string | null;
}

export async function rollMacroDashboardCoverage(
  db: D1Database, scheduledTime: number, retentionCutoff: string, loadSignals: LoadHealthSignals,
) {
  const target = scheduledTime - MACRO_DASHBOARD_MAX_AGE_MS;
  const { results: starts } = await db.prepare(`
    SELECT f.product, f.firstVerifiedIngestAt, p.checkedUntil
    FROM MacroDashboardFirstIngest AS f
    LEFT JOIN MacroDashboardCoverageProgress AS p USING (product)
    WHERE f.product IN (${coverageProducts.map(() => '?').join(', ')})
  `).bind(...coverageProducts).all<{
    product: CoverageProduct; firstVerifiedIngestAt: string; checkedUntil: string | null;
  }>();
  const pending: CoverageWindow[] = starts.flatMap(({ product, firstVerifiedIngestAt, checkedUntil }) => {
    const from = Math.max(Date.parse(CAPTURE_RELEASES[product]), Date.parse(firstVerifiedIngestAt),
      checkedUntil ? Date.parse(checkedUntil) : 0, Date.parse(retentionCutoff));
    return from < target ? [{ product, from, checkedUntil }] : [];
  });
  if (pending.length === 0) return [];

  const earliest = Math.min(...pending.map(window => window.from));
  const until = Math.min(target, Math.floor(earliest / DAY_MS) * DAY_MS + MAX_CATCH_UP_MS);
  const windows = pending.filter(window => window.from < until);
  const signals = await loadSignals(earliest, until);
  const report = [];
  for (const window of windows) {
    const { product, from, checkedUntil } = window;
    const { results } = await db.prepare(`
      SELECT substr(receivedAt, 1, 13) || ':00:00.000Z' AS hour, count(*) AS receipts
      FROM MacroDashboardEvent
      WHERE product = ? AND receivedAt >= ? AND receivedAt < ?
      GROUP BY hour
    `).bind(product, iso(hourFloor(from)), iso(Math.ceil(until / HOUR_MS) * HOUR_MS))
      .all<{ hour: string; receipts: number }>();
    const receiptsByHour = new Map(results.map(row => [row.hour, row.receipts]));
    const intervals: { start: number; end: number }[] = [];
    const gaps: Gap[] = [];
    const hoursWithoutRouteSamples: string[] = [];
    for (let start = from; start < until;) {
      const hour = hourFloor(start);
      const end = Math.min(hour + HOUR_MS, until);
      const key = hourKey(product, hour);
      const route = signals.routes.get(key) ?? { requests: 0, errors: 0, disabled: 0 };
      const hourLabel = iso(hour);
      const views = signals.views.get(key) ?? 0;
      const receipts = receiptsByHour.get(hourLabel) ?? 0;
      if (route.requests === 0) hoursWithoutRouteSamples.push(hourLabel);
      const reasons = [];
      if (route.disabled > 0) reasons.push('capture_disabled');
      if (routeIsAbnormal(product, hour, route, signals.routes)) reasons.push('route_5xx');
      if (start === hour && end === hour + HOUR_MS && receipts === 0 && views >= 5) {
        reasons.push('no_d1_receipts_with_mixpanel_views');
      }

      const last = intervals.at(-1);
      if (reasons.length) {
        gaps.push({ hour: hourLabel, reasons, ...route, views, receipts });
      } else if (last?.end === start && Math.floor(last.start / DAY_MS) === Math.floor(start / DAY_MS)) {
        last.end = end;
      } else {
        intervals.push({ start, end });
      }
      start = end;
    }

    // Batch transactions keep declarations and progress in sync. The expected
    // cursor guards against concurrent or repeated scheduled invocations.
    const writes = intervals.map(({ start, end }) => db.prepare(`
      INSERT INTO MacroDashboardCoverageInterval (product, cloudId, completeFrom, completeUntil)
      SELECT ?1, NULL, COALESCE((
        SELECT completeFrom FROM MacroDashboardCoverageInterval
        WHERE product = ?1 AND cloudId IS NULL AND completeFrom >= ?4
          AND completeFrom < ?2 AND completeUntil = ?2
        ORDER BY completeFrom DESC LIMIT 1
      ), ?2), ?3
      WHERE (SELECT checkedUntil FROM MacroDashboardCoverageProgress WHERE product = ?1) IS ?5
      ON CONFLICT (product, completeFrom) WHERE cloudId IS NULL
      DO UPDATE SET completeUntil = max(completeUntil, excluded.completeUntil)
    `).bind(product, iso(start), iso(end), iso(Math.floor(start / DAY_MS) * DAY_MS), checkedUntil));
    writes.push(db.prepare(`
      INSERT INTO MacroDashboardCoverageProgress (product, checkedUntil)
      SELECT ?1, ?2
      WHERE (SELECT checkedUntil FROM MacroDashboardCoverageProgress WHERE product = ?1) IS ?3
      ON CONFLICT (product) DO UPDATE SET checkedUntil = excluded.checkedUntil
    `).bind(product, iso(until), checkedUntil));
    const resultsWritten = await db.batch(writes);
    const advanced = resultsWritten.at(-1)?.meta.changes === 1;
    if (advanced) report.push({ product, from: iso(from), until: iso(until), gaps, hoursWithoutRouteSamples });
  }
  return report;
}
