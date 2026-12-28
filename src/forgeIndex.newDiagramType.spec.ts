import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The type a new diagram opens in and the type macro_create_started reports are
// decided in different files (Header.vue and forgeIndex.ts). This runs both.

const h = vi.hoisted(() => ({
  context: {} as any,
  loadCustomContentWithOrphanRecovery: vi.fn(),
  getContentPropertyV2: vi.fn(),
  trackAnalyticsEvent: vi.fn(),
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
vi.mock('@/components/DiagramPortal.vue', () => ({ default: {} }));
vi.mock('@/features/feedback/mountFeedback', () => ({ installFeedbackHost: vi.fn() }));
vi.mock('@/utils/byline/revealDiagram', () => ({
  claimReveal: vi.fn(() => null),
  revealThisMacro: vi.fn(),
}));
vi.mock('@/EventBus', () => ({
  default: { $on: vi.fn(), $emit: vi.fn() },
}));

vi.mock('@/utils/analytics/trackAnalyticsEvent', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/analytics/trackAnalyticsEvent')>(),
  trackAnalyticsEvent: h.trackAnalyticsEvent,
}));
// The real Header decides the type; the panes around it are not needed here.
vi.mock('@/components/Workspace.vue', async () => ({
  default: { components: { DiagramHeader: (await import('@/components/Header/Header.vue')).default }, template: '<DiagramHeader />' },
}));

describe('the type a new diagram opens in, and macro_create_started', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    localStorage.clear();
    document.body.innerHTML = '<div id="app"></div>';
    h.context = {
      moduleKey: 'zenuml-sequence-macro-lite',
      extension: { type: 'confluence:macro', content: { id: 'page-1' }, config: {} },
    };
  });
  afterEach(() => { document.body.innerHTML = ''; localStorage.clear(); });

  async function open() {
    await (await import('@/forgeIndex')).default;
    const { default: store } = await import('@/model/store2');
    const created = h.trackAnalyticsEvent.mock.calls.filter(([name]) => name === 'macro_create_started');
    expect(created).toHaveLength(1);
    return { opened: store.state.diagram.diagramType, reported: created[0][1].macro_type };
  }

  it('is Mermaid for a new user', async () => {
    expect(await open()).toEqual({ opened: 'mermaid', reported: 'mermaid' });
  });

  it.each(['sequence', 'mermaid', 'plantuml', 'markdown'])('is the remembered %s', async (type) => {
    localStorage.setItem('zenuml-preferred-diagram-type', type);
    expect(await open()).toEqual({ opened: type, reported: type });
  });

  it('is Sequence for a user known only by the Sequence starter marker', async () => {
    localStorage.setItem('zenuml.starterGalleryAutoOpened.site-1.sequence', '1');
    expect(await open()).toEqual({ opened: 'sequence', reported: 'sequence' });
  });

  it.each(['sequence', 'plantuml'])('is %s when the picker asked for it', async (type) => {
    localStorage.setItem('zenuml-preferred-diagram-type', 'markdown');
    h.context.extension.modal = { macroMode: 'editor', diagramType: type };
    expect(await open()).toEqual({ opened: type, reported: type });
  });

  it.each([
    ['mermaid', 'mermaidCode'],
    ['sequence', 'code'],
  ] as const)('opens %s on the byline example, without the starter gallery', async (type, field) => {
    h.context.moduleKey = 'zenuml-byline-diagrams';
    h.context.extension.modal = { macroMode: 'editor', diagramType: type, origin: 'byline', useExample: true };
    expect(await open()).toEqual({ opened: type, reported: type });
    const { default: store } = await import('@/model/store2');
    const { BYLINE_EXAMPLE_SOURCES } = await import('@/utils/byline/exampleSources');
    expect(store.state.diagram[field]).toBe(BYLINE_EXAMPLE_SOURCES[type]);
    expect(h.trackAnalyticsEvent.mock.calls.filter(([name]) => name === 'editor_template_gallery_opened')).toHaveLength(0);
  });

  it.each([
    ['mermaid', 'mermaidCode'],
    ['sequence', 'code'],
  ] as const)('opens %s empty on a start from scratch, without the starter gallery', async (type, field) => {
    h.context.moduleKey = 'zenuml-byline-diagrams';
    h.context.extension.modal = { macroMode: 'editor', diagramType: type, origin: 'byline', startBlank: true };
    expect(await open()).toEqual({ opened: type, reported: type });
    const { default: store } = await import('@/model/store2');
    expect(store.state.diagram[field]).toBe('\n');
    expect(h.trackAnalyticsEvent.mock.calls.filter(([name]) => name === 'editor_template_gallery_opened')).toHaveLength(0);
  });

  it('is the type of a pasted /new/<type> link', async () => {
    localStorage.setItem('zenuml-preferred-diagram-type', 'mermaid');
    h.context.extension.config = { autoConvertLink: 'https://confluence.zenuml.com/new/sequence' };
    expect(await open()).toEqual({ opened: 'sequence', reported: 'sequence' });
  });
});
