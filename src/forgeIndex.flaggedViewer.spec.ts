import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ADR-0013 5.4: a flagged macro (draftKey, no content id) in the sequence
// viewer. Not found on the host page: nothing is rendered for anyone but the
// author's browser, which renders its local copy — never the example diagram.
// Found: it loads like any other macro. Harness from
// forgeIndex.publishDraftCommit.spec.ts.
const h = vi.hoisted(() => ({
  saveToPlatform: vi.fn(),
  createAttachment: vi.fn(),
  trackAnalyticsEvent: vi.fn(),
  isInserting: vi.fn(),
  isConfiguring: vi.fn(),
  view: { close: vi.fn(), submit: vi.fn() },
  request: vi.fn(),
  mountRoot: vi.fn(),
  load: vi.fn(),
  accountId: 'acc-author',
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      initializeContext: vi.fn(async () => undefined),
      getMacroData: vi.fn(async () => ({})),
      isLite: vi.fn(() => false),
      isDisplayMode: vi.fn(() => true),
      loadCustomContentWithOrphanRecovery: h.load,
      request: h.request,
      getMacroContentTypes: vi.fn(() => ['ac:x:zenuml-content-sequence']),
      getContentPropertyV2: vi.fn(async () => ({ status: 'not_found' })),
      findLegacyCustomContentByUuid: vi.fn(async () => undefined),
    },
  },
}));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { localId: 'macro-1', cloudId: 'cloud-1' } },
  getContext: vi.fn(async () => ({
    moduleKey: 'zenuml-sequence-macro-lite',
    cloudId: 'cloud-1',
    accountId: h.accountId,
    extension: { type: 'confluence:macro', content: { id: '100', type: 'page' }, config: { draftKey: 'abcdef0123456789abcd' } },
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
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: h.trackAnalyticsEvent }));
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
vi.mock('@/model/ContentProvider/Persistence', () => ({
  saveToPlatform: h.saveToPlatform,
  LegacyLoadBlockedSaveError: class extends Error {},
  InvalidSavedContentIdError: class extends Error {},
}));
vi.mock('@/model/Attachment', () => ({ default: h.createAttachment }));
vi.mock('@/mount-root', () => ({ mountRoot: h.mountRoot }));
vi.mock('@/components/ExportModal/exportSessionHandoff', () => ({
  openWithExportSessionHandoff: vi.fn(async (o: any) => o.open(() => {})),
}));
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
vi.mock('@/forge-graph-viewer', () => ({ default: Promise.resolve() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({
  claimReveal: vi.fn(() => null),
  revealThisMacro: vi.fn(),
  followThisMacro: vi.fn(),
}));
vi.mock('@/EventBus', () => ({
  default: { $on: vi.fn(), $emit: vi.fn() },
}));

const KEY = 'abcdef0123456789abcd';

async function boot() {
  const { default: initialized } = await import('@/forgeIndex');
  await initialized;
  await new Promise((r) => setTimeout(r, 0));
}

describe('forgeIndex viewer — flagged macro (ADR-0013 5.4)', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    document.body.removeAttribute('data-unsynced-macro');
    h.accountId = 'acc-author';
  });

  afterEach(() => vi.restoreAllMocks());

  it('not on the host page, no local copy: renders nothing (no example diagram)', async () => {
    h.request.mockResolvedValue({ results: [] });
    await boot();
    expect(h.request.mock.calls[0][0]).toMatch(/^\/api\/v2\/pages\/100\/custom-content\?/);
    expect(h.mountRoot).not.toHaveBeenCalled();
    expect(document.body.getAttribute('data-unsynced-macro')).toBe('hidden');
  });

  it('not on the host page, author\'s browser: renders the local copy', async () => {
    h.request.mockResolvedValue({ results: [] });
    localStorage.setItem(`zenuml.sync.cloud-1.dk:${KEY}`, JSON.stringify({
      v: 1, operation: 'create', draftKey: KEY, accountId: 'acc-author', pageId: '100', macroType: 'sequence', title: 'Checkout',
      body: { code: 'A->B: mine', diagramType: 'sequence', draftKey: KEY }, keptAt: 1, attemptCount: 0, state: 'not_synced',
      lastAttemptAt: Date.now(),
    }));
    await boot();
    expect(h.mountRoot).toHaveBeenCalled();
    expect(h.mountRoot.mock.calls[0][0]).toMatchObject({ code: 'A->B: mine', title: 'Checkout' });
  });

  it('the same copy kept by another account is never shown (P4)', async () => {
    h.request.mockResolvedValue({ results: [] });
    h.accountId = 'acc-reader';
    localStorage.setItem(`zenuml.sync.cloud-1.dk:${KEY}`, JSON.stringify({
      v: 1, operation: 'create', draftKey: KEY, accountId: 'acc-author', pageId: '100', macroType: 'sequence', title: 'Checkout',
      body: { code: 'A->B: mine', diagramType: 'sequence', draftKey: KEY }, keptAt: 1, attemptCount: 0, state: 'not_synced',
    }));
    await boot();
    expect(h.mountRoot).not.toHaveBeenCalled();
  });

  it('found by draftKey: loads that content like any macro', async () => {
    h.request.mockResolvedValue({ results: [{ id: '77', version: { number: 1 }, body: { raw: { value: JSON.stringify({ draftKey: KEY, code: 'x' }) } } }] });
    h.load.mockResolvedValue({ customContent: { id: '77', value: { code: 'A->B: synced', diagramType: 'sequence', draftKey: KEY }, version: { number: 1 } }, directFetchStatus: 'ok' });
    await boot();
    expect(h.load).toHaveBeenCalledWith('100', '77', expect.anything());
    expect(h.mountRoot.mock.calls[0][0]).toMatchObject({ code: 'A->B: synced' });
  });

  // Review item 7: a lookup that FAILED is not "nothing on the page".
  it('lookup failed: does not hide the macro; mounts the load-failed state and records it', async () => {
    h.request.mockResolvedValue({ errors: [{ status: 503 }] });
    await boot();
    expect(document.body.getAttribute('data-unsynced-macro')).toBeNull();
    expect(h.mountRoot).toHaveBeenCalled();
    expect(h.mountRoot.mock.calls[0][0].code).not.toMatch(/A->B: mine/);
    const { trackAnalyticsEvent } = await import('@/utils/analytics/trackAnalyticsEvent');
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('diagram_draft_key_lookup_failed', expect.objectContaining({ surface: 'viewer' }));
  });

  // Review test gap: Fullscreen on a flagged macro forwards the draftKey and
  // the content found by it, so the modal renders the same diagram.
  it('Fullscreen forwards the draftKey and the found content id', async () => {
    h.request.mockResolvedValue({ results: [{ id: '77', version: { number: 1 }, body: { raw: { value: JSON.stringify({ draftKey: KEY, code: 'x' }) } } }] });
    h.load.mockResolvedValue({ customContent: { id: '77', value: { code: 'A->B: synced', diagramType: 'sequence', draftKey: KEY }, version: { number: 1 } }, directFetchStatus: 'ok' });
    await boot();
    const { default: EventBus } = await import('@/EventBus');
    const call = vi.mocked(EventBus.$on).mock.calls.find(([n]) => n === 'fullscreen');
    await (call![1] as any)();
    const { openModal } = await import('@/model/globals/forgeGlobal');
    expect(vi.mocked(openModal).mock.calls[0][0].context).toMatchObject({ macroMode: 'fullscreen', draftKey: KEY, customContentId: '77' });
  });
});
