import { beforeEach, describe, expect, it, vi } from 'vitest';

// Owner decision 2026-12-10 (Figma Conf App 01.05): when the editor opens an
// existing macro and its saved diagram cannot be loaded, it must not hold an
// empty diagram that Publish can save over the macro. One path for every
// cause: not found, no permission, server error, network error.
// Conf App division decision: the Graph editor follows the same rule; its
// confirmed-404 "open as a new diagram and repoint the macro" path is removed.

const h = vi.hoisted(() => ({
  loadCustomContentWithOrphanRecovery: vi.fn(),
  mountRoot: vi.fn(),
  config: {} as Record<string, unknown>,
  trackEvent: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      loadCustomContentWithOrphanRecovery: h.loadCustomContentWithOrphanRecovery,
      request: vi.fn(async () => ({ results: [] })),
      getMacroContentTypes: vi.fn(() => ['ac:x:zenuml-content-graph']),
      getContentPropertyV2: vi.fn(async () => ({ status: 'not_found' })),
      findLegacyCustomContentByUuid: vi.fn(async () => undefined),
    },
  },
}));
vi.mock('@/model/globals/forgeGlobal', () => {
  const ctx = { moduleKey: 'zenuml-graph-macro-lite', cloudId: 'cloud-1', accountId: 'acc-author', extension: { type: 'confluence:macro', content: { id: '100' }, get config() { return h.config; }, macro: {} } };
  return {
    default: { forgeContext: ctx },
    getContext: vi.fn(async () => ctx),
    getView: vi.fn(async () => ({ close: vi.fn(), submit: vi.fn() })),
    isInserting: vi.fn(async () => false),
    isConfiguring: vi.fn(async () => false),
  };
});
vi.mock('@/utils/window', async (orig) => ({ ...(await orig<any>()), trackEvent: h.trackEvent }));
vi.mock('@/mount-root', () => ({ mountRoot: h.mountRoot }));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryPageEditorPaywall: vi.fn(async () => false) }));
vi.mock('@/components/DrawIoExtension/ForgeGraphEditor.vue', () => ({ default: {} }));
vi.mock('@/utils/restoreDraftBanner', () => ({ installRestoreDraftBanner: vi.fn() }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn(), trackBeforeCommit: vi.fn(async () => undefined) }));
vi.mock('@/utils/orphanTelemetry', () => ({ reportOrphanObserved: vi.fn(), reportOrphanMacroRepaired: vi.fn() }));
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $off: vi.fn(), $emit: vi.fn() } }));
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isLocalFirstSyncEnabled: vi.fn(async () => true) }));

async function openEditor() {
  const mod = await import('@/forge-graph-editor');
  await mod.default;
  expect(h.mountRoot).toHaveBeenCalledTimes(1);
  return h.mountRoot.mock.calls[0][0];
}

async function publish(doc: any) {
  const { saveToPlatform } = await import('@/model/ContentProvider/Persistence');
  const apWrapper = {
    saveCustomContentV2: vi.fn(async () => ({ id: 'new-cc' })),
    createCustomContentV2: vi.fn(async () => ({ id: 'new-cc' })),
  };
  const result = await saveToPlatform(doc, apWrapper as any).then(() => 'saved' as const, (e: Error) => e.name);
  return { result, apWrapper };
}

