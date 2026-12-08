import { mount, enableAutoUnmount } from '@vue/test-utils';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Sequence from '@/components/Sequence.vue';
import store from '@/model/store2';
import { DiagramType, NULL_DIAGRAM } from '@/model/Diagram/Diagram';
import { getDiagramFontState, _resetDiagramFontStateForTesting } from '@/utils/fonts/diagramFontState';
import { trackAnalyticsEvent } from '@/utils/analytics/trackAnalyticsEvent';
import { reportDiagramReady } from '@/utils/fullscreenReady';
vi.mock('@/utils/fullscreenReady', () => ({ reportDiagramReady: vi.fn() }));
import Example from '@/utils/sequence/Example';

// These specs check rendering, not volume: keep every macro_viewed regardless
// of the December 2026 per-user cohort (tested in trackRenderTime.spec.ts).
vi.mock('@/lib/decemberEmergencySampling.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/decemberEmergencySampling.js')>()),
  userCohortSample: () => ({ keep: true, rate: 1 }),
}))


vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
}));

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      isDisplayMode: vi.fn(() => true),
    },
  },
}));

vi.mock('@/utils/window', () => ({
  trackEvent: vi.fn(),
}));

// zenuml.render() is mocked per test; the constructor itself always succeeds
// and hands back this shared instance (matches how forgeIndex.ts holds a
// single module-scoped `zenuml` instance for the component's lifetime).
const zenumlInstance = vi.hoisted(() => ({ render: vi.fn(() => Promise.resolve()), parse: vi.fn(() => Promise.resolve({ pass: true })) }));
const ZenUmlCtor = vi.hoisted(() =>
  Object.assign(
    vi.fn(function ZenUml() {
      return zenumlInstance;
    }),
    { version: 'test', setDiagramFontUrl: vi.fn() },
  ),
);
vi.mock('@zenuml/core', () => ({ default: ZenUmlCtor }));

vi.mock('@zenuml/core/fonts/IBMPlexSans-Regular-Latin1.woff2?url', () => ({ default: '/assets/plex.woff2' }));
vi.mock('@zenuml/core/fonts/MS-Sans-Serif.ttf?url', () => ({ default: '/assets/mssans.ttf' }));

const viewerLoadFailedCalls = () =>
  vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'viewer_load_failed');

