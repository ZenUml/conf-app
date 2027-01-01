import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  order: [] as string[],
  maybeSendPageEditorOpened: vi.fn(),
  maybeSendFirstSeenPing: vi.fn(),
  resolvePageBanner: vi.fn(), mountBanner: vi.fn(), csat: vi.fn(), showLate: vi.fn(), survey: vi.fn(), title: vi.fn(), open: vi.fn(),
  report: vi.fn(() => false), remember: vi.fn(), forget: vi.fn(), modal: vi.fn(),
  context: {} as any,
}));

vi.mock('@/model/globals', () => ({ default: { apWrapper: {} } }));
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { forgeContext: {} },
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
vi.mock('@/utils/analytics/renderPerf', () => ({
  markAppEntry: vi.fn(),
  markContentSource: vi.fn(),
  time: vi.fn(async (_phase, action) => action()),
}));
vi.mock('@/utils/paywall/spaceAdminProbe', () => ({
  maybeProbeSpaceAdmin: vi.fn(async () => {
    h.order.push('probe');
  }),
}));
vi.mock('@/utils/firstSeen/firstSeenPing', () => ({ maybeSendFirstSeenPing: h.maybeSendFirstSeenPing }));
vi.mock('@/utils/pageEditorOpened', () => ({ maybeSendPageEditorOpened: h.maybeSendPageEditorOpened }));
vi.mock('./routes/pageBanner', () => ({
  resolvePageBanner: h.resolvePageBanner,
  handlePageBannerRoute: h.mountBanner,
  maybeHandleCsatReply: h.csat,
  maybeHandleTargetedSurvey: h.survey,
}));
vi.mock('@/utils/prefetch/throttle', () => ({ isPrefetchDue: vi.fn(() => false) }));
vi.mock('@/features/titleDraft/offer', () => ({ maybeOfferTitleDraft: h.title }));
vi.mock('@/features/liteWelcome/host', () => ({ maybeOpenLiteWelcome: h.open }));
vi.mock('@/features/liteWelcome/modalEntry', () => ({ mountWelcome: h.modal }));
vi.mock('@/features/liteWelcome/skipTelemetry', () => ({
  welcomeSkipTelemetry: () => ({ report: h.report, remember: h.remember, forget: h.forget, flush: vi.fn() }),
}));
// No test here reaches these, and their import graphs (React, the paywall UI, the
// save path) were more than half of the file's cold import. The first test to run
// pays that import inside its 5 s timeout.
vi.mock('./routes/aiAide', () => ({ handleAiAideRoute: vi.fn() }));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryFullscreenViewerPaywall: vi.fn(), tryPageEditorPaywall: vi.fn() }));
vi.mock('@/model/ContentProvider/Persistence', () => ({ saveToPlatform: vi.fn() }));
vi.mock('@forge/bridge', () => ({ view: { close: vi.fn(async () => {}) } }));
vi.mock('@/mount-root', () => ({ mountRoot: vi.fn() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $emit: vi.fn() } }));

