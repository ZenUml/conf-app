import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagramType } from './Diagram/Diagram';

// A view looks the snapshot up twice: maybeBackfillSnapshot reads it (first),
// uploadSnapshot finds the attachment to update (second). These tests run both
// over the real getAttachmentsV2 and forgeRequest against an in-memory page,
// because a JSON 429 and an HTML 429 reach the caller in different ways there.
const { mockTrack, mockRequestConfluence } = vi.hoisted(() => ({ mockTrack: vi.fn(), mockRequestConfluence: vi.fn() }));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      _getCurrentPageId: async () => '1001',
      _isBlogPostHost: () => false,
      _getBaseUrl: async () => 'https://site.example/wiki',
      async getAttachmentsV2(...args: unknown[]) {
        const { default: ApWrapper2 } = await vi.importActual<any>('@/model/ApWrapper2');
        return ApWrapper2.prototype.getAttachmentsV2.apply(this, args);
      },
    },
  },
}));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { accountId: 'acc-viewer' } },
  getContext: vi.fn(),
}));
vi.mock('@forge/bridge', () => ({ requestConfluence: mockRequestConfluence }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: mockTrack }));

import { maybeBackfillSnapshot } from './SnapshotAttachment';

const NAME = 'zenuml-12345.json';
const CURRENT_VERSION = 2;
const mermaid = { diagramType: DiagramType.Mermaid, mermaidCode: 'graph TD; A-->B' } as any;

type Body = 'json' | 'html';
type Backup = 'none' | 'same' | 'older';

const answer = (status: number, body: string, type = 'application/json') => ({
  ok: status < 400, status, headers: new Headers({ 'content-type': type }), text: async () => body,
});
const failure = (status: number, body: Body) => (body === 'json'
  ? answer(status, `{"message":"HTTP ${status}"}`)
  : answer(status, `<html><title>${status}</title></html>`, 'text/html'));

/** View the diagram once; `lookups` holds the failure of the 1st, 2nd... lookup. */
async function view(
  backup: Backup, lookups: Array<ReturnType<typeof answer> | Error | undefined>, diagram = mermaid, download?: ReturnType<typeof answer>,
) {
  const page = { version: backup === 'none' ? 0 : 1, lookups: 0, writes: 0 };
  const stored = { version: 1, ccId: '12345', ccVersion: backup === 'same' ? CURRENT_VERSION : 1, diagramType: DiagramType.Mermaid, dsl: 'x' };
  mockRequestConfluence.mockImplementation(async (url: string, init: { method?: string } = {}) => {
    if (url.includes('/attachments?filename=')) {
      const failed = lookups[page.lookups++];
      if (failed instanceof Error) throw failed;
      if (failed) return failed;
      return answer(200, JSON.stringify({
        results: page.version ? [{ id: 'att-1', title: NAME, version: { number: page.version }, downloadLink: '/download/1' }] : [],
      }));
    }
    if (url === '/wiki/download/1') return download ?? answer(200, JSON.stringify(stored));
    if (init.method === 'POST') {
      page.writes++;
      // A create that meets the existing name is refused, as Confluence does.
      if (page.version && !url.endsWith('/data')) return answer(400, '{"statusCode":400,"message":"Cannot add a new attachment with same file name"}');
      page.version++;
      return answer(200, JSON.stringify({ results: [{ id: 'att-1', version: { number: page.version } }] }));
    }
    return answer(200, '{}');
  });
  await maybeBackfillSnapshot({ hostPageId: '1001', ccId: '12345', home: { id: '1001', kind: 'page' }, diagram, ccVersion: CURRENT_VERSION, isDisplayMode: true });
  return { ...page, events: mockTrack.mock.calls.map(([name]) => name) };
}

describe('viewer backfill when Confluence rate-limits a snapshot lookup', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockTrack.mockReset();
    mockRequestConfluence.mockReset();
    // Inside an iframe, so forgeRequest takes the bridge.
    vi.spyOn(window, 'self', 'get').mockReturnValue({} as any);
  });

  const bodies: Body[] = ['json', 'html'];
  const before = { none: 0, same: 1, older: 1 };

  describe.each(bodies)('429 with a %s body', (body) => {
    it.each<Backup>(['none', 'same', 'older'])('first lookup only, backup: %s: stops there', async (backup) => {
      expect(await view(backup, [failure(429, body)]))
        .toEqual({ version: before[backup], lookups: 1, writes: 0, events: ['attachment_upload_rate_limited'] });
    });

    it.each<Backup>(['none', 'same', 'older'])('both lookups, backup: %s: stops at the first', async (backup) => {
      expect(await view(backup, [failure(429, body), failure(429, body)]))
        .toEqual({ version: before[backup], lookups: 1, writes: 0, events: ['attachment_upload_rate_limited'] });
    });

    it.each<Backup>(['none', 'older'])('second lookup only, backup: %s: writes nothing', async (backup) => {
      expect(await view(backup, [undefined, failure(429, body)]))
        .toEqual({ version: before[backup], lookups: 2, writes: 0, events: ['attachment_upload_rate_limited'] });
    });

    it('sends the same event properties for the first lookup as for the second', async () => {
      await view('older', [failure(429, body)]);
      await view('older', [undefined, failure(429, body)]);
      const [first, second] = mockTrack.mock.calls.map(([, props]) => props);
      expect(first).toEqual(second);
      expect(first).toMatchObject({ attachment_name: NAME, http_status: 429, lookup_http_status: 429, snapshot_skip_reason: 'rate_limited' });
    });
  });

  // The first read is two requests: the lookup, then the download of the file.
  it.each(bodies)('429 with a %s body on the download: stops there', async (body) => {
    expect(await view('same', [], mermaid, failure(429, body)))
      .toEqual({ version: 1, lookups: 1, writes: 0, events: ['attachment_upload_rate_limited'] });
    expect(mockTrack.mock.calls[0][1]).toMatchObject({ http_status: 429, lookup_http_status: 429, snapshot_skip_reason: 'rate_limited' });
  });

  it.each([403, 404, 500])('%s on the download: still writes', async (status) => {
    expect(await view('older', [], mermaid, failure(status, 'json')))
      .toEqual({ version: 2, lookups: 2, writes: 1, events: ['snapshot_created'] });
  });

  it('sends nothing for a diagram type that has no snapshot', async () => {
    const graph = { diagramType: DiagramType.Graph, graphXml: '<x/>' } as any;
    expect(await view('none', [failure(429, 'json')], graph)).toMatchObject({ writes: 0, events: [] });
  });

  it.each([
    ['none', 1, 2, ['snapshot_created']],
    ['same', 1, 1, []],
    ['older', 2, 2, ['snapshot_created']],
  ] as const)('no failure, backup: %s: version %s after %s lookups', async (backup, version, lookups, events) => {
    expect(await view(backup, [])).toMatchObject({ version, lookups, events });
  });

  // Any other failure still reads as "no backup": the view goes on and writes.
  it.each([
    ['403 json', () => failure(403, 'json')],
    ['404 json', () => failure(404, 'json')],
    ['404 html', () => failure(404, 'html')],
    ['500 json', () => failure(500, 'json')],
    ['500 html', () => failure(500, 'html')],
    ['a network error', () => new Error('Failed to fetch')],
  ])('first lookup fails with %s: still writes', async (_name, fail) => {
    expect(await view('none', [fail()])).toEqual({ version: 1, lookups: 2, writes: 1, events: ['snapshot_created'] });
    mockTrack.mockReset();
    expect(await view('older', [fail()])).toEqual({ version: 2, lookups: 2, writes: 1, events: ['snapshot_created'] });
  });
});
