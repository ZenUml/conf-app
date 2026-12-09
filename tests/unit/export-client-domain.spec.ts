import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({}), asApp: () => ({}) },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + String(values[i] ?? ''), ''),
  routeFromAbsolute: (absoluteUrl: string) => absoluteUrl,
}));

import { extractExportContext } from '../../src/export.js';

// #955: the export event's client_domain uses the shared client-domain rule.
// It never falls back to the cloudId; cloud_id stays its own property.
describe('extractExportContext client domain', () => {
  it.each([
    ['https://example-tenant.atlassian.net', 'example-tenant'],
    ['https://Example-Tenant.atlassian.net/wiki/spaces/X', 'example-tenant'],
    ['https://wiki.example.com', 'wiki.example.com'],
    [undefined, null],
    ['not a url', null],
  ])('siteUrl %s gives client domain %s', (siteUrl, expected) => {
    const ctx = extractExportContext({ context: { cloudId: 'cloud-1', siteUrl } });
    expect(ctx.clientDomain).toBe(expected);
    expect(ctx.cloudId).toBe('cloud-1');
  });
});
