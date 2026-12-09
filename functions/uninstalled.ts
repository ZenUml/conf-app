import {captureError, captureUninstalledMessage} from "./utils/sentry";
import {OkResponse, response} from "./OkResponse";
import {postData} from "./utils/zaraz";
import {saveToBucket} from "./utils/R2Bucket";
import { getAuthorizationHeader } from "./utils/requestUtils";
import { validateContextToken } from "./utils/authenticate";
import { normalizeUninstallAnalyticsEvent, recordAnalyticsEvent } from "./utils/analytics";

export const onRequest: PagesFunction = async ({ request, env, waitUntil }) => {
  try {
    const authHeader = getAuthorizationHeader(request);
    const allowedForgeAppIds = (env as any).ALLOWED_FORGE_APP_IDS;
    if (authHeader && allowedForgeAppIds) {
      try {
        await validateContextToken(authHeader, allowedForgeAppIds);
      } catch (e) {
        console.log('uninstalled JWT validation failed:', e.message);
        return response(401, 'Unauthorized: JWT validation failed');
      }
    } else {
      console.warn('uninstalled: missing Authorization header or ALLOWED_FORGE_APP_IDS — proceeding without auth (Connect migration bridge)');
    }

    const body = await request.json() as Record<string, any>;
    captureUninstalledMessage(body.key, body.clientKey, body.baseUrl);

    // Validate before any write: an unparseable baseUrl throws here and leaves
    // no record, as it did before the canonical write moved first (#1501).
    const domain = body.baseUrl ? new URL(body.baseUrl).hostname : 'unknown';

    // The canonical record first: it must not depend on Zaraz or the legacy write.
    recordAnalyticsEvent({ waitUntil }, env as any, normalizeUninstallAnalyticsEvent(body), body);

    waitUntil(
      postData(body.eventType || 'uninstalled', body.key, body.clientKey, domain).catch((e: unknown) => {
        console.log(`Zaraz uninstall event failed: ${e}`);
        captureError(e);
      }),
    );
    // Legacy `${domain}/lifecycle/` copy; docs/analytics/reference.md still lists it as a source.
    // @ts-ignore
    await saveToBucket(env.EVENT_BUCKET, domain, body);
  } catch (e: unknown) {
    console.log(`Error: ${e}`);
    captureError(e)
  }
  return OkResponse(undefined);
};
