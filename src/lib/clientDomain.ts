/**
 * The two spellings of one Confluence Cloud tenant, and the one conversion
 * between them (#955). Dependency-free: `functions/` imports it too.
 *
 * - **client domain**: what Mixpanel `client_domain` and the KV keys use.
 *   For a `*.atlassian.net` site it is the bare subdomain (`example-tenant`).
 *   For any other host (a Confluence custom domain) it is the full host
 *   (`wiki.example.com`): the least lossy choice, and what the metrics KV
 *   already stored.
 * - **site host**: what D1 and URLs use (`example-tenant.atlassian.net`).
 */

export const ATLASSIAN_SITE_SUFFIX = '.atlassian.net';

/** A full `*.atlassian.net` host. Anchored and escaped. */
export const ATLASSIAN_SITE_HOST_RE = /^[a-z0-9][a-z0-9.-]*\.atlassian\.net$/i;

/**
 * Accepts a bare client domain, a host, or a URL (with or without scheme or
 * path). Returns the client domain, lower case, or null when the input is
 * empty or does not parse as a host.
 */
export function toClientDomain(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  let host: string;
  try {
    host = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname;
  } catch {
    return null;
  }
  if (!host) return null;
  return host.endsWith(ATLASSIAN_SITE_SUFFIX) && host.length > ATLASSIAN_SITE_SUFFIX.length
    ? host.slice(0, -ATLASSIAN_SITE_SUFFIX.length)
    : host;
}

/**
 * Inverse of `toClientDomain`: `example-tenant` gives
 * `example-tenant.atlassian.net`. A client domain that already contains a dot
 * is a custom-domain host and comes back unchanged.
 */
export function toSiteHost(clientDomain: string): string {
  const domain = clientDomain.trim().toLowerCase();
  if (domain.endsWith(ATLASSIAN_SITE_SUFFIX)) return domain;
  return domain.includes('.') ? domain : `${domain}${ATLASSIAN_SITE_SUFFIX}`;
}
