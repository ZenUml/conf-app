import { trackEvent, serializeError } from "@/utils/window";
import { getClientDomain, isCustomDomainSite } from "@/utils/ContextParameters/ContextParameters";
import forgeGlobal from "@/model/globals/forgeGlobal";

// Wait before the single retry of a request that never reached the server.
const RETRY_DELAY_MS = 750;
const MAX_ATTEMPTS = 2;

// A fetch that fails because the page is going away (navigation, tab close,
// iframe teardown) rejects with the same TypeError as a real network drop.
// It is not a failure of the lookup, so it is not reported.
function pageIsLeaving(): boolean {
  try {
    return typeof document !== 'undefined' && document.visibilityState === 'hidden';
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export default async function (features: string[]) {
  const client = getClientDomain();
  const featuresParam = features.join(",");

  if (!client) {
    // A site on its own custom domain has no client domain to send: a known
    // identity gap (#1131), not a product error. Flags fail open there as before.
    if (isCustomDomainSite()) {
      trackEvent('custom_domain_site', 'get_feature_flags', 'warning');
    } else {
      trackEvent('empty_client_domain', 'get_feature_flags', 'error');
    }
    return {};
  }

  const baseUrl = forgeGlobal.zenumlRemoteBaseUrl;
  const url = `${baseUrl}/feature-flags?client=${client}&features=${featuresParam}`;

  let attempts = 0;
  try {
    for (;;) {
      attempts++;
      try {
        const response = await fetch(url);

        if (!response.ok) {
          // The server answered: retrying will not change a 4xx/5xx decision.
          console.error("HTTP Error:", response.status, response.statusText);
          trackEvent(response.statusText, 'get_feature_flags', 'error', {
            error_kind: 'http',
            http_status: response.status,
          });
          return {};
        }

        const data = await response.json();
        console.debug("featureFlags", client, features, data);
        return data;
      } catch (error) {
        // fetch rejects with a TypeError when the request never completed.
        // Retry once unless the page is already going away.
        if (attempts < MAX_ATTEMPTS && error instanceof TypeError && !pageIsLeaving()) {
          await sleep(RETRY_DELAY_MS);
          continue;
        }
        throw error;
      }
    }
  } catch (error) {
    console.error("Fetching feature flags failed:", error);
    if (!pageIsLeaving()) {
      if (error instanceof TypeError) {
        // The request never reached our backend: the browser was offline, or a
        // local network or proxy dropped it. Cloudflare records no 5xx for real
        // browser requests to /feature-flags (#1128), and the lookup fails open,
        // so this is a warning, not a product error. It is still recorded
        // (10% sampled, stamped with sample_rate) so a rise stays visible.
        trackEvent(serializeError(error), 'get_feature_flags', 'warning', {
          error_kind: 'network',
        });
      } else {
        trackEvent(serializeError(error), 'get_feature_flags', 'error', {
          error_kind: 'other',
        });
      }
    }
    return {};
  }
}
