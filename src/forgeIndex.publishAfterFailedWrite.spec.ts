import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ADR-0013 5.1, release 3: when the content write fails after the silent
// retries, Publish still takes effect. Order: local copy written and read
// back -> view.submit (draftKey, no content id) -> nothing after. Only a
// local copy that cannot be kept stops the commit (P3). E1 (proven missing
// permission) commits with state Failed (review item 9). A permanent refusal
// (4xx, review item 5) and E2 (legacy load blocked) keep the editor open.
// Behind local-first-sync-enabled (review B2): off = release 2. Harness from
// forgeIndex.publishDraftCommit.spec.ts.
const h = vi.hoisted(() => ({
  saveToPlatform: vi.fn(),
  toast: vi.fn(),
  createAttachment: vi.fn(),
  trackAnalyticsEvent: vi.fn(),
  trackBeforeCommit: vi.fn(async (_event?: string, _props?: unknown): Promise<void> => undefined),
  isInserting: vi.fn(),
  isConfiguring: vi.fn(),
  view: { close: vi.fn(), submit: vi.fn() },
  flagOn: true,
  config: {} as Record<string, string>,
  request: vi.fn(async () => ({ results: [] })),
}));
vi.mock('@/apis/aiTitleFeatureFlag', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/apis/aiTitleFeatureFlag')>()),
  isLocalFirstSyncEnabled: vi.fn(async () => h.flagOn),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      initializeContext: vi.fn(async () => undefined),
      getMacroData: vi.fn(async () => ({})),
      isLite: vi.fn(() => false),
      isDisplayMode: vi.fn(() => true),
      loadCustomContentWithOrphanRecovery: vi.fn(),
      request: h.request,
      getMacroContentTypes: vi.fn(() => ['ac:x:zenuml-content-sequence']),
    },
  },
}));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: { localId: 'macro-1', cloudId: 'cloud-1', accountId: 'acc-author', moduleKey: 'zenuml-sequence-macro-lite' } },
  getContext: vi.fn(async () => ({
    moduleKey: 'zenuml-graph-macro-lite',
    cloudId: 'cloud-1',
    accountId: 'acc-author',
    extension: { type: 'confluence:macro', content: { id: '100' }, config: h.config },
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
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: h.trackAnalyticsEvent, trackBeforeCommit: h.trackBeforeCommit }));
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
vi.mock('@/mount-root', () => ({ mountRoot: vi.fn() }));
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
vi.mock('@/forge-graph-viewer', () => ({ default: Promise.resolve() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({
  claimReveal: vi.fn(() => null),
  revealThisMacro: vi.fn(),
  followThisMacro: vi.fn(),
}));
vi.mock('@/utils/toast', () => ({ toast: h.toast }));
vi.mock('@/model/saveFailureDiagnosis', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/model/saveFailureDiagnosis')>()),
  // No real pauses in tests.
  saveWithTransientRetry: (save: () => Promise<unknown>) => save(),
  diagnoseSaveFailure: vi.fn(async (error: any) => {
    if (error?.permissionGap) error.saveFailureDiagnosis = { probe_status: 'ok', can_create_cc_type: false };
    return error?.permissionGap ? 'Failed to save: you don\'t have the "Add attachments" permission' : 'Failed to save. Please try again.';
  }),
}));
vi.mock('@/EventBus', () => ({
  default: { $on: vi.fn(), $emit: vi.fn() },
}));

// Import forgeIndex fresh and return its registered Publish handler.
async function loadSaveHandler(): Promise<() => Promise<void>> {
  const { default: initialized } = await import('@/forgeIndex');
  await initialized;
  const { default: EventBus } = await import('@/EventBus');
  const call = vi.mocked(EventBus.$on).mock.calls.find(([name]) => name === 'save');
  if (!call) throw new Error("forgeIndex did not register a 'save' handler");
  return call[1] as () => Promise<void>;
}

const emitted = async () => {
  const { default: EventBus } = await import('@/EventBus');
  return vi.mocked(EventBus.$emit).mock.calls.map(([name]) => name);
};

const KEY = 'abcdef0123456789abcd';
const localCopyKeys = () => Object.keys(localStorage).filter((k) => k.startsWith('zenuml.sync.'));

