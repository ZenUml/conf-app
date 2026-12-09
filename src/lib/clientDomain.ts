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

const BARE_LABEL_RE = /^[a-z0-9_-]+$/;

/**
 * Accepts a bare client domain, a host, or a URL (with or without scheme or
 * path). Returns the client domain, lower case, or null when the input is
 * empty or does not parse as a host.
 */
export function toClientDomain(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  // A bare label is already a client domain. Parsing it as a URL would turn
  // an all-digit label into an IPv4 address ('1024' -> '0.0.4.0').
  if (BARE_LABEL_RE.test(trimmed)) return trimmed;
  const host = parseHost(trimmed);
  if (!host) return null;
  return stripAtlassianSuffix(host) ?? host;
}

function parseHost(trimmed: string): string | null {
  try {
    return new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname || null;
  } catch {
    return null;
  }
}

function stripAtlassianSuffix(host: string): string | null {
  return host.endsWith(ATLASSIAN_SITE_SUFFIX) && host.length > ATLASSIAN_SITE_SUFFIX.length
    ? host.slice(0, -ATLASSIAN_SITE_SUFFIX.length)
    : null;
}

/**
 * `toClientDomain` for call sites that hold a URL (a Forge `siteUrl`, a page
 * location): only an absolute http(s) URL counts. A relative path, a bare
 * label or a scheme-less host gives null instead of a false tenant key.
 */
export function clientDomainFromUrl(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || !url.hostname) return null;
  const host = url.hostname.toLowerCase();
  return stripAtlassianSuffix(host) ?? host;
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

/**
 * The subdomain of a `*.atlassian.net` host or URL, or null for any other
 * host. For code that reads a URL or hostname and only knows Atlassian-hosted
 * tenants (frontend identity keys, the debug bundle): a custom-domain host,
 * `localhost` or the Forge CDN host must not become a key.
 */
export function toAtlassianSubdomain(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null;
  const host = parseHost(input.trim().toLowerCase());
  return host ? stripAtlassianSuffix(host) : null;
}
