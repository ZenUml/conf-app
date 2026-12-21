import { OkResponse, response } from "./OkResponse";
import { captureError } from "./utils/sentry";
import { getAuthorizationHeader } from "./utils/requestUtils";
import { validateContextToken } from "./utils/authenticate";
import { ForgeUserBehaviorEventBody, mapForgeUserBehaviorEvent } from "./service/forgeUserBehavior";
import { getAtlassianInstanceClientDomain, getForgeInstallationClientDomain, upsertAtlassianInstance } from "./utils/dbUtils";
import { normalizeMappedAnalyticsEvent, recordAnalyticsEvent } from "./utils/analytics";
import { MACRO_DASHBOARD_BATCH } from "../src/lib/macroDashboardEvents";
import { ingestMacroDashboardEvents } from "./service/macroDashboardIngest";
import { productTypeForAppId } from "./metrics-cache/snapshot/common";
import { AnalyticsEngineDataset, D1Database } from "@cloudflare/workers-types";

interface Env {
  ALLOWED_FORGE_APP_IDS?: string;
  DB: D1Database;
  EVENT_BUCKET?: R2Bucket;
  // M1 kill switch: "true" makes app_first_seen answer { disabled: true } —
  // the client latches its 30-day marker on that response, so the fleet goes
  // quiet within one page load per browser. NOTE: Pages bakes env at deploy;
  // flipping this is an env change + backend redeploy, not an instant toggle.
  FIRST_SEEN_DISABLED?: string;
  MACRO_DASHBOARD_CAPTURE_DISABLED?: string;
  MACRO_DASHBOARD_ROUTE_METRICS?: AnalyticsEngineDataset;
}

const PAGE_SITE_LOOKUP_TIMEOUT_MS = 750;

// A function-to-remote FIT identifies the tenant by cloud ID, not by URL.
async function getPageUpdateDomain(cloudId: string, systemToken: string | null): Promise<string | null> {
  if (!systemToken) return null;
  const result = await fetch(
    `https://api.atlassian.com/ex/confluence/${encodeURIComponent(cloudId)}/wiki/rest/api/settings/systemInfo`,
    {
      headers: { Authorization: `Bearer ${systemToken}` },
      redirect: "manual",
      signal: AbortSignal.timeout(PAGE_SITE_LOOKUP_TIMEOUT_MS),
    },
  );
  if (!result.ok) return null;

  const site = await result.json() as { cloudId?: string; baseUrl?: string };
  if (site.cloudId !== cloudId || !site.baseUrl) return null;
  return new URL(site.baseUrl).hostname || null;
}

export const onRequest: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  if (request.method !== "POST") {
    return response(405, "Method Not Allowed");
  }

  const receivedAt = new Date().toISOString();
  try {
    const jwt = getAuthorizationHeader(request);
    if (!jwt) {
      return response(401, "Unauthorized: Missing or invalid Authorization header");
    }

    const allowedForgeAppIds = env.ALLOWED_FORGE_APP_IDS;
    if (!allowedForgeAppIds) {
      console.error("ALLOWED_FORGE_APP_IDS environment variable is not set");
      return response(500, "Server configuration error: ALLOWED_FORGE_APP_IDS not configured");
    }

    const forgeContext = await validateContextToken(jwt, allowedForgeAppIds);
    const body = await request.json() as ForgeUserBehaviorEventBody & { events?: unknown };
    if (body.eventType === MACRO_DASHBOARD_BATCH) {
      let status = 500;
      try {
        const result = env.MACRO_DASHBOARD_CAPTURE_DISABLED === 'true'
          ? new Response(null, { status: 204, headers: { 'Content-Type': 'application/json' } })
          : await ingestMacroDashboardEvents(env.DB, forgeContext, body.events, receivedAt);
        status = result.status;
        return result;
      } finally {
        const product = productTypeForAppId(forgeContext.forgeAppId);
        if (product && env.MACRO_DASHBOARD_ROUTE_METRICS) {
          try {
            env.MACRO_DASHBOARD_ROUTE_METRICS.writeDataPoint({
              indexes: [product],
              blobs: [product],
              doubles: [Number(status >= 500), Number(status === 204)],
            });
          } catch {
            console.warn('macro dashboard route metric write failed');
          }
        }
      }
    }
    if (body.eventType !== "app_first_seen" && body.eventType !== "avi:confluence:updated:page") {
      return OkResponse({ ignored: true });
    }

    // M1 kill switch — before the upsert and the mapper, after auth. The
    // client treats { disabled: true } as success-for-throttle (writes its
    // 30-day marker), so this both stops the writes and quiets the fleet.
    if (body.eventType === "app_first_seen" && env.FIRST_SEEN_DISABLED === "true") {
      return OkResponse({ disabled: true });
    }

    let clientDomain: string | null;
    if (body.eventType === "avi:confluence:updated:page") {
      const cloudId = forgeContext.cloudId;
      const currentDomain = await getPageUpdateDomain(cloudId, request.headers.get("x-forge-oauth-system"))
        .catch(() => null);
      clientDomain = currentDomain ?? await getAtlassianInstanceClientDomain(env.DB, cloudId);
      if (currentDomain) waitUntil(upsertAtlassianInstance(env.DB, cloudId, currentDomain));
    } else {
      const cloudId = forgeContext.payload?.context?.cloudId as string | undefined;
      const siteUrl = forgeContext.payload?.context?.siteUrl;
      if (cloudId && typeof siteUrl === "string" && siteUrl) {
        try {
          const domain = new URL(siteUrl).hostname;
          if (domain) {
            waitUntil(upsertAtlassianInstance(env.DB, cloudId, domain));
          }
        } catch (e) {
          console.log('Could not parse siteUrl for AtlassianInstance upsert:', e);
        }
      }

      clientDomain = await getAtlassianInstanceClientDomain(env.DB, cloudId)
        || await getForgeInstallationClientDomain(env.DB, forgeContext.forgeAppAri, cloudId);
    }
    const analyticsEvent = mapForgeUserBehaviorEvent(body, forgeContext, { clientDomain });

    if (!analyticsEvent) {
      return OkResponse({ ignored: true });
    }

    // Store event in D1 for analysis
    const canonicalEvent = normalizeMappedAnalyticsEvent(analyticsEvent as unknown as Record<string, unknown>, 'forge');
    recordAnalyticsEvent({ waitUntil }, env, canonicalEvent, analyticsEvent as unknown as Record<string, unknown>);

    return OkResponse();
  } catch (error) {
    console.error("Error in forge-user-behavior:", error);
    captureError(error);
    return response(500, "Internal Server Error");
  }
};