describe('forgeIndex Publish after a failed content write (ADR-0013 5.1)', { timeout: 30_000 }, () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    sessionStorage.clear();
    h.flagOn = true;
    h.config = {};
    h.request.mockResolvedValue({ results: [] });
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404, errorShape: 'bare_not_found' }));
    h.isInserting.mockResolvedValue(true);
    h.isConfiguring.mockResolvedValue(false);
    h.view.submit.mockResolvedValue(undefined);
    h.view.close.mockResolvedValue(undefined);
    const { default: store } = await import('@/model/store2');
    store.state.diagram.diagramType = 'sequence' as any;
    store.state.diagram.id = '';
    (store.state.diagram as any).source = undefined;
    (store.state.diagram as any).code = 'A->B: order';
    (store.state.diagram as any).title = 'Checkout';
    (store.state.diagram as any).draftKey = KEY;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the local copy, then commits a flagged macro (draftKey, no id, no uuid) and closes', async () => {
    let copyAtSubmit: string[] = [];
    h.view.submit.mockImplementation(async () => { copyAtSubmit = localCopyKeys(); });
    const save = await loadSaveHandler();
    await save();

    expect(h.view.submit).toHaveBeenCalledTimes(1);
    const config = h.view.submit.mock.calls[0][0].config;
    expect(config.draftKey).toBe(KEY);
    expect(config.customContentId).toBeUndefined();
    expect(config.uuid).toBeUndefined();
    expect(copyAtSubmit).toEqual([`zenuml.sync.cloud-1.dk:${KEY}`]);
    const copy = JSON.parse(localStorage.getItem(`zenuml.sync.cloud-1.dk:${KEY}`)!);
    expect(copy).toMatchObject({ operation: 'create', accountId: 'acc-author', pageId: '100', state: 'not_synced' });
    expect(copy.body).toMatchObject({ code: 'A->B: order', draftKey: KEY });
    expect(h.toast).not.toHaveBeenCalled();
    const names = await emitted();
    expect(names).toContain('publish-committing');
    expect(names).not.toContain('save-error');
    expect(names).not.toContain('save-failed-transient');
    expect(h.trackBeforeCommit).toHaveBeenCalledWith('diagram_sync_deferred', expect.objectContaining({ operation_mode: 'create', sync_state: 'not_synced' }));
  });

  it('does not commit and interrupts when the local copy cannot be kept (P3)', async () => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith('zenuml.sync.')) throw new DOMException('quota');
      return original.call(this, k, v);
    };
    try {
      const save = await loadSaveHandler();
      await save();
    } finally {
      Storage.prototype.setItem = original;
    }
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.view.close).not.toHaveBeenCalled();
    // Figma 03.09 P3a (owner 2026-12-06): the editor shows the persistent
    // notice, not a timed toast.
    expect(h.toast).not.toHaveBeenCalled();
    const names = await emitted();
    expect(names).toContain('save-error');
    expect(names).toContain('local-copy-failed');
  });

  it('E1 (proven missing permission) commits and closes with state Failed (ADR 5.1, review item 9)', async () => {
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404, errorShape: 'bare_not_found', permissionGap: true }));
    const save = await loadSaveHandler();
    await save();
    expect(h.view.submit).toHaveBeenCalledTimes(1);
    expect(h.view.submit.mock.calls[0][0].config.draftKey).toBe(KEY);
    expect(JSON.parse(localStorage.getItem(`zenuml.sync.cloud-1.dk:${KEY}`)!)).toMatchObject({ state: 'failed', failure: 'no_create_permission' });
    expect(h.toast).not.toHaveBeenCalled();
  });

  it.each([400, 413, 422])('a permanent %s is refused (E2): editor open, refused notice, nothing committed (review item 5)', async (status) => {
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Bad'), { status }));
    const save = await loadSaveHandler();
    await save();
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.view.close).not.toHaveBeenCalled();
    // Figma 03.09 R1 (owner 2026-12-06): its own notice, not the neutral line.
    const names = await emitted();
    expect(names).toContain('save-refused');
    expect(names).not.toContain('save-failed-transient');
    expect(localCopyKeys()).toEqual([]);
  });

  it.each([true, false])('no page edit permission (local-first %s): editor open, plain message, nothing kept or committed', async (flagOn) => {
    h.flagOn = flagOn;
    const { NoPageEditPermissionError, NO_PAGE_EDIT_PERMISSION_MESSAGE } = await import('@/features/titleDraft/canEdit');
    h.saveToPlatform.mockRejectedValue(new NoPageEditPermissionError());
    const { default: store } = await import('@/model/store2');
    store.state.diagram.id = '555';
    (store.state.diagram as any).source = 'custom-content';
    h.isInserting.mockResolvedValue(false);
    const save = await loadSaveHandler();
    await save();
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.view.close).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ message: NO_PAGE_EDIT_PERMISSION_MESSAGE }));
    const names = await emitted();
    expect(names).toContain('save-error');
    expect(names).not.toContain('save-refused');
    expect(names).not.toContain('save-failed-transient');
    expect(names).not.toContain('publish-committing');
    expect(localCopyKeys()).toEqual([]);
  });

  it('with the flag OFF behaves as release 2: no commit, no local copy (review B2)', async () => {
    h.flagOn = false;
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Server'), { status: 503 }));
    const save = await loadSaveHandler();
    await save();
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.view.close).not.toHaveBeenCalled();
    expect(localCopyKeys()).toEqual([]);
    expect(h.toast).toHaveBeenCalled();
  });

  // Flag OFF = release 2 exactly (division decision 2026-12-05).
  it('flag OFF: a transient give-up shows the neutral line without a save probe', async () => {
    h.flagOn = false;
    const { TRANSIENT_GIVE_UP_KEY, diagnoseSaveFailure } = await import('@/model/saveFailureDiagnosis');
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404, [TRANSIENT_GIVE_UP_KEY]: true }));
    const save = await loadSaveHandler();
    await save();
    expect(diagnoseSaveFailure).not.toHaveBeenCalled();
    expect(await emitted()).toContain('save-failed-transient');
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('flag OFF: the byline editor shows the diagnosed toast, as in release 2', async () => {
    h.flagOn = false;
    const { default: forgeGlobal } = await import('@/model/globals/forgeGlobal');
    const prev = (forgeGlobal as any).forgeContext.moduleKey;
    (forgeGlobal as any).forgeContext.moduleKey = 'zenuml-byline-diagrams';
    try {
      h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Server'), { status: 503 }));
      const save = await loadSaveHandler();
      await save();
      expect(h.toast).toHaveBeenCalled();
      expect(await emitted()).not.toContain('save-failed-transient');
    } finally {
      (forgeGlobal as any).forgeContext.moduleKey = prev;
    }
  });

  it('nothing runs after view.submit', async () => {
    let after = 0;
    h.view.submit.mockImplementation(async () => {
      const { default: EventBus } = await import('@/EventBus');
      const before = vi.mocked(EventBus.$emit).mock.calls.length + h.trackAnalyticsEvent.mock.calls.length + h.trackBeforeCommit.mock.calls.length;
      await Promise.resolve();
      after = before;
    });
    const save = await loadSaveHandler();
    await save();
    await new Promise((r) => setTimeout(r, 0));
    const { default: EventBus } = await import('@/EventBus');
    expect(vi.mocked(EventBus.$emit).mock.calls.length + h.trackAnalyticsEvent.mock.calls.length + h.trackBeforeCommit.mock.calls.length).toBe(after);
  });

  it('a failed edit of an existing diagram keeps a copy keyed by content id with its base version, then closes', async () => {
    const { default: store } = await import('@/model/store2');
    store.state.diagram.id = '42';
    (store.state.diagram as any).source = 'custom-content';
    h.isInserting.mockResolvedValue(false);
    h.isConfiguring.mockResolvedValue(false);
    const { rememberLoadedCustomContentVersion } = await import('@/features/feedback/loadedCustomContentVersion');
    rememberLoadedCustomContentVersion('42', 7);
    const save = await loadSaveHandler();
    await save();
    expect(h.view.close).toHaveBeenCalledTimes(1);
    expect(h.view.submit).not.toHaveBeenCalled();
    const copy = JSON.parse(localStorage.getItem('zenuml.sync.cloud-1.cc:42')!);
    expect(copy).toMatchObject({ operation: 'update', contentId: '42', baseVersion: 7 });
  });

  // The editor iframe is gone once view.submit / view.close runs. On full-stg
  // 2026-12-09 (build ci-5f1d1b0, flag forced on) a forced create failure
  // closed the editor about 1 s after Publish: save_failed left in the pagehide
  // flush, macro_authoring_ended (had_input: true) by beacon, and no request
  // carried macro_save_failed. It was still being enriched when the iframe died.
  async function startCodeEditorSession(operationMode: 'create' | 'edit') {
    const { startEditorMutationSession } = await import('@/utils/analytics/editorMutationTelemetry');
    startEditorMutationSession({
      initialCode: 'A->B: order',
      macroType: 'sequence',
      operationMode,
      customContentId: operationMode === 'edit' ? '42' : undefined,
      journeyId: null,
      sessionId: 'session-1',
      openedAt: 0,
    });
  }

  function holdMacroSaveFailed() {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const order: string[] = [];
    h.trackBeforeCommit.mockImplementation(async (event?: string): Promise<void> => {
      if (event !== 'macro_save_failed') return;
      await held;
      order.push('macro_save_failed');
    });
    const commit = async () => { order.push('commit'); };
    h.view.submit.mockImplementation(commit);
    h.view.close.mockImplementation(commit);
    return { release, order };
  }

  it('hands macro_save_failed off before view.submit on a failed create', async () => {
    const held = holdMacroSaveFailed();
    const save = await loadSaveHandler();
    await startCodeEditorSession('create');
    const saving = save();
    await vi.waitFor(() => expect(h.trackBeforeCommit).toHaveBeenCalledWith('macro_save_failed', expect.objectContaining({ operation_mode: 'create', failure_reason: 'http_404' })));
    held.release();
    await saving;
    expect(held.order).toEqual(['macro_save_failed', 'commit']);
    expect(h.trackAnalyticsEvent).not.toHaveBeenCalledWith('macro_save_failed', expect.anything());
  });

  it('hands macro_save_failed off before view.close on a failed edit', async () => {
    const { default: store } = await import('@/model/store2');
    store.state.diagram.id = '42';
    (store.state.diagram as any).source = 'custom-content';
    h.isInserting.mockResolvedValue(false);
    const held = holdMacroSaveFailed();
    const save = await loadSaveHandler();
    await startCodeEditorSession('edit');
    const saving = save();
    await vi.waitFor(() => expect(h.trackBeforeCommit).toHaveBeenCalledWith('macro_save_failed', expect.objectContaining({ operation_mode: 'edit' })));
    held.release();
    await saving;
    expect(held.order).toEqual(['macro_save_failed', 'commit']);
  });

  it('does not replace the config of a copied macro with a flagged one: stays open, neutral line', async () => {
    const { default: store } = await import('@/model/store2');
    store.state.diagram.id = '7';
    (store.state.diagram as any).source = 'custom-content';
    (store.state.diagram as any).isCopy = true;
    const save = await loadSaveHandler();
    await save();
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.view.close).not.toHaveBeenCalled();
    const names = await emitted();
    expect(names).toContain('save-failed-transient');
    expect(localCopyKeys()).toEqual([]);
    (store.state.diagram as any).isCopy = false;
  });

  it('publishes the text captured before the first asynchronous check even if the editor changes', async () => {
    h.saveToPlatform.mockResolvedValue('42');
    const { default: store } = await import('@/model/store2');
    const save = await loadSaveHandler();
    const pending = save();
    store.state.diagram.code = 'B->C: arrived later';
    store.state.diagram.title = 'Later edit';
    await pending;
    expect(h.saveToPlatform).toHaveBeenCalledWith(expect.objectContaining({ code: 'A->B: order', title: 'Checkout' }));
    expect(store.state.diagram.code).toBe('B->C: arrived later');
    await vi.waitFor(() => expect(h.view.submit).toHaveBeenCalled());
  });

  // Review (B2, "flag off = release 2"): a new macro gets no draftKey with the
  // flag off; with the flag on the create carries one in body and config.
  it.each([[false, false], [true, true]])('successful create, flag %s: draftKey written = %s', async (flag, written) => {
    h.flagOn = flag as boolean;
    h.saveToPlatform.mockImplementation(async (d: any) => { (h as any).savedBody = { ...d }; return '42'; });
    const { default: store } = await import('@/model/store2');
    (store.state.diagram as any).draftKey = undefined;
    h.view.submit.mockResolvedValue(undefined);
    const save = await loadSaveHandler();
    await save();
    await new Promise((r) => setTimeout(r, 0));
    const config = h.view.submit.mock.calls[0]?.[0]?.config ?? {};
    expect(!!config.draftKey).toBe(written);
    expect(!!(h as any).savedBody?.draftKey).toBe(written);
  });

  // A bound macro whose config already carries a draftKey keeps it on a
  // writeback with the flag OFF (only new macros go without one).
  it('flag OFF, bound macro with a draftKey: the writeback keeps the draftKey', async () => {
    h.flagOn = false;
    h.config = { customContentId: '7', draftKey: KEY };
    h.saveToPlatform.mockResolvedValue('42');
    const { default: store } = await import('@/model/store2');
    store.state.diagram.id = '7';
    const save = await loadSaveHandler();
    await save();
    await vi.waitFor(() => expect(h.view.submit).toHaveBeenCalled());
    expect(h.view.submit.mock.calls[0][0].config).toMatchObject({ customContentId: '42', draftKey: KEY });
  });
});
