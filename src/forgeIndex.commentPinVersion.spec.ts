import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { App } from 'vue';
import { buildCommentAdf } from '@/features/diagramComments/commentBody';

// Diagram comments × content SWR cache (#1047, pins). On a revisit the viewer
// renders from the cache and publishes the cached attribution at once; the
// content fetch, which says which version the diagram is now, answers later.
// The comments can start in between. The fetch is held here to force that order.
// Harness from forgeIndex.stalenessHint.spec.ts.
const h = vi.hoisted(() => ({
  context: {} as any,
  load: vi.fn(),
  request: vi.fn(),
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
  default: { forgeContext: { localId: 'L1' } },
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
vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({ trackAnalyticsEvent: vi.fn() }));
vi.mock('@/utils/cohorts/userCohorts', () => ({ refreshUserCohortsIfStale: vi.fn() }));
vi.mock('@/utils/whatsNew/state', () => ({ markWhatsNewAudience: vi.fn() }));
vi.mock('@/utils/renderGate/maybeGateViewerRender', () => ({
  maybeGateViewerRender: vi.fn(async () => undefined),
  awaitGateBlocking: vi.fn(async () => undefined),
  getGateMode: vi.fn(() => 'load'),
}));
vi.mock('@/utils/orphanTelemetry', () => ({ reportOrphanObserved: vi.fn(), reportOrphanMacroRepaired: vi.fn() }));
vi.mock('@/model/Attachment', () => ({ default: vi.fn() }));
vi.mock('@/model/SnapshotAttachment', () => ({ maybeBackfillSnapshot: vi.fn(async () => undefined) }));
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryFullscreenViewerPaywall: vi.fn().mockResolvedValue(false), tryPageEditorPaywall: vi.fn().mockResolvedValue(false) }));
vi.mock('@/mount-root', () => ({ mountRoot: vi.fn() }));
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
vi.mock('@/forge-graph-viewer', () => ({ default: Promise.resolve() }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({ claimReveal: vi.fn(() => null), revealThisMacro: vi.fn(), followThisMacro: vi.fn() }));
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $emit: vi.fn() } }));
vi.mock('@/utils/stalenessHint/maybeShowStalenessHint', () => ({ maybeShowStalenessHint: vi.fn(async () => undefined) }));
vi.mock('@/utils/byline/confluenceRequest', () => ({ requestConfluenceJson: h.request }));
vi.mock('@/features/diagramLink/locationWatch', () => ({ onPageLocation: vi.fn() }));

const PAGE_URL = 'https://example.atlassian.net/wiki/spaces/SD/pages/123/Title';
const BODY = { diagramType: 'sequence', code: 'A->B: hi' };
const CACHED = { customContentId: 'cc-1', createdByAccountId: 'me' };

/** A page with one comment pinned on version 1 of this diagram. */
function confluence() {
  const comment = {
    id: '1',
    version: { number: 1, createdAt: '2026-12-10T01:00:00.000Z', authorId: 'me' },
    body: { atlas_doc_format: { value: JSON.stringify(buildCommentAdf({
      text: 'question',
      mention: null,
      link: { href: `${PAGE_URL}?zenumlDiagram=cc-1&zenumlLocal=L1&zn=n1&px=10&py=10&dv=1`, label: 'On diagram' },
    })) } },
  };
  h.request.mockImplementation(async (url: string) => {
    const body = url.endsWith('/operations') ? { operations: [{ operation: 'create', targetType: 'comment' }] }
      : url.includes('/footer-comments?') ? { results: [comment], _links: {} }
        : { results: [], _links: {} };
    return { ok: true, status: 200, json: async () => body };
  });
}

/** Render from a cache entry holding `attribution`, then start the comments while the fetch is held. */
async function revisit(attribution: Record<string, unknown>) {
  let answer!: () => void;
  h.load.mockReturnValue(new Promise(resolve => {
    answer = () => resolve({
      // The diagram was edited after the pin was placed.
      customContent: { id: 'cc-1', value: BODY, authorId: 'me', version: { number: 2, createdAt: '2026-12-11T01:00:00.000Z', authorId: 'me' } },
      directFetchStatus: 'ok',
    });
  }));
  const { putCachedContent } = await import('@/utils/renderCache/contentCacheStore');
  putCachedContent('cc-1', JSON.stringify(BODY), attribution as any);
  await (await import('@/forgeIndex')).default;
  const { default: store } = await import('@/model/store2');
  store.state.diagram = { ...BODY } as any;

  const { passCommentGate } = await import('@/features/diagramComments/commentGate');
  const { startDiagramComments } = await import('@/features/diagramComments/mountDiagramComments');
  let comments: Awaited<ReturnType<typeof startDiagramComments>> | undefined;
  const started = passCommentGate(h.context)
    .then(gate => startDiagramComments(h.context, gate!))
    .then(result => { comments = result; });
  // Let the comments get as far as they can while the version is unanswered.
  await new Promise(resolve => setTimeout(resolve, 100));
  /** Whether each drawn pin is amber (true) or drawn as current (false). */
  const pins = () => (comments?.pinned.value ?? []).map(t => t.stale);
  return { pins, answer: async () => { answer(); await started; } };
}

/**
 * Unmount the comment pins this file drew. Their window listeners outlive the
 * spec file (`isolate: false`): left mounted, a later file's C or Enter key puts
 * them in comment mode and they keep its hover and clicks from the diagram.
 */
function unmountCommentsLayer() {
  const layer = document.getElementById('zenuml-diagram-comments') as (HTMLElement & { __vue_app__?: App }) | null;
  layer?.__vue_app__?.unmount();
  layer?.remove();
}

describe('comment pins when the diagram version arrives after a cached render', { timeout: 30_000 }, () => {
  afterEach(unmountCommentsLayer);

  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    document.body.innerHTML = '';
    confluence();
    h.context = {
      moduleKey: 'zenuml-sequence-macro-lite',
      cloudId: 'cloud-1',
      accountId: 'me',
      localId: 'L1',
      extension: {
        type: 'macro',
        location: PAGE_URL,
        content: { id: '123', type: 'page' },
        config: { customContentId: 'cc-1' },
      },
    };
  });

  it('draws no pin as current while the version is unknown, then draws the old pin amber', async () => {
    // A cache entry without a version, as written before this fix.
    const { pins, answer } = await revisit(CACHED);
    expect(pins()).not.toContain(false);

    await answer();
    await vi.waitFor(() => expect(pins()).toEqual([true]));
  });

  it('turns a pin amber when the fetch brings a newer version than the cached render', async () => {
    const { pins, answer } = await revisit({ ...CACHED, version: 1 });
    // Version 1 is on screen, and the pin was placed on version 1.
    expect(pins()).toEqual([false]);

    await answer();
    await vi.waitFor(() => expect(pins()).toEqual([true]));
  });
});
