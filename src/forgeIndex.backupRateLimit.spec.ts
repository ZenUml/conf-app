import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as bridge from '@forge/bridge';

// Publish starts the three backup copies together. These tests run the real
// Publish handler, saveToPlatform, snapshot and PNG code over a fake Confluence
// and backend, and let one copy (or all three) meet a 429. The rule for every
// copy: stop at the refused request, no retry during the save; a later view
// writes the snapshot and the PNG.
const h = vi.hoisted(() => ({
  trackAnalyticsEvent: vi.fn(),
  trackBeforeCommit: vi.fn(),
  isInserting: vi.fn(),
  isConfiguring: vi.fn(),
  getAttachmentsV2: vi.fn(),
  view: { close: vi.fn(), submit: vi.fn() },
}));

// Spies on the bridge stub of vite.config instead of a vi.mock: while one
// `import('@forge/bridge')` in requestUtil.ts is running, Vitest 2 gives a second
// one from that file the unmocked module, so a parallel request missed the mock.
vi.unmock('@forge/bridge');
vi.mock('@/model/captureBlob', () => {
  const captureBlob = vi.fn(async () => new Blob(['png'], { type: 'image/png' }));
  return { captureBlob, default: captureBlob };
});
vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      initializeContext: vi.fn(async () => undefined),
      getMacroData: vi.fn(async () => ({})),
      isLite: vi.fn(() => false),
      isDisplayMode: vi.fn(() => true),
      loadCustomContentWithOrphanRecovery: vi.fn(),
      createCustomContentV2: vi.fn(async () => ({ id: '42', version: { number: 1 } })),
      _getCurrentPageId: async () => '1001',
      _isBlogPostHost: () => false,
      _getBaseUrl: async () => 'https://site.example/wiki',
      getAttachmentsV2: h.getAttachmentsV2,
    },
  },
}));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { localId: 'macro-1' }, zenumlRemoteBaseUrl: '' },
  getContext: vi.fn(async () => ({
    moduleKey: 'zenuml-graph-macro-lite',
    extension: { type: 'confluence:macro', content: { id: 'page-1' }, config: {} },
  })),
  isEditorMode: vi.fn(async () => false),
  isFullscreenMode: vi.fn(async () => false),
  isExportEntry: vi.fn(async () => false),
  isInserting: h.isInserting,
  isConfiguring: h.isConfiguring,
  getView: vi.fn(async () => h.view),
  openModal: vi.fn(),
  openUrl: vi.fn(),
}));
vi.mock('@/utils/window', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/utils/window')>()),
  trackEvent: vi.fn(),
}));
vi.mock('@/services/MacroMetrics', () => ({
  default: { getMacroMetrics: vi.fn(async () => ({})), reportMacroMetrics: vi.fn(async () => ({})) },
}));
vi.mock('@/utils/analytics/renderPerf', () => ({
  markAppEntry: vi.fn(),
  markContentSource: vi.fn(),
  time: vi.fn(async (_phase, action) => action()),
}));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: h.trackAnalyticsEvent,
  trackBeforeCommit: h.trackBeforeCommit,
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
vi.mock('@/mount-root', () => ({ mountRoot: vi.fn() }));
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
vi.mock('@/forge-graph-viewer', () => ({ default: Promise.resolve() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({
  claimReveal: vi.fn(() => null),
  revealThisMacro: vi.fn(),
}));
vi.mock('@/EventBus', () => ({
  default: { $on: vi.fn(), $emit: vi.fn() },
}));

let save: () => Promise<void>;
let realGetAttachmentsV2: (...args: unknown[]) => Promise<unknown>;

type Request = 'snapshot lookup' | 'snapshot write' | 'mirror' | 'png lookup' | 'png write';

const answer = (status: number, body: unknown) => ({
  ok: status < 400, status, headers: new Headers({ 'content-type': 'application/json' }), text: async () => JSON.stringify(body),
});

/** Publish a new diagram once; the requests in `refused` get a 429 every time. Returns what was sent, in name order. */
async function publish(refused: Request[]) {
  const sent: Request[] = [];
  const statusOf = (request: Request) => {
    sent.push(request);
    return refused.includes(request) ? 429 : 200;
  };
  vi.spyOn(bridge, 'requestConfluence').mockImplementation(async (url: string, init: { method?: string } = {}): Promise<any> => {
    if (url.includes('/attachments?filename=')) {
      return answer(statusOf(url.includes('.json') ? 'snapshot lookup' : 'png lookup'), { results: [] });
    }
    if (init.method === 'POST' && url.includes('/child/attachment')) {
      return answer(statusOf('snapshot write'), { results: [{ id: 'att-1', version: { number: 1 } }] });
    }
    return answer(200, { results: [] });
  });
  vi.spyOn(bridge, 'invokeRemote').mockImplementation(async ({ path }: any): Promise<any> => {
    const request = path === '/forge-custom-content' ? 'mirror' : path === '/forge-upload-attachment' ? 'png write' : undefined;
    return { status: request ? statusOf(request) : 200, body: { ok: true, queued: true } };
  });

  await save();
  await vi.waitFor(() => expect(h.view.close).toHaveBeenCalledTimes(1));
  // A retry loop would send more here, after the close.
  await new Promise((resolve) => setTimeout(resolve, 50));
  return sent.sort();
}

const ALL: Request[] = ['mirror', 'png lookup', 'png write', 'snapshot lookup', 'snapshot write'];
const without = (...requests: Request[]) => ALL.filter((r) => !requests.includes(r));

describe('Publish when Confluence rate-limits a backup copy', () => {
  beforeAll(async () => {
    const { default: initialized } = await import('@/forgeIndex');
    await initialized;
    const { default: EventBus } = await import('@/EventBus');
    save = vi.mocked(EventBus.$on).mock.calls.find(([name]) => name === 'save')?.[1] as () => Promise<void>;
    const { default: ApWrapper2 } = await vi.importActual<any>('@/model/ApWrapper2');
    realGetAttachmentsV2 = ApWrapper2.prototype.getAttachmentsV2;
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    h.trackBeforeCommit.mockResolvedValue(undefined);
    h.isInserting.mockResolvedValue(false);
    h.isConfiguring.mockResolvedValue(false);
    h.view.close.mockResolvedValue(undefined);
    h.getAttachmentsV2.mockImplementation(function (this: unknown, ...args) { return realGetAttachmentsV2.apply(this, args); });
    // Inside an iframe, so forgeRequest takes the bridge.
    vi.spyOn(window, 'self', 'get').mockReturnValue({} as any);
    const { default: store } = await import('@/model/store2');
    Object.assign(store.state.diagram, { diagramType: 'mermaid', mermaidCode: 'graph TD; A-->B', id: '' });
  });

  afterEach(() => vi.restoreAllMocks());

  it.each<[string, Request[], Request[]]>([
    ['nothing', [], ALL],
    ['the snapshot lookup', ['snapshot lookup'], without('snapshot write')],
    ['the snapshot write', ['snapshot write'], ALL],
    ['the mirror', ['mirror'], ALL],
    ['the PNG lookup', ['png lookup'], without('png write')],
    ['the PNG write', ['png write'], ALL],
    ['all three copies', ['snapshot lookup', 'mirror', 'png lookup'], without('snapshot write', 'png write')],
  ])('429 on %s: the other copies finish, each request goes out once, the editor closes', async (_name, refused, expected) => {
    expect(await publish(refused)).toEqual(expected);

    const events = h.trackAnalyticsEvent.mock.calls.map(([name]) => name);
    expect(events).toContain('macro_create_succeeded');
    expect(events.includes('snapshot_created')).toBe(!refused.some((r) => r.startsWith('snapshot')));
    expect(h.trackBeforeCommit.mock.calls.filter(([name]) => name === 'macro_publish_completed')).toHaveLength(1);
  });
});