describe('Sequence render-failure telemetry', () => {
  enableAutoUnmount(afterEach);

  beforeEach(() => {
    vi.clearAllMocks();
    _resetDiagramFontStateForTesting();
    zenumlInstance.render.mockReset().mockResolvedValue(undefined);
    zenumlInstance.parse.mockReset().mockResolvedValue({ pass: true });
    store.state.diagram = {
      ...NULL_DIAGRAM,
      diagramType: DiagramType.Sequence,
      code: 'A.method()',
    };
  });

  it('does not report Fullscreen success for invalid syntax or an empty render shell', async () => {
    zenumlInstance.parse.mockResolvedValue({ pass: false });
    const wrapper = mount(Sequence, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(zenumlInstance.parse).toHaveBeenCalled());
    wrapper.get('.resize-target').element.innerHTML = '<div class="sequence-diagram"><div class="participant">A</div></div>';
    await wrapper.vm.$nextTick();
    expect(reportDiagramReady).not.toHaveBeenCalled();
  });

  it('waits for real diagram DOM after the renderer promise resolves', async () => {
    const wrapper = mount(Sequence, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(zenumlInstance.parse).toHaveBeenCalled());
    expect(reportDiagramReady).not.toHaveBeenCalled();
    wrapper.get('.resize-target').element.innerHTML = '<div class="sequence-diagram"><div class="participant">A</div></div>';
    await vi.waitFor(() => expect(reportDiagramReady).toHaveBeenCalledOnce());
  });

  it.each([
    ['authored', 'A.method()', 'authored'],
    ['empty (blank)', '  \n', 'empty'],
    ['empty (wiped to "")', '', 'empty'],
  ])('macro_viewed carries content_state for a %s body (#113)', async (_label, code, expected) => {
    window.__macroLoadStart = 0;
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code };

    mount(Sequence, { global: { plugins: [store] } });

    await vi.waitFor(() => {
      expect(vi.mocked(trackAnalyticsEvent).mock.calls.some(([name]) => name === 'macro_viewed')).toBe(true);
    });
    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls.find(([name]) => name === 'macro_viewed')!;
    expect(props).toMatchObject({ macro_type: 'sequence', content_state: expected });
  });

  it('macro_viewed reports content_state=default for the bundled sequence example (#113)', async () => {
    window.__macroLoadStart = 0;
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: Example.Sequence };

    mount(Sequence, { global: { plugins: [store] } });

    await vi.waitFor(() => {
      expect(vi.mocked(trackAnalyticsEvent).mock.calls.some(([name]) => name === 'macro_viewed')).toBe(true);
    });
    const [, props] = vi.mocked(trackAnalyticsEvent).mock.calls.find(([name]) => name === 'macro_viewed')!;
    expect(props).toMatchObject({ content_state: 'default' });
  });

  it('fires viewer_load_failed when zenuml.render() throws on initial mount', async () => {
    zenumlInstance.render.mockRejectedValue(new Error('zenuml core boom'));

    mount(Sequence, { global: { plugins: [store] } });

    await vi.waitFor(() => {
      expect(viewerLoadFailedCalls()).toHaveLength(1);
    });
    const [, props] = viewerLoadFailedCalls()[0];
    expect(props).toMatchObject({
      feature_area: 'macro',
      surface: 'viewer',
      macro_type: 'sequence',
      failure_stage: 'render_crash',
      failure_reason: 'zenuml core boom',
    });
  });

  it('fires viewer_load_failed when zenuml.render() throws on a code-change re-render (the watch path)', async () => {
    const wrapper = mount(Sequence, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(zenumlInstance.render).toHaveBeenCalledTimes(1));
    expect(viewerLoadFailedCalls()).toHaveLength(0);

    zenumlInstance.render.mockRejectedValueOnce(new Error('re-render boom'));
    store.state.diagram = { ...store.state.diagram, code: 'B.method()' };
    await wrapper.vm.$nextTick();

    await vi.waitFor(() => {
      expect(viewerLoadFailedCalls()).toHaveLength(1);
    });
    const [, props] = viewerLoadFailedCalls()[0];
    expect(props).toMatchObject({
      macro_type: 'sequence',
      failure_stage: 'render_crash',
      failure_reason: 're-render boom',
    });
  });

  // Core awaits the font inside render(), but the URLs must be configured first.
  it('configures both diagram font URLs before the first zenuml.render()', async () => {
    const setUrl = vi.mocked(ZenUmlCtor.setDiagramFontUrl);
    setUrl.mockClear();
    zenumlInstance.render.mockImplementation(() => {
      expect(setUrl).toHaveBeenCalledWith('/assets/plex.woff2');
      expect(setUrl).toHaveBeenCalledWith('/assets/mssans.ttf', 'MS Sans Serif');
      return Promise.resolve();
    });

    mount(Sequence, { global: { plugins: [store] } });

    await vi.waitFor(() => expect(zenumlInstance.render).toHaveBeenCalledTimes(1));
    expect(setUrl).toHaveBeenCalledTimes(2);
  });

  it("records diagram font state from document.fonts after the render ('fallback' in jsdom)", async () => {
    mount(Sequence, { global: { plugins: [store] } });

    await vi.waitFor(() => expect(getDiagramFontState()).toBe('fallback'));
  });

  it('does not fire viewer_load_failed on a clean render', async () => {
    mount(Sequence, { global: { plugins: [store] } });

    await vi.waitFor(() => expect(zenumlInstance.render).toHaveBeenCalledTimes(1));
    expect(viewerLoadFailedCalls()).toHaveLength(0);
  });

  // #899: a sandboxed Forge iframe with blocked site data throws on every
  // Storage access. The theme lookup must not stop the diagram from rendering.
  it.each([
    ['a saved diagram (localStorage theme)', 'saved-id'],
    ['a new diagram (sessionStorage theme)', ''],
  ])('still renders %s when Storage throws (#899)', async (_label, id) => {
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()', id };
    const denied = () => { throw new DOMException('The operation is insecure.', 'SecurityError'); };
    const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(denied);
    try {
      mount(Sequence, { global: { plugins: [store] } });
      await vi.waitFor(() => expect(zenumlInstance.render).toHaveBeenCalledTimes(1));
      expect(zenumlInstance.render.mock.calls[0][1]).toMatchObject({ theme: 'theme-default', enableScopedTheming: false });
    } finally {
      getItem.mockRestore();
    }
  });

  it('keeps working when saving a theme choice throws (#899)', async () => {
    store.state.diagram = { ...NULL_DIAGRAM, diagramType: DiagramType.Sequence, code: 'A.method()', id: 'saved-id' };
    mount(Sequence, { global: { plugins: [store] } });
    await vi.waitFor(() => expect(zenumlInstance.render).toHaveBeenCalledTimes(1));
    const { onThemeChange } = zenumlInstance.render.mock.calls[0][1] as { onThemeChange: (e: { theme: string; scoped: boolean }) => void };
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('quota', 'QuotaExceededError'); });
    try {
      expect(() => onThemeChange({ theme: 'theme-dark', scoped: false })).not.toThrow();
      expect(() => onThemeChange({ theme: 'theme-dark', scoped: true })).not.toThrow();
    } finally {
      setItem.mockRestore();
    }
  });

  // #373: the foreign-dialect hint (ForeignDialectHint.vue) is a separate,
  // additive component — it must never change what actually gets rendered.
  // This locks in that zenuml.render() still receives PlantUML source
  // verbatim, unmodified, exactly as it did before the hint existed.
  it('renders PlantUML-looking source unchanged — the #373 hint does not alter rendering', async () => {
    const plantUmlLookingSource = [
      '@startuml',
      'autonumber',
      'actor Customer',
      'participant "Global API" as API',
      'Customer -> API: POST /shipments (Payload)',
      'activate API',
      'deactivate API',
      '@enduml',
    ].join('\n');
    store.state.diagram = {
      ...store.state.diagram,
      code: plantUmlLookingSource,
    };

    mount(Sequence, { global: { plugins: [store] } });

    await vi.waitFor(() => expect(zenumlInstance.render).toHaveBeenCalledTimes(1));
    const [renderedCode] = zenumlInstance.render.mock.calls[0];
    expect(renderedCode).toBe(plantUmlLookingSource);
    expect(viewerLoadFailedCalls()).toHaveLength(0);
  });
});

