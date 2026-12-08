import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  order: [] as string[],
  maybeSendPageEditorOpened: vi.fn(),
  maybeSendFirstSeenPing: vi.fn(),
  decidePageBanner: vi.fn(),
  refresh: vi.fn(),
  close: vi.fn(),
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
  decidePageBanner: h.decidePageBanner,
  handlePageBannerRoute: vi.fn(async () => undefined),
  maybeHandleTargetedSurvey: vi.fn(async () => false),
}));
vi.mock('@/utils/prefetch/throttle', () => ({ isPrefetchDue: vi.fn(() => false) }));
vi.mock('@/features/titleDraft/offer', () => ({ maybeOfferTitleDraft: vi.fn(async () => false) }));
vi.mock('@forge/bridge', () => ({ view: { close: () => { h.order.push('close'); h.close(); } } }));
vi.mock('./features/liteLicenceInactive/state', () => ({ maybeRefreshLiteLicenceInactive: h.refresh }));
vi.mock('@/mount-root', () => ({ mountRoot: vi.fn() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $emit: vi.fn() } }));

describe('forgeIndex page-banner host: Lite licence-inactive lookup (item 236)', () => {
  beforeEach(() => {
    vi.resetModules();
    h.order = [];
    h.close.mockReset();
    h.maybeSendFirstSeenPing.mockReset();
    h.maybeSendPageEditorOpened.mockReset();
    h.decidePageBanner.mockReset();
    h.refresh.mockReset();
    h.context = { moduleKey: 'zenuml-page-banner', extension: { type: 'confluence:pageBanner' } };
  });

  it('on the none path, finishes the lookup before closing the frame', async () => {
    h.decidePageBanner.mockReturnValue('none');
    let release!: () => void;
    h.refresh.mockImplementation(() => new Promise<void>((resolve) => {
      release = () => { h.order.push('lookupDone'); resolve(); };
    }));
    const { default: initialized } = await import('@/forgeIndex');
    await vi.waitFor(() => expect(h.refresh).toHaveBeenCalledTimes(1));
    expect(h.close).not.toHaveBeenCalled();
    release();
    await initialized;
    expect(h.order.slice(-2)).toEqual(['lookupDone', 'close']);
  });

  it('does not look up when a banner was chosen: no banner waits on it', async () => {
    h.decidePageBanner.mockReturnValue('csat');
    const { default: initialized } = await import('@/forgeIndex');
    await initialized;
    expect(h.refresh).not.toHaveBeenCalled();
  });
});
