import { decideDecemberEmergencySample } from "../../src/lib/decemberEmergencySampling.js";
import type { D1Database } from "@cloudflare/workers-types";
import {
  isMixpanelDisabled,
  mixpanelImportServiceEvents,
  type MixpanelServiceEvent,
} from "../service/mixpanelService";

/**
 * GET /macro-icon/<mermaid|swagger|drawio>.png
 *
 * Confluence loads a macro's `icon:` as a cross-site <img> (no cookies, no Forge
 * token, Referer = the site origin) when it lists the macro in the slash menu or
 * macro browser. Serving the icon from here lets us record that display.
 *
 * PUBLIC. Not in AUTHENTICATED_PATHS (functions/_middleware.ts): a path is public
 * unless listed there. It must be in public/_routes.json, or Pages serves HTML.
 *
 * The image never depends on logging: the insert runs in waitUntil, errors are
 * caught, and a missing DB binding is tolerated. Only a Referer on *.atlassian.net
 * is logged. The raw User-Agent and the IP address are never stored.
 */

/** Daily insert cap, bounds abuse of this unauthenticated endpoint. */
export const MAX_ROWS_PER_DAY = 20000;

/**
 * Daily cap on macro_icon_requested events sent to Mixpanel, separate from the D1
 * cap. An event is sent only while today's row count is <= this number (about
 * 30,000 events a month, 3% of the 1M plan allowance).
 */
export const MIXPANEL_MAX_PER_DAY = 1000;

const ICON_ASSETS: Record<string, string> = {
  mermaid: "/image/macro_icon_mermaid.png",
  swagger: "/image/macro_icon_swagger.png",
  drawio: "/image/macro_icon_drawio.png",
};
const VARIANTS = new Set(["lite", "full", "diagramly", "asyncapi"]);

interface Env {
  ASSETS: { fetch(input: Request | string): Promise<Response> };
  DB?: D1Database;
  MIXPANEL_TOKEN?: string;
  MIXPANEL_DISABLED?: string;
  EXPECTED_FORGE_ENVIRONMENT_TYPE?: string;
}

export function parseUserAgent(ua: string): { browser: string; browserMajor: number | null; os: string } {
  let os = "Other";
  if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/CrOS/.test(ua)) os = "ChromeOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux|X11/i.test(ua)) os = "Linux";

  const candidates: Array<[string, RegExp]> = [
    ["Edge", /Edg(?:e|A|iOS)?\/(\d+)/],
    ["Firefox", /(?:Firefox|FxiOS)\/(\d+)/],
    ["Chrome", /(?:Chrome|CriOS)\/(\d+)/],
    ["Safari", /Version\/(\d+)[^]*Safari\//],
  ];
  for (const [browser, re] of candidates) {
    const m = re.exec(ua);
    if (m) return { browser, browserMajor: Number(m[1]), os };
  }
  return { browser: "Other", browserMajor: null, os };
}

function atlassianHost(referer: string | null): string | null {
  if (!referer) return null;
  try {
    const host = new URL(referer).hostname.toLowerCase();
    return host.endsWith(".atlassian.net") && host.length > ".atlassian.net".length ? host : null;
  } catch {
    return null;
  }
}

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

