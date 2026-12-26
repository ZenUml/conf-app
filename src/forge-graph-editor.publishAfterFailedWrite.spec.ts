import { beforeEach, describe, expect, it, vi } from 'vitest';

// Review test gap: the Graph editor's failed-Publish path at entry level
// (saveGraphAndExit as forge-graph-editor.ts hands it to the editor).
const h = vi.hoisted(() => ({
  saveToPlatform: vi.fn(),
  mountRoot: vi.fn(),
  view: { close: vi.fn(async () => undefined), submit: vi.fn(async () => undefined) },
  isInserting: vi.fn(async () => true),
  isConfiguring: vi.fn(async () => false),
  flagOn: true,
  toast: vi.fn(),
  emit: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      loadCustomContentWithOrphanRecovery: vi.fn(),
      request: vi.fn(async () => ({ results: [] })),
      getMacroContentTypes: vi.fn(() => ['ac:x:zenuml-content-sequence']),
      getContentPropertyV2: vi.fn(async () => ({ status: 'not_found' })),
      findLegacyCustomContentByUuid: vi.fn(async () => undefined),
      diagnoseCreateNotFound: vi.fn(async () => ({ probe_status: 'page_unreachable' })),
    },
  },
}));
vi.mock('@/model/globals/forgeGlobal', () => {
  const ctx = { moduleKey: 'zenuml-graph-macro-lite', cloudId: 'cloud-1', accountId: 'acc-author', extension: { type: 'confluence:macro', content: { id: '100' }, config: {}, macro: { isInserting: true } } };
  return {
    default: { forgeContext: ctx },
    getContext: vi.fn(async () => ctx),
    getView: vi.fn(async () => h.view),
    isInserting: h.isInserting,
    isConfiguring: h.isConfiguring,
  };
});
vi.mock('@/model/ContentProvider/Persistence', () => ({
  saveToPlatform: h.saveToPlatform,
  LegacyLoadBlockedSaveError: class extends Error {},
  LoadFailedSaveError: class extends Error {},
}));
vi.mock('@/mount-root', () => ({ mountRoot: h.mountRoot }));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryPageEditorPaywall: vi.fn(async () => false) }));
vi.mock('@/components/DrawIoExtension/ForgeGraphEditor.vue', () => ({ default: {} }));
vi.mock('@/utils/restoreDraftBanner', () => ({ installRestoreDraftBanner: vi.fn() }));
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn(), trackBeforeCommit: vi.fn(async () => undefined) }));
vi.mock('@/utils/window', async (orig) => ({ ...(await orig<typeof import('@/utils/window')>()), trackEvent: vi.fn() }));
vi.mock('@/utils/toast', () => ({ toast: h.toast }));
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $off: vi.fn(), $emit: h.emit } }));
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ isLocalFirstSyncEnabled: vi.fn(async () => h.flagOn) }));
vi.mock('@/model/saveFailureDiagnosis', async (orig) => ({
  ...(await orig<typeof import('@/model/saveFailureDiagnosis')>()),
  saveWithTransientRetry: (save: () => Promise<unknown>) => save(),
}));

async function saveGraphAndExit(): Promise<(p: { graphXml: string }) => Promise<boolean>> {
  const mod = await import('@/forge-graph-editor');
  await mod.default;
  return h.mountRoot.mock.calls[0][2].saveGraphAndExit;
}

const copies = () => Object.keys(localStorage).filter((k) => k.startsWith('zenuml.sync.'));

