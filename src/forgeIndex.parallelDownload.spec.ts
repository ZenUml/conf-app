import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// First view: the viewer shell and Mermaid used to download only after the
// content had arrived. Driven through the real forgeIndex boot (harness from
// forgeIndex.backupSourceGate.spec.ts).
const h = vi.hoisted(() => ({
  context: {} as any,
  load: vi.fn(),
  mountRoot: vi.fn(),
  writeBackup: vi.fn(async (_code: string, _type: string) => undefined),
  handlers: {} as Record<string, (...args: any[]) => unknown>,
  gate: Promise.resolve() as Promise<void>,
  loadMermaid: vi.fn(),
  portalRequested: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      initializeContext: vi.fn(async () => undefined),
      getMacroData: vi.fn(async () => ({})),
      isLite: vi.fn(() => false),
      isDisplayMode: vi.fn(() => true),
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
  maybeGateViewerRender: vi.fn(() => h.gate),
  awaitGateBlocking: vi.fn(async (gate: Promise<void> | null) => { await gate; }),
  getGateMode: vi.fn(() => 'load'),
}));
vi.mock('@/utils/orphanTelemetry', () => ({
  reportOrphanObserved: vi.fn(),
  reportOrphanMacroRepaired: vi.fn(),
}));
vi.mock('@/model/Attachment', () => ({ default: h.writeBackup }));
vi.mock('@/model/SnapshotAttachment', async importOriginal => ({
  ...await importOriginal<typeof import('@/model/SnapshotAttachment')>(),
  fetchSnapshot: vi.fn(async () => undefined),
  maybeBackfillSnapshot: vi.fn(async () => undefined),
}));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryFullscreenViewerPaywall: vi.fn().mockResolvedValue(false), tryPageEditorPaywall: vi.fn().mockResolvedValue(false) }));
vi.mock('@/mount-root', () => ({ mountRoot: h.mountRoot }));
vi.mock('@/utils/mermaid/loadMermaid', () => ({ loadMermaid: h.loadMermaid }));
vi.mock('@/components/Viewer/ForgeEmbedViewer.vue', () => ({ default: {} }));
vi.mock('@/forge-graph-viewer', () => ({ default: Promise.resolve() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({
  claimReveal: vi.fn(() => null),
  revealThisMacro: vi.fn(),
  followThisMacro: vi.fn(),
}));
vi.mock('@/EventBus', () => ({
  default: {
    $on: vi.fn((event: string, handler: (...args: any[]) => unknown) => { h.handlers[event] = handler; }),
    $off: vi.fn((event: string, handler: (...args: any[]) => unknown) => {
      if (h.handlers[event] === handler) delete h.handlers[event];
    }),
    $emit: vi.fn(),
  },
}));
vi.mock('@/utils/stalenessHint/maybeShowStalenessHint', () => ({
  maybeShowStalenessHint: vi.fn(async () => undefined),
}));

const customContent = (value: unknown) => ({
  id: 'cc-1',
  value,
  version: { number: 2, createdAt: '2026-12-10T10:00:00.000Z', authorId: 'acc-author' },
});
const MERMAID = { diagramType: 'mermaid', mermaidCode: 'graph TD\n  A --> B' };
const PLANTUML = { diagramType: 'plantuml', plantUmlCode: '@startuml\nA -> B\n@enduml' };
const settle = () => new Promise(resolve => setTimeout(resolve, 50));

async function boot() {
  const { default: initialized } = await import('@/forgeIndex');
  return { initialized };
}

describe('forgeIndex — what draws the diagram downloads beside its content', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    // Registered per test: a mock factory runs once, and it is the request signal.
    vi.doMock('@/components/DiagramPortal.vue', () => { h.portalRequested(); return { default: {} }; });
    localStorage.clear();
    h.handlers = {};
    h.gate = Promise.resolve();
    h.loadMermaid.mockResolvedValue({});
    vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    h.context = {
      moduleKey: 'zenuml-sequence-macro-lite',
      cloudId: 'cloud-1',
      accountId: 'acc-viewer',
      extension: {
        type: 'macro',
        content: { id: 'page-1', type: 'page', version: 8 },
        config: { customContentId: 'cc-1' },
      },
    };
  });

  afterEach(() => {
    window.dispatchEvent(new Event('pagehide'));
    vi.restoreAllMocks();
  });

  it('starts the viewer shell and Mermaid while the content is still loading', async () => {
    let finishContent!: (value: unknown) => void;
    h.load.mockReturnValue(new Promise(resolve => { finishContent = resolve; }));
    const { initialized } = await boot();
    await vi.waitFor(() => expect(h.load).toHaveBeenCalled(), { timeout: 10_000 });

    await vi.waitFor(() => expect(h.portalRequested).toHaveBeenCalled());
    await vi.waitFor(() => expect(h.loadMermaid).toHaveBeenCalled());
    expect(h.mountRoot).not.toHaveBeenCalled();

    finishContent({ customContent: customContent(MERMAID), directFetchStatus: 'ok' });
    await initialized;
    expect(h.mountRoot).toHaveBeenCalledTimes(1);
  });

  it('does not guess Mermaid once the content has arrived before the viewer shell', async () => {
    let finishShell!: () => void;
    const shell = new Promise<void>(resolve => { finishShell = resolve; });
    vi.doMock('@/components/DiagramPortal.vue', async () => { h.portalRequested(); await shell; return { default: {} }; });
    h.load.mockResolvedValue({ customContent: customContent(PLANTUML), directFetchStatus: 'ok' });
    const { initialized } = await boot();
    await vi.waitFor(() => expect(h.load).toHaveBeenCalled(), { timeout: 10_000 });
    await settle();
    finishShell();
    await initialized;
    expect(h.mountRoot).toHaveBeenCalledTimes(1);
    expect(h.loadMermaid).not.toHaveBeenCalled();
  });

  it('downloads nothing for an offscreen macro until its turn', async () => {
    let releaseGate!: () => void;
    h.gate = new Promise(resolve => { releaseGate = resolve; });
    h.load.mockResolvedValue({ customContent: customContent(MERMAID), directFetchStatus: 'ok' });
    const { initialized } = await boot();
    await settle();
    expect(h.portalRequested).not.toHaveBeenCalled();
    expect(h.loadMermaid).not.toHaveBeenCalled();

    releaseGate();
    await initialized;
    expect(h.portalRequested).toHaveBeenCalled();
  });

  it.each([
    ['Mermaid', MERMAID, 1],
    ['PlantUML', PLANTUML, 0],
  ])('downloads Mermaid for cached content only when it is Mermaid: %s', async (_name, body, calls) => {
    const { putCachedContent } = await import('@/utils/renderCache/contentCacheStore');
    putCachedContent('cc-1', JSON.stringify(body));
    h.load.mockResolvedValue({ customContent: customContent(body), directFetchStatus: 'ok' });
    const { initialized } = await boot();
    await initialized;
    expect(h.mountRoot).toHaveBeenCalledTimes(1);
    expect(h.loadMermaid).toHaveBeenCalledTimes(calls);
  });

  it('still mounts the diagram when the early Mermaid download fails', async () => {
    h.loadMermaid.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    let finishContent!: (value: unknown) => void;
    h.load.mockReturnValue(new Promise(resolve => { finishContent = resolve; }));
    const { initialized } = await boot();
    await vi.waitFor(() => expect(h.loadMermaid).toHaveBeenCalled(), { timeout: 10_000 });
    finishContent({ customContent: customContent(MERMAID), directFetchStatus: 'ok' });
    await initialized;
    expect(h.mountRoot).toHaveBeenCalledWith(expect.objectContaining(MERMAID), expect.anything(), expect.anything());
  });

  it('does not download the viewer or Mermaid early in the editor', async () => {
    const forgeGlobal = await import('@/model/globals/forgeGlobal');
    vi.mocked(forgeGlobal.isEditorMode).mockResolvedValue(true);
    h.load.mockReturnValue(new Promise(() => undefined));
    await boot();
    await vi.waitFor(() => expect(h.load).toHaveBeenCalled(), { timeout: 10_000 });
    await settle();
    expect(h.portalRequested).not.toHaveBeenCalled();
    expect(h.loadMermaid).not.toHaveBeenCalled();
  });
});