describe('Graph editor: an existing macro whose saved diagram cannot be loaded', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    (window as any).diagram = undefined;
    h.config = { customContentId: 'cc-on-another-page' };
  });

  it.each([
    { kind: 'not found (404)', loaded: { directFetchStatus: 'not_found', directFetchHttpStatus: 404, directFetchErrorCode: 'NOT_FOUND', directFetchErrorClass: 'structured' } },
    { kind: 'no permission (403)', loaded: { directFetchStatus: 'other_error', directFetchHttpStatus: 403, directFetchErrorClass: 'structured' } },
    { kind: 'server error (500)', loaded: { directFetchStatus: 'other_error', directFetchHttpStatus: 500, directFetchErrorClass: 'structured' } },
    { kind: 'network error', loaded: { directFetchStatus: 'other_error', directFetchErrorClass: 'thrown', directFetchErrorName: 'TypeError', directFetchErrorMessage: 'Failed to fetch' } },
  ])('marks the editor doc as not loaded and refuses to publish it after $kind', async ({ loaded }) => {
    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: undefined,
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
      ...loaded,
    });

    const doc = await openEditor();
    expect(doc.loadError).toBeTruthy();
    expect(doc.isNew).not.toBe(true);
    const { result, apWrapper } = await publish(doc);
    expect(result).not.toBe('saved');
    expect(apWrapper.createCustomContentV2).not.toHaveBeenCalled();
    expect(apWrapper.saveCustomContentV2).not.toHaveBeenCalled();
  });

  // Review F2 (mutant M10): a publish that reaches saveGraphAndExit in the
  // failed state stops at the refused save. It records no save failure,
  // keeps no local copy, and never commits or closes the macro.
  it('a publish of the failed doc stops quietly: no save_failed, no submit, no local copy', async () => {
    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: undefined,
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
      directFetchStatus: 'other_error', directFetchHttpStatus: 500, directFetchErrorClass: 'structured',
    });
    await openEditor();
    const props = h.mountRoot.mock.calls[0][2];
    const { getView } = await import('@/model/globals/forgeGlobal');
    const view = { close: vi.fn(), submit: vi.fn() };
    vi.mocked(getView).mockResolvedValue(view as any);
    const keysBefore = Object.keys(localStorage);

    await expect(props.saveGraphAndExit({ graphXml: '<mxfile/>' })).resolves.toBe(false);

    expect(h.trackEvent.mock.calls.map((c) => c[0])).not.toContain('save_failed');
    expect(view.submit).not.toHaveBeenCalled();
    expect(view.close).not.toHaveBeenCalled();
    expect(Object.keys(localStorage)).toEqual(keysBefore);
  });

  // Review F7: the author's unsynced local copy is not offered while the saved
  // diagram did not load (the editor cannot publish it), and it is still kept,
  // so a successful Try again opens on it.
  it('keeps an unsynced local copy through a failed open and opens on it after a successful Try again', async () => {
    const { writeLocalCopySync } = await import('@/model/sync/localCopy');
    writeLocalCopySync('cloud-1', {
      v: 1, operation: 'update', contentId: 'cc-on-another-page', baseVersion: 3, accountId: 'acc-author', macroType: 'graph',
      title: 'Mine', body: { graphXml: '<mxfile>mine</mxfile>', diagramType: 'graph' }, keptAt: 1, attemptCount: 0, state: 'not_synced',
    } as any);
    const storedBefore = Object.keys(localStorage).sort();

    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: undefined,
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
      directFetchStatus: 'other_error', directFetchHttpStatus: 500, directFetchErrorClass: 'structured',
    });
    const failed = await openEditor();
    expect(failed.loadError).toBeTruthy();
    expect(failed.graphXml).not.toBe('<mxfile>mine</mxfile>');
    // Not offered either: no restore-banner draft was written beside the copy.
    expect(Object.keys(localStorage).sort()).toEqual(storedBefore);

    // Try again reloads the editor; this time Confluence answers.
    vi.resetModules();
    h.mountRoot.mockClear();
    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: { id: 'cc-on-another-page', version: { number: 3 }, value: { id: 'cc-on-another-page', title: 'Saved', graphXml: '<mxfile>saved</mxfile>', diagramType: 'graph' } },
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
    });
    const reopened = await openEditor();
    expect(reopened.loadError).toBeUndefined();
    expect(reopened.graphXml).toBe('<mxfile>mine</mxfile>');
    expect(reopened.title).toBe('Mine');
  });

  it('control: a new macro (no saved diagram) opens empty and creates its diagram on publish', async () => {
    h.config = {};
    const doc = await openEditor();
    expect(doc.loadError).toBeUndefined();
    const { apWrapper } = await publish(doc);
    expect(apWrapper.createCustomContentV2).toHaveBeenCalledTimes(1);
  });
});
