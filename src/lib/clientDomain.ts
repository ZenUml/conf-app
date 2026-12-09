/**
 * The client domain of a Confluence Cloud site, as Mixpanel `client_domain`
 * and the KV keys spell it (#955): the bare subdomain for `*.atlassian.net`
 * (`example-tenant`), the full host for a custom domain (`wiki.example.com`).
 * Accepts a bare domain, a host or a URL. A value that is not URL-shaped is
 * kept as written, lower case.
 */
export function toClientDomain(value: string): string {
  const trimmed = value.trim().toLowerCase();
  // A bare label is already a client domain; URL parsing would read '1024' as an IPv4 address.
  if (!/[.:/]/.test(trimmed)) return trimmed;
  let hostname = trimmed;
  try {
    hostname = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`).hostname;
  } catch {
    // Not URL-shaped: keep the value.
  }
  return hostname.endsWith('.atlassian.net') ? hostname.slice(0, -'.atlassian.net'.length) : hostname;
}
