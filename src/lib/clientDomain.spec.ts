import { describe, expect, it } from 'vitest';
import { ATLASSIAN_SITE_HOST_RE, clientDomainFromUrl, toAtlassianSubdomain, toClientDomain, toSiteHost } from './clientDomain';

describe('toClientDomain', () => {
  it.each([
    ['bare client domain', 'example-tenant', 'example-tenant'],
    ['all-digit bare label (not an IPv4 address)', '1024', '1024'],
    ['bare label upper case', 'Example_1', 'example_1'],
    ['site host', 'example-tenant.atlassian.net', 'example-tenant'],
    ['origin', 'https://example-tenant.atlassian.net', 'example-tenant'],
    ['URL with a path', 'https://example-tenant.atlassian.net/wiki/spaces/ZS/pages/1', 'example-tenant'],
    ['host with a path, no scheme', 'example-tenant.atlassian.net/wiki', 'example-tenant'],
    ['upper case and spaces', '  HTTPS://Example-Tenant.Atlassian.NET/ ', 'example-tenant'],
    ['underscore label', 'https://a_.atlassian.net', 'a_'],
    ['custom domain keeps the full host', 'https://wiki.example.com/wiki', 'wiki.example.com'],
    ['look-alike suffix is a custom host', 'https://1024.atlassian.ne', '1024.atlassian.ne'],
    ['host only in a query string is ignored', 'https://evil.test/?u=https://a.atlassian.net', 'evil.test'],
    ['empty', '', null],
    ['blank', '   ', null],
    ['null', null, null],
    ['undefined', undefined, null],
    ['not a host', 'https://exa mple', null],
  ])('%s: %j -> %j', (_label, input, expected) => {
    expect(toClientDomain(input as string | null | undefined)).toBe(expected);
  });
});

describe('toSiteHost', () => {
  it.each([
    ['example-tenant', 'example-tenant.atlassian.net'],
    ['Example-Tenant', 'example-tenant.atlassian.net'],
    ['example-tenant.atlassian.net', 'example-tenant.atlassian.net'],
    ['wiki.example.com', 'wiki.example.com'],
  ])('%j -> %j', (input, expected) => {
    expect(toSiteHost(input)).toBe(expected);
  });

  it('round-trips with toClientDomain', () => {
    for (const host of ['example-tenant.atlassian.net', 'wiki.example.com']) {
      expect(toSiteHost(toClientDomain(host)!)).toBe(host);
    }
  });
});

describe('ATLASSIAN_SITE_HOST_RE', () => {
  it.each([
    ['example-tenant.atlassian.net', true],
    ['EXAMPLE.atlassian.net', true],
    ['example.atlassian.net.evil.test', false],
    ['exampleXatlassianXnet', false],
    ['wiki.example.com', false],
    ['-example.atlassian.net', false],
  ])('%j -> %s', (host, ok) => {
    expect(ATLASSIAN_SITE_HOST_RE.test(host)).toBe(ok);
  });
});

describe('toAtlassianSubdomain', () => {
  it.each([
    ['https://example-tenant.atlassian.net/wiki', 'example-tenant'],
    ['example-tenant.atlassian.net', 'example-tenant'],
    ['https://1024.atlassian.net', '1024'],
    ['https://wiki.example.com', null],
    ['abc123.cdn.prod.atlassian-dev.net', null],
    ['localhost', null],
    ['https://localhost:8080', null],
    ['https://1024.atlassian.ne', null],
    ['', null],
  ])('%j -> %j', (input, expected) => {
    expect(toAtlassianSubdomain(input)).toBe(expected);
  });
});

// Codex review of #1506: URL-only call sites (export siteUrl, feedback
// location) must not read a relative path or a bare string as a tenant.
describe('clientDomainFromUrl', () => {
  it.each([
    ['https://example-tenant.atlassian.net/wiki/x', 'example-tenant'],
    ['HTTPS://Example-Tenant.atlassian.net', 'example-tenant'],
    ['https://wiki.example.com/x', 'wiki.example.com'],
    ['http://wiki.example.com', 'wiki.example.com'],
    ['/wiki/pages/123', null],
    ['wiki/pages/123', null],
    ['example-tenant', null],
    ['example-tenant.atlassian.net', null],
    ['ftp://example-tenant.atlassian.net', null],
    ['', null],
    [undefined, null],
  ])('%s gives %s', (input, expected) => {
    expect(clientDomainFromUrl(input)).toBe(expected);
  });
});
