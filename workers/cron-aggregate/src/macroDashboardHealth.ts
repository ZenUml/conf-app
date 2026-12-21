import {
  coverageProducts, hourFloor, hourKey, HOUR_MS, iso, ROUTE_BASELINE_MS,
  type CoverageProduct, type HealthSignals,
} from './macroDashboardCoverage';

export interface MacroDashboardHealthEnv {
  MACRO_DASHBOARD_ROUTE_DATASET?: string;
  MACRO_DASHBOARD_ANALYTICS_ACCOUNT_ID?: string;
  MACRO_DASHBOARD_ANALYTICS_READ_TOKEN?: string;
  MIXPANEL_SA_USER?: string;
  MIXPANEL_SA_SECRET?: string;
}

const HOUR_OFFSET = 7 * HOUR_MS; // Mixpanel project dates use UTC+7.
const MIXPANEL_LIMIT = 100_000;

function isProduct(value: unknown): value is CoverageProduct {
  return coverageProducts.includes(value as CoverageProduct);
}

function timestamp(ms: number) {
  return iso(ms).slice(0, 19).replace('T', ' ');
}

async function loadRoutes(env: MacroDashboardHealthEnv, from: number, until: number) {
  const dataset = env.MACRO_DASHBOARD_ROUTE_DATASET;
  const account = env.MACRO_DASHBOARD_ANALYTICS_ACCOUNT_ID;
  if (!dataset || !/^macro_dashboard_route_(stg|prod)$/.test(dataset)
      || !account || !/^[a-f0-9]{32}$/.test(account) || !env.MACRO_DASHBOARD_ANALYTICS_READ_TOKEN) {
    throw new Error('macro dashboard route analytics credentials or dataset missing');
  }
  const response = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.MACRO_DASHBOARD_ANALYTICS_READ_TOKEN}` },
    body: `
      SELECT blob1 AS product, toStartOfHour(timestamp) AS hour,
        SUM(_sample_interval) AS requests,
        SUM(_sample_interval * double1) AS errors,
        SUM(_sample_interval * double2) AS disabled
      FROM ${dataset}
      WHERE timestamp >= toDateTime('${timestamp(hourFloor(from) - ROUTE_BASELINE_MS)}')
        AND timestamp < toDateTime('${timestamp(Math.ceil(until / HOUR_MS) * HOUR_MS)}')
      GROUP BY product, hour
      FORMAT JSON
    `,
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`macro dashboard route analytics HTTP ${response.status}`);
  const body = await response.json() as {
    data?: { product: unknown; hour: string; requests: unknown; errors: unknown; disabled: unknown }[];
  };
  if (!Array.isArray(body.data)) throw new Error('macro dashboard route analytics invalid response');
  const counts: HealthSignals['routes'] = new Map();
  for (const { product, hour, requests: rawRequests, errors: rawErrors, disabled: rawDisabled } of body.data) {
    if (!isProduct(product)) continue;
    const millis = Date.parse(hour.replace(' ', 'T').replace(/Z?$/, 'Z'));
    const [requests, errors, disabled] = [rawRequests, rawErrors, rawDisabled].map(value =>
      typeof value === 'number' || (typeof value === 'string' && /^\d+$/.test(value)) ? Number(value) : NaN);
    if (!Number.isFinite(millis) || ![requests, errors, disabled].every(n => Number.isSafeInteger(n) && n >= 0)
        || !requests || errors + disabled > requests) {
      throw new Error('macro dashboard route analytics invalid row');
    }
    counts.set(hourKey(product, millis), { requests, errors, disabled });
  }
  return counts;
}

async function loadViews(env: MacroDashboardHealthEnv, from: number, until: number) {
  if (!env.MIXPANEL_SA_USER || !env.MIXPANEL_SA_SECRET) {
    throw new Error('macro dashboard Mixpanel credentials missing');
  }
  const fromHour = hourFloor(from);
  const views: HealthSignals['views'] = new Map();
  // Include a UTC+7 date on either side of a UTC day when needed. Use the
  // receipt's Unix timestamp for the join, never the export's date label.
  const firstDate = Date.parse(iso(fromHour).slice(0, 10));
  const lastDate = Date.parse(iso(until - 1 + HOUR_OFFSET).slice(0, 10));
  for (let day = firstDate; day <= lastDate; day += 24 * HOUR_MS) {
    const date = iso(day).slice(0, 10);
    const url = new URL('https://data.mixpanel.com/api/2.0/export');
    url.search = new URLSearchParams({
      project_id: '3373228',
      from_date: date,
      to_date: date,
      event: '["macro_viewed"]',
      where: coverageProducts.map(product => `properties["product_type"] == "${product}"`).join(' or '),
      limit: String(MIXPANEL_LIMIT),
      time_in_ms: 'true',
    }).toString();
    const response = await fetch(url, {
      headers: { Authorization: `Basic ${btoa(`${env.MIXPANEL_SA_USER}:${env.MIXPANEL_SA_SECRET}`)}` },
      signal: AbortSignal.timeout(25_000),
    });
    if (!response.ok || !response.body) throw new Error(`macro dashboard Mixpanel export HTTP ${response.status}`);
    let rows = 0;
    const consume = (line: string) => {
      if (!line.trim()) return;
      if (++rows >= MIXPANEL_LIMIT) throw new Error('macro dashboard Mixpanel export reached row limit');
      let item: { properties?: { product_type?: unknown; time?: unknown } } | null;
      try {
        item = JSON.parse(line);
      } catch {
        throw new Error('macro dashboard Mixpanel export invalid JSON');
      }
      const product = item?.properties?.product_type;
      const millis = item?.properties?.time;
      if (typeof millis !== 'number' || !Number.isSafeInteger(millis) || millis < 1_000_000_000_000) {
        throw new Error('macro dashboard Mixpanel export invalid row');
      }
      if (!isProduct(product) || millis < fromHour || millis >= until) return;
      const key = hourKey(product, millis);
      views.set(key, (views.get(key) ?? 0) + 1);
    };
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let remainder = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        const lines = (remainder + value).split('\n');
        remainder = lines.pop() ?? '';
        for (const line of lines) consume(line);
      }
      consume(remainder);
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    } finally {
      reader.releaseLock();
    }
  }
  return views;
}

export async function loadMacroDashboardHealth(env: MacroDashboardHealthEnv, from: number, until: number) {
  const [routes, views] = await Promise.all([loadRoutes(env, from, until), loadViews(env, from, until)]);
  return { routes, views };
}
