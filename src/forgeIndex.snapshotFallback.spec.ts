import { beforeEach, describe, expect, it, vi } from 'vitest';

// The saved diagram cannot be read, so the viewer draws the page's snapshot.
// That read must never stop the page from loading: a rate-limited lookup ends
// the same way as a page with no snapshot.

const h = vi.hoisted(() => ({
  context: {} as any,
  loadCustomContentWithOrphanRecovery: vi.fn(),
  requestConfluence: vi.fn(),
  mountRoot: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      initializeContext: vi.fn(async () => undefined),
      getMacroData: vi.fn(async () => ({})),
      isLite: vi.fn(() => false),
      isDisplayMode: vi.fn(() => true),
      loadCustomContentWithOrphanRecovery: h.loadCustomContentWithOrphanRecovery,
      findLegacyCustomContentByUuid: vi.fn(async () => undefined),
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
  default: { forgeContext: { localId: 'macro-1' } },
  getContext: vi.fn(async () => h.context),
  isEditorMode: vi.fn(async () => false),
  isFullscreenMode: vi.fn(async () => false),
  isExportEntry: vi.fn(async () => false),
  isInserting: vi.fn(async () => false),
  isConfiguring: vi.fn(async () => false),
  getView: vi.fn(async () => ({ close: vi.fn() })),
  openModal: vi.fn(),
  openUrl: vi.fn(),
}));
vi.mock('@forge/bridge', () => ({ requestConfluence: h.requestConfluence }));
vi.mock('@/services/MacroMetrics', () => ({
  default: { getMacroMetrics: vi.fn(async () => ({})), reportMacroMetrics: vi.fn(async () => ({})) },
}));
vi.mock('@/utils/analytics/renderPerf', () => ({
  markAppEntry: vi.fn(),
  markContentSource: vi.fn(),
  time: vi.fn(async (_phase, action) => action()),
}));
vi.mock('@/utils/cohorts/userCohorts', () => ({ refreshUserCohortsIfStale: vi.fn() }));
vi.mock('@/utils/whatsNew/state', () => ({ markWhatsNewAudience: vi.fn() }));
vi.mock('@/utils/renderGate/maybeGateViewerRender', () => ({
  maybeGateViewerRender: vi.fn(async () => undefined),
  awaitGateBlocking: vi.fn(async () => undefined),
  getGateMode: vi.fn(() => 'load'),
}));
vi.mock('@/utils/orphanTelemetry', () => ({
  reportOrphanObserved: vi.fn(),
  reportOrphanMacroRepaired: vi.fn(),
}));
vi.mock('@/model/Attachment', () => ({ default: vi.fn() }));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({
  tryFullscreenViewerPaywall: vi.fn().mockResolvedValue(false),
  tryPageEditorPaywall: vi.fn().mockResolvedValue(false),
}));
vi.mock('@/mount-root', () => ({ mountRoot: h.mountRoot }));
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({
  claimReveal: vi.fn(() => null),
  revealThisMacro: vi.fn(),
}));
vi.mock('@/EventBus', () => ({
  default: { $on: vi.fn(), $emit: vi.fn() },
}));

const answer = (status: number, body: string, type = 'application/json') => ({
  ok: status < 400, status, headers: new Headers({ 'content-type': type }), text: async () => body,
});

/** Open the page; the snapshot lookup gives `lookup`. Returns what the viewer mounted. */
async function openPage(lookup: () => unknown, download?: unknown) {
  vi.clearAllMocks();
  vi.resetModules();
  h.requestConfluence.mockImplementation(async (url: string) => {
    if (url.includes('/attachments?filename=')) return lookup();
    if (url === '/wiki/download/1') {
      return download ?? answer(200, JSON.stringify({
        version: 1, ccId: '12345', ccVersion: 1, diagramType: 'sequence', dsl: 'Alice.hello', snapshotAt: '2026-12-01T00:00:00.000Z',
      }));
    }
    return answer(404, '{}');
  });
  const { default: initialized } = await import('@/forgeIndex');
  await initialized;
  expect(h.requestConfluence).toHaveBeenCalledWith(expect.stringContaining('filename=zenuml-12345.json'), expect.anything());
  expect(h.mountRoot).toHaveBeenCalledTimes(1);
  return h.mountRoot.mock.calls[0][0];
}

// The mounted doc's load error also names the snapshot result, for analytics.
const withoutSnapshotLookup = ({ loadError: { snapshotLookup, ...loadError }, ...doc }: any) =>
  ({ doc: { ...doc, loadError }, snapshotLookup });

describe('viewer: the saved diagram cannot be read', { timeout: 30_000 }, () => {
  beforeEach(() => {
    localStorage.clear();
    // Inside an iframe, so forgeRequest takes the bridge.
    vi.spyOn(window, 'self', 'get').mockReturnValue({} as any);
    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: undefined,
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
      directFetchStatus: 'not_found', directFetchHttpStatus: 404, directFetchErrorCode: 'NOT_FOUND', directFetchErrorClass: 'structured',
    });
    h.context = {
      moduleKey: 'zenuml-sequence-macro-lite',
      extension: { type: 'macro', content: { id: '1001', type: 'page' }, config: { customContentId: '12345' } },
    };
  });

  it('draws the snapshot of the page', async () => {
    const doc = await openPage(() => answer(200, '{"results":[{"id":"att-1","downloadLink":"/download/1"}]}'));
    expect(doc).toMatchObject({ code: 'Alice.hello', snapshotFallback: true });
  });

  it.each([
    ['429 json', () => answer(429, '{"message":"Too many requests"}')],
    ['429 html', () => answer(429, '<html></html>', 'text/html')],
    ['404 json', () => answer(404, '{"errors":[]}')],
    ['500 html', () => answer(500, '<html></html>', 'text/html')],
    ['a network error', () => { throw new Error('Failed to fetch'); }],
  ])('still mounts, as with no snapshot, when the lookup gives %s', async (_name, lookup) => {
    const none = withoutSnapshotLookup(await openPage(() => answer(200, '{"results":[]}')));
    const failed = withoutSnapshotLookup(await openPage(lookup));
    expect(failed.doc).toEqual(none.doc);
    expect([none.snapshotLookup, failed.snapshotLookup]).toEqual(['none', 'read_failed']);
  });

  it.each([429, 500])('still mounts, as with no snapshot, when the download gives %s', async (status) => {
    const none = withoutSnapshotLookup(await openPage(() => answer(200, '{"results":[]}')));
    const found = () => answer(200, '{"results":[{"id":"att-1","downloadLink":"/download/1"}]}');
    const failed = withoutSnapshotLookup(await openPage(found, answer(status, '{}')));
    expect(failed.doc).toEqual(none.doc);
    expect([none.snapshotLookup, failed.snapshotLookup]).toEqual(['none', 'read_failed']);
  });
});
