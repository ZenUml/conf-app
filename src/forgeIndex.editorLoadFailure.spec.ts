import { beforeEach, describe, expect, it, vi } from 'vitest';

// When the editor opens an existing macro and its saved diagram cannot be
// loaded (no recovery finds it), the editor must not hold an empty diagram
// that Publish can save over the macro. Every load failure kind takes the
// same path: not found, no permission, server error and network error.
// Design: Figma Conf App 01.05 (node 854:1190).

const h = vi.hoisted(() => ({
  context: {} as any,
  loadCustomContentWithOrphanRecovery: vi.fn(),
  getContentPropertyV2: vi.fn(),
  mountRoot: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      initializeContext: vi.fn(async () => undefined),
      getMacroData: vi.fn(async () => ({})),
      isLite: vi.fn(() => false),
      isDisplayMode: vi.fn(() => false),
      loadCustomContentWithOrphanRecovery: h.loadCustomContentWithOrphanRecovery,
      findLegacyCustomContentByUuid: vi.fn(async () => undefined),
      getContentPropertyV2: h.getContentPropertyV2,
    },
  },
}));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { localId: 'macro-1' } },
  getContext: vi.fn(async () => h.context),
  isEditorMode: vi.fn(async () => true),
  isFullscreenMode: vi.fn(async () => false),
  isExportEntry: vi.fn(async () => false),
  isInserting: vi.fn(async () => false),
  isConfiguring: vi.fn(async () => false),
  getView: vi.fn(async () => ({ close: vi.fn() })),
  openModal: vi.fn(),
  openUrl: vi.fn(),
}));
vi.mock('@/model/SnapshotAttachment', () => ({
  fetchSnapshot: vi.fn(async () => null),
  snapshotToDiagram: vi.fn(),
  maybeBackfillSnapshot: vi.fn(async () => undefined),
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

async function openEditor() {
  const { default: initialized } = await import('@/forgeIndex');
  await initialized;
  expect(h.mountRoot).toHaveBeenCalledTimes(1);
  return h.mountRoot.mock.calls[0][0];
}

async function publish(doc: any) {
  const { saveToPlatform } = await import('@/model/ContentProvider/Persistence');
  const apWrapper = {
    saveCustomContentV2: vi.fn(async () => ({ id: 'new-cc' })),
    createCustomContentV2: vi.fn(async () => ({ id: 'new-cc' })),
  };
  const result = await saveToPlatform(doc, apWrapper as any).then(
    () => 'saved' as const,
    (e: Error) => e.name,
  );
  return { result, apWrapper };
}

describe('editor: an existing macro whose saved diagram cannot be loaded', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    h.getContentPropertyV2.mockResolvedValue({ status: 'not_found' });
    h.context = {
      moduleKey: 'zenuml-sequence-macro-lite',
      extension: {
        type: 'confluence:macro',
        content: { id: 'page-copy' },
        config: { customContentId: 'cc-on-another-page' },
      },
    };
  });

  it.each([
    { kind: 'not found (404)', loaded: { directFetchStatus: 'not_found', directFetchHttpStatus: 404, directFetchErrorCode: 'NOT_FOUND', directFetchErrorClass: 'structured' } },
    { kind: 'no permission (403)', loaded: { directFetchStatus: 'other_error', directFetchHttpStatus: 403, directFetchErrorClass: 'structured' } },
    { kind: 'server error (500)', loaded: { directFetchStatus: 'other_error', directFetchHttpStatus: 500, directFetchErrorClass: 'structured' } },
    { kind: 'network error', loaded: { directFetchStatus: 'other_error', directFetchErrorClass: 'thrown', directFetchErrorName: 'TypeError', directFetchErrorMessage: 'Failed to fetch' } },
  ])('refuses to publish the empty diagram after $kind', async ({ loaded }) => {
    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: undefined,
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
      ...loaded,
    });

    const doc = await openEditor();
    const { result, apWrapper } = await publish(doc);

    expect(result).not.toBe('saved');
    expect(apWrapper.createCustomContentV2).not.toHaveBeenCalled();
    expect(apWrapper.saveCustomContentV2).not.toHaveBeenCalled();
  });

  it('also when the legacy content-property read fails too (macro with a uuid)', async () => {
    h.context.extension.config = { customContentId: 'cc-on-another-page', uuid: 'u-1' };
    h.getContentPropertyV2.mockResolvedValue({ status: 'forbidden' });
    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: undefined,
      probeResult: undefined,
      directFetchStatus: 'other_error',
      directFetchHttpStatus: 403,
      directFetchErrorClass: 'structured',
    });

    const doc = await openEditor();

    expect(doc.loadError).toBeTruthy();
    const { result, apWrapper } = await publish(doc);
    expect(result).not.toBe('saved');
    expect(apWrapper.createCustomContentV2).not.toHaveBeenCalled();
  });

  // Review F7: the author's unsynced local copy is not offered while the saved
  // diagram did not load (the editor cannot publish it), and it is still kept,
  // so a successful Try again opens on it.
  it('keeps an unsynced local copy through a failed open and opens on it after a successful Try again', async () => {
    h.context = { ...h.context, cloudId: 'cloud-1', accountId: 'acc-author' };
    const { writeLocalCopySync } = await import('@/model/sync/localCopy');
    writeLocalCopySync('cloud-1', {
      v: 1, operation: 'update', contentId: 'cc-on-another-page', baseVersion: 3, accountId: 'acc-author', macroType: 'sequence',
      title: 'Mine', body: { code: 'A->B: mine', diagramType: 'sequence' }, keptAt: 1, attemptCount: 0, state: 'not_synced',
    } as any);
    // The session-replay flag answers kept for the day (zenuml.flagsOfDay, #1575)
    // are written by analytics init, not by the editor's draft handling.
    const storedKeys = () => Object.keys(localStorage).filter(k => !k.startsWith('zenuml.flagsOfDay:')).sort();
    const storedBefore = storedKeys();
    // The local copy itself, by value: the key list alone would not notice a
    // rewrite that dropped the author's text.
    const copyEntries = () => Object.keys(localStorage).filter(k => localStorage.getItem(k)?.includes('A->B: mine'))
      .sort().map(k => [k, localStorage.getItem(k)]);
    const copyBefore = copyEntries();
    expect(copyBefore).toHaveLength(1);

    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: undefined,
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
      directFetchStatus: 'other_error', directFetchHttpStatus: 500, directFetchErrorClass: 'structured',
    });
    const failed = await openEditor();
    expect(failed.loadError).toBeTruthy();
    expect(failed.code).not.toBe('A->B: mine');
    // Not offered either: no restore-banner draft was written beside the copy.
    expect(storedKeys()).toEqual(storedBefore);
    expect(copyEntries()).toEqual(copyBefore);

    // Try again reloads the editor; this time Confluence answers.
    vi.resetModules();
    h.mountRoot.mockClear();
    h.loadCustomContentWithOrphanRecovery.mockResolvedValue({
      customContent: { id: 'cc-on-another-page', version: { number: 3 }, value: { id: 'cc-on-another-page', title: 'Saved', code: 'A->B: saved', diagramType: 'sequence', source: 'custom-content' } },
      probeResult: { recoverable: false, candidateCount: 0, pageChildrenTotal: 0 },
    });
    const reopened = await openEditor();
    expect(reopened.loadError).toBeUndefined();
    expect(reopened.code).toBe('A->B: mine');
    expect(reopened.title).toBe('Mine');
  });

  it('control: a new macro (no saved diagram) still creates its diagram on publish', async () => {
    h.context.extension.config = {};
    const doc = await openEditor();
    const { apWrapper } = await publish(doc);
    expect(apWrapper.createCustomContentV2).toHaveBeenCalledTimes(1);
  });
});