// 2026-09-01 replay (v2026.08.310610-lite): the user picked a Mermaid starter
// template while the ZenUML core chunk was still loading. Sequence.vue then
// ran `new ZenUml(this.$refs.zenuml)` against an unmounted component — the
// ref is null, React's createRoot throws #299, and viewer_load_failed fires
// for a macro that was never going to be a sequence diagram (36 events / 22
// users in the 30 days to 2026-09-08). Unmounting during the chunk load must
// be a silent no-op.
describe('Sequence unmounted while ZenUML core is still loading', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    zenumlInstance.render.mockReset().mockResolvedValue(undefined);
    zenumlInstance.parse.mockReset().mockResolvedValue({ pass: true });
    store.state.diagram = {
      ...NULL_DIAGRAM,
      diagramType: DiagramType.Sequence,
      code: 'A.method()',
    };
  });

  it('neither constructs ZenUML nor fires viewer_load_failed when unmounted before the chunk resolves', async () => {
    const wrapper = mount(Sequence, { global: { plugins: [store] } });
    // Unmount synchronously: `await loadZenUml()` has not resolved yet.
    wrapper.unmount();
    // Let the dynamic import and any follow-up microtasks settle.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(ZenUmlCtor).not.toHaveBeenCalled();
    expect(zenumlInstance.render).not.toHaveBeenCalled();
    expect(viewerLoadFailedCalls()).toHaveLength(0);
  });
});