describe('Graph editor: Publish after a failed content write', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    h.flagOn = true;
    (window as any).diagram = undefined;
  });

  it('commits a flagged macro (keeps the editor mode), keeps the local copy, returns true (overlay stays until close)', async () => {
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Server'), { status: 503 }));
    const save = await saveGraphAndExit();
    expect(await save({ graphXml: '<mxGraphModel/>' })).toBe(true);
    expect(h.view.submit).toHaveBeenCalledTimes(1);
    const config = h.view.submit.mock.calls[0][0].config;
    expect(config.draftKey).toMatch(/^[A-Za-z0-9-]{16,64}$/);
    expect(config.customContentId).toBeUndefined();
    expect(config.graphEditorMode).toBeDefined();
    expect(copies()).toHaveLength(1);
  });

  it('refuses a permanent 400: editor open, refused notice (Figma 03.09 R1), nothing committed', async () => {
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Bad'), { status: 400 }));
    const save = await saveGraphAndExit();
    expect(await save({ graphXml: '<mxGraphModel/>' })).toBe(false);
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.emit).toHaveBeenCalledWith('save-refused');
    expect(h.emit).not.toHaveBeenCalledWith('save-failed-transient');
    expect(copies()).toEqual([]);
  });

  it.each([true, false])('no page edit permission (local-first %s): editor open, plain message, nothing kept or committed', async (flagOn) => {
    h.flagOn = flagOn;
    const { NoPageEditPermissionError, NO_PAGE_EDIT_PERMISSION_MESSAGE } = await import('@/features/titleDraft/canEdit');
    h.saveToPlatform.mockRejectedValue(new NoPageEditPermissionError());
    const save = await saveGraphAndExit();
    expect(await save({ graphXml: '<mxGraphModel/>' })).toBe(false);
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ message: NO_PAGE_EDIT_PERMISSION_MESSAGE }));
    expect(h.emit).not.toHaveBeenCalledWith('save-refused');
    expect(h.emit).not.toHaveBeenCalledWith('save-failed-transient');
    expect(copies()).toEqual([]);
  });

  it('no local copy can be kept: editor open, P3a notice (Figma 03.09), no toast', async () => {
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Server'), { status: 503 }));
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith('zenuml.sync.')) throw new DOMException('quota');
      return original.call(this, k, v);
    };
    try {
      const save = await saveGraphAndExit();
      expect(await save({ graphXml: '<mxGraphModel/>' })).toBe(false);
    } finally {
      Storage.prototype.setItem = original;
    }
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(h.emit).toHaveBeenCalledWith('local-copy-failed');
    expect(h.toast).not.toHaveBeenCalled();
  });

  it('with the flag OFF: release 2 (no commit, no copy)', async () => {
    h.flagOn = false;
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Server'), { status: 503 }));
    const save = await saveGraphAndExit();
    expect(await save({ graphXml: '<mxGraphModel/>' })).toBe(false);
    expect(h.view.submit).not.toHaveBeenCalled();
    expect(copies()).toEqual([]);
  });

  it('flag OFF: a transient give-up shows the neutral line without a save probe (release 2)', async () => {
    h.flagOn = false;
    const diag = await import('@/model/saveFailureDiagnosis');
    const spy = vi.spyOn(diag, 'diagnoseSaveFailure');
    h.saveToPlatform.mockRejectedValue(Object.assign(new Error('Not Found'), { status: 404, [diag.TRANSIENT_GIVE_UP_KEY]: true }));
    const save = await saveGraphAndExit();
    expect(await save({ graphXml: '<mxGraphModel/>' })).toBe(false);
    expect(h.emit).toHaveBeenCalledWith('save-failed-transient');
    expect(h.toast).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  // Review B2 ("flag off = release 2"): a new Graph macro writes no draftKey
  // with the flag off; with the flag on body and config carry one.
  it.each([[false, false], [true, true]])('successful create, flag %s: draftKey written = %s', async (flag, written) => {
    h.flagOn = flag as boolean;
    let body: any;
    h.saveToPlatform.mockImplementation(async (d: any) => { body = { ...d }; return '42'; });
    const save = await saveGraphAndExit();
    await save({ graphXml: '<mxGraphModel/>' });
    await vi.waitFor(() => expect(h.view.submit).toHaveBeenCalled());
    expect(!!h.view.submit.mock.calls[0][0].config.draftKey).toBe(written);
    expect(!!body?.draftKey).toBe(written);
  });
});
