import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  order: [] as string[],
  maybeSendPageEditorOpened: vi.fn(),
  maybeSendFirstSeenPing: vi.fn(),
  resolvePageBanner: vi.fn(),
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
  handlePageBannerRoute: vi.fn(async () => undefined),
  maybeHandleCsatReply: vi.fn(async () => false),
  maybeHandleTargetedSurvey: vi.fn(async () => false),
}));
vi.mock('@/utils/prefetch/throttle', () => ({ isPrefetchDue: vi.fn(() => false) }));
vi.mock('@/features/titleDraft/offer', () => ({ maybeOfferTitleDraft: vi.fn(async () => false) }));
vi.mock('@forge/bridge', () => ({ view: { close: vi.fn() } }));
vi.mock('@/mount-root', () => ({ mountRoot: vi.fn() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $emit: vi.fn() } }));

describe('forgeIndex page-banner host: page_editor_opened', () => {
  beforeEach(() => {
    vi.resetModules();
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

  it('attempts the event after the first-seen ping and before resolvePageBanner()', async () => {
    const { default: initialized } = await import('@/forgeIndex');
    await initialized;
    expect(h.maybeSendPageEditorOpened).toHaveBeenCalledTimes(1);
    expect(h.order).toEqual(['probe', 'firstSeen', 'editorOpened', 'decide']);
  });
});
