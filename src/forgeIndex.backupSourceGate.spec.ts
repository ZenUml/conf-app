import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// View-time backup PNG × content-SWR cache hit, driven through the real
// forgeIndex boot (harness from forgeIndex.stalenessHint.spec.ts).
//
// A cache-hit render may show a doc older than Confluence holds (the editor
// modal primes the cache with the pre-edit doc; another user's save never
// touches this browser's cache). Its diagramLoaded must not back up that old
// source; the revalidate's re-mount of the fetched doc must back up the fetched
// source; a revalidate that fails must end the wait with no write.
const h = vi.hoisted(() => ({
  context: {} as any,
  load: vi.fn(),
  mountRoot: vi.fn(),
  writeBackup: vi.fn(async (_code: string, _type: string) => undefined),
  handlers: {} as Record<string, (...args: any[]) => unknown>,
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
  maybeGateViewerRender: vi.fn(async () => undefined),
  awaitGateBlocking: vi.fn(async () => undefined),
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
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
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

const OLD = { diagramType: 'mermaid', mermaidCode: 'graph TD\n  A --> B' };
const NEW = { diagramType: 'mermaid', mermaidCode: 'graph TD\n  A --> B\n  B --> C' };
// A body stored before `diagramType` existed: the viewer renders it as
// Sequence (legacyDiagramType.ts), so diagramLoaded carries its `code`.
const LEGACY = { code: 'Alice -> Bob: hello' };
const SKIPPED = 'Attachment skipped: the rendered source is not the fetched content.';

const customContent = (value: unknown) => ({
  id: 'cc-1',
  value,
  version: { number: 2, createdAt: '2026-12-10T10:00:00.000Z', authorId: 'acc-author' },
});

async function bootWithCache(cachedBody: unknown) {
  const { putCachedContent } = await import('@/utils/renderCache/contentCacheStore');
  putCachedContent('cc-1', JSON.stringify(cachedBody));
  const { default: initialized } = await import('@/forgeIndex');
  await initialized;
  await vi.waitFor(() => expect(h.load).toHaveBeenCalled());
}

// What a mounted viewer does once it has drawn a source.
const diagramLoaded = (code: string, type: string) => h.handlers.diagramLoaded?.(code, type);

function renderMermaidEmbed() {
  const element = document.createElement('div');
  element.className = 'screen-capture-content';
  document.body.appendChild(element);
  h.handlers.viewerContentReady?.({ element, macroType: 'mermaid', source: OLD.mermaidCode });
  diagramLoaded(OLD.mermaidCode, 'mermaid');
}

describe('forgeIndex — view-time backup on a content-cache hit', { timeout: 30_000 }, () => {
  let debug: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    h.mountRoot.mockReset();
    h.handlers = {};
    debug = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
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
    document.querySelectorAll('.screen-capture-content').forEach(node => node.remove());
    vi.useRealTimers();
    debug.mockRestore();
  });

  it('keeps the cached embed visible without backing it up after a failed authoritative read', async () => {
    h.context.moduleKey = 'zenuml-embed-macro-lite';
    let finishRead!: (value: unknown) => void;
    h.load.mockReturnValue(new Promise(resolve => { finishRead = resolve; }));
    await bootWithCache(OLD);
    expect(h.mountRoot).toHaveBeenCalledWith(expect.objectContaining(OLD), expect.anything(), undefined);
    vi.useFakeTimers();

    renderMermaidEmbed();
    finishRead({ directFetchStatus: 'other_error', httpStatus: 503 });
    await vi.advanceTimersByTimeAsync(1501);
    expect(h.mountRoot).toHaveBeenCalledTimes(1);
    expect(h.writeBackup).not.toHaveBeenCalled();
  });

  it('backs up a healthy cached embed exactly once, after successful revalidation', async () => {
    h.context.moduleKey = 'zenuml-embed-macro-lite';
    let finishRead!: (value: unknown) => void;
    h.load.mockReturnValue(new Promise(resolve => { finishRead = resolve; }));
    await bootWithCache(OLD);
    vi.useFakeTimers();

    renderMermaidEmbed();
    expect(h.writeBackup).not.toHaveBeenCalled();
    finishRead({ customContent: customContent(OLD), directFetchStatus: 'ok' });
    await vi.advanceTimersByTimeAsync(1501);
    expect(h.writeBackup.mock.calls).toEqual([[OLD.mermaidCode, 'mermaid']]);
  });

  it('backs up the fetched source, not the older cached one', async () => {
    h.load.mockResolvedValue({ customContent: customContent(NEW), directFetchStatus: 'ok' });
    await bootWithCache(OLD);
    // The cached render reports first, the revalidate re-mount second.
    diagramLoaded(OLD.mermaidCode, 'mermaid');
    diagramLoaded(NEW.mermaidCode, 'mermaid');
    await vi.waitFor(() => expect(h.writeBackup).toHaveBeenCalledWith(NEW.mermaidCode, 'mermaid'), { timeout: 5_000 });
    await vi.waitFor(() => expect(debug).toHaveBeenCalledWith(SKIPPED), { timeout: 5_000 });
    expect(h.writeBackup).toHaveBeenCalledTimes(1);
  });

  it('still backfills an unchanged cache hit of a body stored without diagramType', async () => {
    h.load.mockResolvedValue({ customContent: customContent(LEGACY), directFetchStatus: 'ok' });
    await bootWithCache(LEGACY);
    diagramLoaded(LEGACY.code, 'sequence');
    await vi.waitFor(() => expect(h.writeBackup).toHaveBeenCalledWith(LEGACY.code, 'sequence'), { timeout: 5_000 });
    expect(debug).not.toHaveBeenCalledWith(SKIPPED);
  });

  it('ends the wait without a write when the revalidate fails', async () => {
    h.load.mockRejectedValue(new Error('network'));
    await bootWithCache(OLD);
    diagramLoaded(OLD.mermaidCode, 'mermaid');
    await vi.waitFor(() => expect(debug).toHaveBeenCalledWith(SKIPPED), { timeout: 5_000 });
    expect(h.writeBackup).not.toHaveBeenCalled();
  });

  it('ends the wait without a write when the content is unreadable', async () => {
    h.load.mockResolvedValue({ customContent: undefined, directFetchStatus: 'not_found' });
    await bootWithCache(OLD);
    diagramLoaded(OLD.mermaidCode, 'mermaid');
    await vi.waitFor(() => expect(debug).toHaveBeenCalledWith(SKIPPED), { timeout: 5_000 });
    expect(h.writeBackup).not.toHaveBeenCalled();
  });
});
