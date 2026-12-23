import { beforeEach, describe, expect, it, vi } from 'vitest';

// Editor staleness hint × content SWR cache. The inline page-editor render
// (extension.isEditing, no modal) is not `isEditorMode()`, so it takes the
// cache-hit render. The hint decision must still run there: a cache hit is the
// normal case for an editor who viewed the page before clicking Edit.
// Harness from forgeIndex.orphanRouting.spec.ts.
const h = vi.hoisted(() => ({
  context: {} as any,
  load: vi.fn(),
  maybeShowStalenessHint: vi.fn(async () => undefined),
  mountRoot: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      initializeContext: vi.fn(async () => undefined),
      getMacroData: vi.fn(async () => ({})),
      isLite: vi.fn(() => false),
      isDisplayMode: vi.fn(() => false),
      loadCustomContentWithOrphanRecovery: h.load,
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
vi.mock('@/model/SnapshotAttachment', () => ({ maybeBackfillSnapshot: vi.fn(async () => undefined) }));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryFullscreenViewerPaywall: vi.fn().mockResolvedValue(false), tryPageEditorPaywall: vi.fn().mockResolvedValue(false) }));
vi.mock('@/mount-root', () => ({ mountRoot: h.mountRoot }));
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
vi.mock('@/utils/stalenessHint/maybeShowStalenessHint', () => ({
  maybeShowStalenessHint: h.maybeShowStalenessHint,
}));

const BODY = { diagramType: 'mermaid', mermaidCode: 'sequenceDiagram\n  A->>B: hi' };
const CC = {
  id: 'cc-1',
  value: BODY,
  version: { number: 1, createdAt: '2026-12-09T07:35:00.198Z', authorId: 'acc-author' },
};

async function boot() {
  const { default: initialized } = await import('@/forgeIndex');
  await initialized;
  // The hint wiring is a fire-and-forget dynamic import; let it settle.
  await vi.waitFor(() => expect(h.load).toHaveBeenCalled());
  await new Promise((r) => setTimeout(r, 0));
}

describe('forgeIndex — staleness hint wiring on the inline page editor', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    h.context = {
      moduleKey: 'zenuml-sequence-macro-lite',
      cloudId: 'cloud-1',
      accountId: 'acc-author',
      extension: {
        type: 'macro',
        isEditing: true,
        content: { id: 'page-1', type: 'page', version: 8 },
        config: { customContentId: 'cc-1' },
      },
    };
    h.load.mockResolvedValue({ customContent: CC, directFetchStatus: 'ok' });
  });

  it('runs the hint decision on a cache miss', async () => {
    await boot();
    await vi.waitFor(() => expect(h.maybeShowStalenessHint).toHaveBeenCalledTimes(1));
    expect(h.maybeShowStalenessHint).toHaveBeenCalledWith(expect.objectContaining({
      context: h.context,
      macroType: 'mermaid',
      ccId: 'cc-1',
      ccLastModified: CC.version.createdAt,
      ccAuthorId: 'acc-author',
    }));
  });

  it('runs the hint decision on a content-cache hit', async () => {
    const { putCachedContent } = await import('@/utils/renderCache/contentCacheStore');
    putCachedContent('cc-1', JSON.stringify(BODY));
    await boot();
    // The cache hit rendered (no blocking fetch before mount) …
    expect(h.mountRoot).toHaveBeenCalled();
    // … and the hint decision still ran with the custom content's version info.
    await vi.waitFor(() => expect(h.maybeShowStalenessHint).toHaveBeenCalledTimes(1));
    expect(h.maybeShowStalenessHint).toHaveBeenCalledWith(expect.objectContaining({
      context: h.context,
      macroType: 'mermaid',
      ccId: 'cc-1',
      ccLastModified: CC.version.createdAt,
      ccAuthorId: 'acc-author',
    }));
  });

  it.each([['unchanged', BODY], ['changed', { ...BODY, mermaidCode: 'graph TD; A-->B' }]])(
    'shows the current authors and dates after a cache hit with %s content', async (_, value) => {
      const { putCachedContent } = await import('@/utils/renderCache/contentCacheStore');
      putCachedContent('cc-1', JSON.stringify(BODY), { customContentId: 'cc-1', createdByAccountId: 'acc-author' });
      h.load.mockResolvedValue({
        customContent: { ...CC, value, authorId: 'acc-author', version: { ...CC.version, number: 2, authorId: 'acc-2' } },
        directFetchStatus: 'ok',
      });
      await boot();
      const { default: store } = await import('@/model/store2');
      await vi.waitFor(() => expect(store.state.diagramAttribution).toMatchObject({
        createdByAccountId: 'acc-author', lastUpdatedByAccountId: 'acc-2', updatedAt: CC.version.createdAt,
      }));
    });
});
