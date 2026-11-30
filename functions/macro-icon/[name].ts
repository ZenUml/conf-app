import type { D1Database } from "@cloudflare/workers-types";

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

const ICON_ASSETS: Record<string, string> = {
  mermaid: "/image/macro_icon_mermaid.png",
  swagger: "/image/macro_icon_swagger.png",
  drawio: "/image/macro_icon_drawio.png",
};
const VARIANTS = new Set(["lite", "full", "diagramly", "asyncapi"]);

interface Env {
  ASSETS: { fetch(input: Request | string): Promise<Response> };
  DB?: D1Database;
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

async function logRequest(db: D1Database, request: Request, icon: string): Promise<void> {
  const clientDomain = atlassianHost(request.headers.get("referer"));
  if (!clientDomain) return;

  const v = new URL(request.url).searchParams.get("v");
  const variant = v && VARIANTS.has(v) ? v : null;
  const { browser, browserMajor, os } = parseUserAgent(request.headers.get("user-agent") ?? "");
  const cf = ((request as { cf?: Record<string, unknown> }).cf ?? {}) as Record<string, unknown>;
  const requestedAt = new Date().toISOString();
  const requestedDate = requestedAt.slice(0, 10);

  await db
    .prepare(
      `INSERT INTO MacroIconRequest
         (requestedAt, requestedDate, icon, variant, clientDomain, browser, browserMajor, os, city, region, country)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE (SELECT COUNT(*) FROM MacroIconRequest WHERE requestedDate = ?) < ?`,
    )
    .bind(
      requestedAt, requestedDate, icon, variant, clientDomain, browser, browserMajor, os,
      str(cf.city), str(cf.region), str(cf.country),
      requestedDate, MAX_ROWS_PER_DAY,
    )
    .run();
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
        await logRequest(env.DB, request, icon);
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