describe('forgeIndex page-banner host: page_editor_opened', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('PRODUCT_TYPE', 'lite');
    h.report.mockClear();
    h.remember.mockClear();
    h.forget.mockClear();
    h.mountBanner.mockReset().mockImplementation(async choice => choice);
    h.csat.mockReset().mockResolvedValue({ shown: false, showLate: h.showLate });
    h.showLate.mockReset().mockResolvedValue(false);
    h.survey.mockReset().mockResolvedValue(null);
    h.title.mockReset().mockResolvedValue(false);
    h.open.mockReset().mockResolvedValue(true);
    h.modal.mockReset().mockResolvedValue(undefined);
    h.order = [];
    h.maybeSendFirstSeenPing.mockReset();
    h.maybeSendFirstSeenPing.mockImplementation(async () => {
      h.order.push('firstSeen');
    });
    h.maybeSendPageEditorOpened.mockReset();
    h.maybeSendPageEditorOpened.mockImplementation(async () => {
      h.order.push('editorOpened');
    });
    h.resolvePageBanner.mockReset();
    h.resolvePageBanner.mockImplementation(async () => {
      h.order.push('decide');
      return { choice: 'none' };
    });
    h.context = { moduleKey: 'zenuml-page-banner', extension: { type: 'confluence:pageBanner' } };
  });

  afterEach(() => { sessionStorage.clear(); vi.unstubAllEnvs(); });

  it('attempts the event after the first-seen ping and before resolvePageBanner()', async () => {
    const { default: initialized } = await import('@/forgeIndex');
    await initialized;
    expect(h.maybeSendPageEditorOpened).toHaveBeenCalledTimes(1);
    expect(h.order).toEqual(['probe', 'firstSeen', 'editorOpened', 'decide']);
  });

  it.each([
    ['banner_paywall', () => h.resolvePageBanner.mockResolvedValue({ choice: 'paywall' })],
    ['banner_paywall_admin', () => h.resolvePageBanner.mockResolvedValue({ choice: 'paywall-admin' })],
    ['banner_team_share', () => h.resolvePageBanner.mockResolvedValue({ choice: 'team-share' })],
    ['banner_csat', () => h.resolvePageBanner.mockResolvedValue({ choice: 'csat' })],
    ['banner_unplaced', () => h.resolvePageBanner.mockResolvedValue({ choice: 'unplaced' })],
    ['banner_insert_hint', () => h.resolvePageBanner.mockResolvedValue({ choice: 'insert-hint' })],
    ['banner_whats_new', () => h.resolvePageBanner.mockResolvedValue({ choice: 'whats-new' })],
    ['csat_reply_priority', () => h.csat.mockResolvedValue({ shown: true })],
    ['title_draft_priority', () => { h.survey.mockResolvedValue('welcome'); h.title.mockResolvedValue(true); }],
    ['pilot_assignment_timeout', () => h.survey.mockImplementation(async observe => {
      observe({ reason: 'pilot_assignment_timeout' });
      return null;
    })],
    ['pilot_unassigned', () => h.survey.mockImplementation(async observe => {
      observe({ reason: 'pilot_unassigned' });
      return null;
    })],
  ])('reports %s on the original routing branch', async (reason, arrange) => {
    arrange();
    await (await import('@/forgeIndex')).default;
    expect(h.report.mock.calls.map(([reported]: any[]) => reported)).toEqual([reason]);
    expect(h.open).not.toHaveBeenCalled();
    // Only a page load where nothing took the slot can still show a late reply.
    expect(h.showLate).toHaveBeenCalledTimes(reason.startsWith('pilot_') ? 1 : 0);
  });

  it.each([false, true])('hands the pending verification reads to the report (title draft takes the slot: %s)', async titleDraft => {
    h.title.mockResolvedValue(titleDraft);
    h.survey.mockImplementation(async observe => {
      observe({ reason: 'pilot_verification_timeout', pendingReads: ['exemptions'] });
      return null;
    });
    await (await import('@/forgeIndex')).default;
    expect(h.report).toHaveBeenCalledExactlyOnceWith('pilot_verification_timeout', ['exemptions']);
  });

  it('preserves accepted welcome showing and opt-in proof', async () => {
    const pilot = { arm: 'welcome', experiment: 'lite-welcome-v1', expires_at: '2099-01-01T00:00:00Z' };
    h.survey.mockImplementation(async observe => { observe({ pilot }); return 'welcome'; });
    await (await import('@/forgeIndex')).default;
    expect(h.remember).toHaveBeenCalledExactlyOnceWith(pilot, undefined, undefined);
    const ordered = [h.csat, h.survey, h.title, h.open].map(call => call.mock.invocationCallOrder[0]);
    expect(ordered).toEqual([...ordered].sort((a, b) => a - b));
    expect(h.report).not.toHaveBeenCalled();
  });

  it('reports an exception in the shared banner route', async () => {
    h.resolvePageBanner.mockImplementation(() => { throw new Error('route failed'); });
    await expect((await import('@/forgeIndex')).default).rejects.toThrow('route failed');
    expect(h.report).toHaveBeenCalledExactlyOnceWith('banner_route_failed');
  });

  it('classifies a selected banner whose mount rejects as a route failure', async () => {
    h.resolvePageBanner.mockResolvedValue({ choice: 'paywall' });
    h.mountBanner.mockRejectedValue(new Error('mount rejected'));
    await expect((await import('@/forgeIndex')).default).rejects.toThrow('mount rejected');
    expect(h.report).toHaveBeenCalledExactlyOnceWith('banner_route_failed');
  });

  it('does not report a priority banner when the route returns none', async () => {
    h.resolvePageBanner.mockResolvedValue({ choice: 'whats-new' });
    h.mountBanner.mockResolvedValue('none');
    await (await import('@/forgeIndex')).default;
    expect(h.report).toHaveBeenCalledExactlyOnceWith('banner_route_empty');
  });

  it('does not access diagnostic storage when the welcome modal mounts normally', async () => {
    h.context.extension.modal = { macroMode: 'lite-welcome', displayKey: 'test-modal-shown' };
    const storage = [
      vi.spyOn(Storage.prototype, 'getItem'),
      vi.spyOn(Storage.prototype, 'setItem'),
      vi.spyOn(Storage.prototype, 'removeItem'),
    ];
    try {
      await (await import('@/forgeIndex')).default;
      expect(h.modal).toHaveBeenCalledOnce();
      expect(storage.flatMap(spy => spy.mock.calls.map(([key]) => key))
        .filter(key => key.startsWith('zenuml.liteWelcome.skip'))).toEqual([]);
      expect(h.report).not.toHaveBeenCalled();
    } finally {
      storage.forEach(spy => spy.mockRestore());
    }
  });

  it('reports a modal entry failure', async () => {
    h.context.extension.modal = { macroMode: 'lite-welcome' };
    h.modal.mockRejectedValue(new Error('mount failed'));
    await (await import('@/forgeIndex')).default;
    expect(h.report).toHaveBeenCalledExactlyOnceWith('modal_render_failed');
  });

  it('reports only the first terminal cause for a displayed-key modal execution', async () => {
    h.context.extension.modal = { macroMode: 'lite-welcome', displayKey: 'test-modal-terminal' };
    h.modal.mockImplementation(async report => {
      report('modal_context_invalid');
      throw new Error('the host rejected close');
    });
    await (await import('@/forgeIndex')).default;
    expect(h.report).toHaveBeenCalledExactlyOnceWith('modal_context_invalid');
  });

  it('leaves a reloaded display key without another terminal modal reason', async () => {
    h.context.extension.modal = { macroMode: 'lite-welcome', displayKey: 'test-modal-reload' };
    h.modal.mockImplementation(async report => { report('modal_context_invalid'); });
    await (await import('@/forgeIndex')).default;
    expect(h.report).toHaveBeenCalledExactlyOnceWith('modal_context_invalid');
    h.report.mockClear();
    vi.resetModules();
    h.modal.mockImplementation(async report => { report('modal_closed_before_shown'); });
    await (await import('@/forgeIndex')).default;
    expect(h.report).not.toHaveBeenCalled();
  });

  it('keeps non-Lite products outside the telemetry and welcome path', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'full');
    h.survey.mockResolvedValue('welcome');
    await (await import('@/forgeIndex')).default;
    expect(h.survey).toHaveBeenCalledExactlyOnceWith(undefined, undefined);
    expect(h.open).not.toHaveBeenCalled();
    expect(h.report).not.toHaveBeenCalled();
  });

});
