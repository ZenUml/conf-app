import { trackEvent, serializeError } from "@/utils/window";
import { getClientDomain, isCustomDomainSite } from "@/utils/ContextParameters/ContextParameters";
import forgeGlobal from "@/model/globals/forgeGlobal";

export default async function (features: string[], account?: string) {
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

  try {
    const baseUrl = forgeGlobal.zenumlRemoteBaseUrl;
    const response = await fetch(
      `${baseUrl}/feature-flags?client=${client}&features=${featuresParam}` +
        (account ? `&account=${encodeURIComponent(account)}` : "")
    );

    if (!response.ok) {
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
    console.error("Fetching feature flags failed:", error);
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
    return {};
  }
}
