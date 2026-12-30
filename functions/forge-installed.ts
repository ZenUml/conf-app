import { captureError } from "./utils/sentry";
import {OkResponse, response} from "./OkResponse";
import { upsertForgeInstallation } from "./utils/dbUtils";
import { ForgeAppRequestBody } from "./RequestBody";
import { getAuthorizationHeader } from "./utils/requestUtils";
import { validateContextToken } from "./utils/authenticate";
import type { VerifiedForgeFit } from "./utils/authenticate";
import { normalizeForgeInstallAnalyticsEvent, recordAnalyticsEvent } from "./utils/analytics";
import { buildAppInstalledEvent } from "./service/appInstalledAnalytics";
import { syncBylineLinks } from "./service/bylineLinks";
import { mixpanelImportServiceEvents } from "./service/mixpanelService";

/**
 * Send app_installed (#1102) off the response path. Best-effort: a Mixpanel
 * failure is logged and never affects the D1 write or the trigger's 200.
 */
function emitAppInstalled(
  env: Record<string, unknown>,
  data: ForgeAppRequestBody,
  site: { cloudId: string | null; clientDomain: string | null },
  waitUntil: (promise: Promise<unknown>) => void,
): void {
  const token = env.MIXPANEL_TOKEN;
  if (typeof token !== 'string' || !token) return;
  const event = buildAppInstalledEvent(data, { ...site, now: Date.now() });
  if (!event) return;
  waitUntil(
    mixpanelImportServiceEvents([event], token, { runtime: env }).catch((error) => {
      console.warn('[forge-installed] app_installed delivery failed', {
        reason: error instanceof Error ? error.name : 'unknown_error',
      });
    }),
  );
}

/** Forge sends bare IDs in the event body and ARIs in the token. */
const bareId = (id: unknown): string => (typeof id === 'string' ? id.split('/').pop() ?? '' : '');

/** Names of the body fields that differ from the verified token. */
function fieldsNotMatchingToken(data: ForgeAppRequestBody | null, fit: VerifiedForgeFit): string[] {
  const matches = {
    installation: bareId(data?.id) === bareId(fit.installationId),
    site: data?.context === `ari:cloud:confluence::site/${fit.cloudId}`,
    app: bareId(data?.app?.id) === fit.forgeAppId,
  };
  return Object.entries(matches).filter(([, ok]) => !ok).map(([field]) => field);
}

export const onRequest: PagesFunction = async ({ request, env, waitUntil }) => {
  try {
    const authHeader = getAuthorizationHeader(request);
    if (!authHeader) {
      return response(401, 'Unauthorized: Missing Authorization header');
    }

    const allowedForgeAppIds = (env as any).ALLOWED_FORGE_APP_IDS;
    if (!allowedForgeAppIds) {
      console.error('ALLOWED_FORGE_APP_IDS environment variable is not set');
      return response(500, 'Server configuration error: ALLOWED_FORGE_APP_IDS not configured');
    }

    let fit: VerifiedForgeFit;
    try {
      fit = await validateContextToken(authHeader, allowedForgeAppIds);
    } catch (e) {
      console.log('forge-installed JWT validation failed:', e.message);
      return response(401, 'Unauthorized: JWT validation failed');
    }

    const data = await request.json() as ForgeAppRequestBody;
    const mismatched = fieldsNotMatchingToken(data, fit);
    if (mismatched.length > 0) {
      // Field names only: a dropped real install must be visible in the logs.
      console.warn('[forge-installed] body does not match the token', { fields: mismatched });
      return response(403, 'Forbidden');
    }
    // A reinstall starts without the app property that hides the links.
    syncBylineLinks(waitUntil, env as any, fit, request, 'app_installed');
    console.log('forge-installed body:', data);
    const site = await upsertForgeInstallation((env as any).DB, data);
    emitAppInstalled(env as Record<string, unknown>, data, site, waitUntil);
    recordAnalyticsEvent({ waitUntil }, env as any, normalizeForgeInstallAnalyticsEvent(data), data as unknown as Record<string, unknown>);
  } catch (e) {
    console.log(`Error: ${e}`);
    captureError(e);
  }
  return OkResponse(undefined);
};