async function logRequest(env: Env, db: D1Database, request: Request, icon: string): Promise<void> {
  const clientDomain = atlassianHost(request.headers.get("referer"));
  if (!clientDomain) return;

  const v = new URL(request.url).searchParams.get("v");
  const variant = v && VARIANTS.has(v) ? v : null;
  const { browser, browserMajor, os } = parseUserAgent(request.headers.get("user-agent") ?? "");
  const cf = ((request as { cf?: Record<string, unknown> }).cf ?? {}) as Record<string, unknown>;
  const requestedAt = new Date().toISOString();
  const requestedDate = requestedAt.slice(0, 10);

  const inserted = await db
    .prepare(
      `INSERT INTO MacroIconRequest
         (requestedAt, requestedDate, icon, variant, clientDomain, browser, browserMajor, os, city, region, country)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM MacroIconRequest WHERE requestedDate = ?) < ?
       RETURNING id`,
    )
    .bind(
      requestedAt, requestedDate, icon, variant, clientDomain, browser, browserMajor, os,
      str(cf.city), str(cf.region), str(cf.country),
      requestedDate, MAX_ROWS_PER_DAY,
    )
    .first<{ id: number }>();
  // No row: the D1 cap refused it. Nothing was logged, so nothing goes to Mixpanel.
  if (!inserted || typeof inserted.id !== "number") return;

  const token = env.MIXPANEL_TOKEN;
  if (!token || isMixpanelDisabled(env)) return;

  // entry_point_exposed (insert_menu): the first row of the UTC day for this
  // site and variant. Separate from macro_icon_requested below, which stops at
  // MIXPANEL_MAX_PER_DAY and is sampled in December: a funnel needs every site.
  // The site's first row has the lowest id, so of two concurrent first requests
  // only one matches; the deterministic insert id makes any repeat a Mixpanel
  // duplicate.
  try {
    await sendInsertMenuExposure(db, token, env, inserted.id, clientDomain, variant, requestedDate, requestedAt);
  } catch (e) {
    console.error("entry_point_exposed send failed", e instanceof Error ? e.message : e);
  }
  const today = await db
    .prepare("SELECT COUNT(*) AS n FROM MacroIconRequest WHERE requestedDate = ?")
    .bind(requestedDate)
    .first<{ n: number }>();
  if (!today || typeof today.n !== "number" || today.n > MIXPANEL_MAX_PER_DAY) return;
  // December 2026 emergency window: keep 10%, stamped (src/lib/decemberEmergencySampling.js).
  const sample = decideDecemberEmergencySample("macro_icon_requested");
  if (!sample) return;

  const event: MixpanelServiceEvent = {
    event: "macro_icon_requested",
    // No user on this request: the site is the only identity. Never a made-up user id.
    distinctId: `site:${clientDomain}`,
    insertId: `macro-icon-${inserted.id}`,
    time: Math.floor(Date.parse(requestedAt) / 1000),
    properties: {
      feature_area: "insert_hint",
      surface: "macro_icon",
      // Bare subdomain, as the frontend's getClientDomain() sends it; the
      // computed property is_internal_client_domain reads this.
      client_domain: clientDomain.slice(0, -".atlassian.net".length),
      icon,
      ...(variant ? { product_type: variant } : {}),
      event_source: "backend",
      $browser: browser,
      ...(browserMajor !== null ? { $browser_version: browserMajor } : {}),
      $os: os,
      $city: str(cf.city),
      $region: str(cf.region),
      mp_country_code: str(cf.country),
      ...sample,
    },
  };
  // The Import API does not geolocate by request IP when no `ip` property is sent.
  await mixpanelImportServiceEvents([event], token, { runtime: env });
}

/**
 * Deterministic Mixpanel $insert_id for one site x variant x UTC day: Mixpanel
 * accepts at most 36 characters of [A-Za-z0-9-], so the key is hashed.
 */
export async function insertMenuExposureInsertId(
  clientDomain: string,
  variant: string | null,
  requestedDate: string,
): Promise<string> {
  const key = `entry_point_exposed|insert_menu|${clientDomain}|${variant ?? ""}|${requestedDate}`;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `ep-${hex.slice(0, 32)}`;
}

async function sendInsertMenuExposure(
  db: D1Database,
  token: string,
  env: Env,
  rowId: number,
  clientDomain: string,
  variant: string | null,
  requestedDate: string,
  requestedAt: string,
): Promise<void> {
  const first = await db
    .prepare(
      "SELECT MIN(id) AS id FROM MacroIconRequest WHERE clientDomain = ? AND requestedDate = ? AND variant IS ?",
    )
    .bind(clientDomain, requestedDate, variant)
    .first<{ id: number | null }>();
  if (!first || first.id !== rowId) return;
  const event: MixpanelServiceEvent = {
    event: "entry_point_exposed",
    // No user on this request: the site is the only identity.
    distinctId: `site:${clientDomain}`,
    insertId: await insertMenuExposureInsertId(clientDomain, variant, requestedDate),
    time: Math.floor(Date.parse(requestedAt) / 1000),
    properties: {
      feature_area: "entry_point",
      surface: "macro_icon",
      entry_point_surface: "insert_menu",
      client_domain: clientDomain.slice(0, -".atlassian.net".length),
      ...(variant ? { product_type: variant } : {}),
      event_source: "backend",
      exposure_window: "site_variant_utc_day",
    },
  };
  await mixpanelImportServiceEvents([event], token, { runtime: env });
}

export const onRequest: PagesFunction<Env, "name"> = async ({ request, env, waitUntil }) => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response("Method Not Allowed", { status: 405, headers: { allow: "GET, HEAD" } });
  }
  const match = /^\/macro-icon\/([a-z]+)\.png$/.exec(new URL(request.url).pathname);
  const icon = match?.[1];
  const asset = icon ? ICON_ASSETS[icon] : undefined;
  if (!icon || !asset) return new Response("Not Found", { status: 404 });

  const upstream = await env.ASSETS.fetch(new Request(new URL(asset, request.url).toString()));
  if (!upstream.ok) return new Response("Not Found", { status: 404 });

  waitUntil(
    (async () => {
      try {
        if (!env.DB) return;
        await logRequest(env, env.DB, request, icon);
      } catch (e) {
        console.error("macro-icon log failed", e instanceof Error ? e.message : e);
      }
    })(),
  );

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: 200,
    headers: {
      "Content-Type": "image/png",
      "Cache-Control": "no-store",
      "Cross-Origin-Resource-Policy": "cross-origin",
      "X-Content-Type-Options": "nosniff",
    },
  });
};
