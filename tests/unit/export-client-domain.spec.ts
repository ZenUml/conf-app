import { describe, expect, it, vi } from 'vitest';

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({}), asApp: () => ({}) },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + String(values[i] ?? ''), ''),
  routeFromAbsolute: (absoluteUrl: string) => absoluteUrl,
}));

import { extractExportContext, trackExportEvent } from '../../src/export.js';

// #955: the export event's client_domain uses the shared client-domain rule.
// It never falls back to the cloudId; cloud_id stays its own property.
describe('export event distinct_id', () => {
  // Codex review of #1506: with client_domain null, events without an account
  // must still be separated by tenant through cloud_id.
  it('falls back to cloud_id before the synthetic forge_export id', async () => {
    process.env.MIXPANEL_TOKEN = 'token';
    process.env.MIXPANEL_DISABLED = 'false';
    const fetchMock = vi.fn().mockResolvedValue(new Response('1'));
    vi.stubGlobal('fetch', fetchMock);
    // A draw of 0 keeps the event under every quota sampling rate.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0);
    await trackExportEvent('macro_export_requested', { client_domain: null, cloud_id: 'cloud-1' });
    const rows = JSON.parse(fetchMock.mock.calls[0][1].body as string);
    expect(rows[0].properties.distinct_id).toBe('cloud-1');
    random.mockRestore();
    vi.unstubAllGlobals();
    delete process.env.MIXPANEL_TOKEN;
    delete process.env.MIXPANEL_DISABLED;
  });
});

describe('extractExportContext client domain', () => {
  it.each([
    ['https://example-tenant.atlassian.net', 'example-tenant'],
    ['https://Example-Tenant.atlassian.net/wiki/spaces/X', 'example-tenant'],
    ['https://wiki.example.com', 'wiki.example.com'],
    [undefined, null],
    ['not a url', null],
    ['/wiki/pages/123', null],
    ['example-tenant', null],
  ])('siteUrl %s gives client domain %s', (siteUrl, expected) => {
    const ctx = extractExportContext({ context: { cloudId: 'cloud-1', siteUrl } });
    expect(ctx.clientDomain).toBe(expected);
    expect(ctx.cloudId).toBe('cloud-1');
  });
});
