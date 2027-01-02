import { getRenderIdentity } from '@/utils/analytics/renderIdentity'
import { putCachedContent, _resetForTesting as clearContentCache } from '@/utils/renderCache/contentCacheStore'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { computed, h, markRaw, reactive, ref } from 'vue'
import { headerComments } from '@/features/diagramComments/headerEntry'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import GenericViewer from '@/components/Viewer/GenericViewer.vue'
import DiagramViewportToolbar from '@/components/Viewer/DiagramViewportToolbar.vue'
import store from '@/model/store2'
import { DiagramType, DataSource } from '@/model/Diagram/Diagram'
import EventBus from '@/EventBus'
import { trackAnalyticsEvent, trackAnalyticsEventBeforeUnload } from '@/utils/analytics/trackAnalyticsEvent'
import { isNoLicenseNoticeEnabled } from '@/apis/aiTitleFeatureFlag'
import globals from '@/model/globals'
import forgeRuntime, { openUrl } from '@/model/globals/forgeGlobal'
import { canEditPage, resetPageEditPermissionForTest } from '@/features/titleDraft/canEdit'
import { persistSession } from '@/composables/agentLink/sessionHandoff'
import ThinkingOverlay from '@/components/AgentLink/ThinkingOverlay.vue'
import ExportModal from '@/components/ExportModal/ExportModal.vue'
import { toast } from '@/utils/toast'
import { parseEmbedDeeplink } from '@/utils/embedDeeplink'
import { getForgeCustomContentId } from '@/utils/viewerLoadOutcome'
import { readCopyAttribution } from '@/utils/analytics/copyAttribution'
import { callRemote } from '@/utils/requestUtil'
import { RemoteCallError } from '@/utils/remoteCallError'
import { viewerAccountKind } from '@/utils/magic/viewerAccount'
import { sha256Hex } from '@/lib/sha256Hex'
import { writeMagicPreference } from '@/utils/magic/localPreference'
import { PI_MAGIC_SYNTHETIC_ARTIFACT, PI_MAGIC_SYNTHETIC_SOURCE } from './fixtures/piMagicSynthetic'
import { webcrypto } from 'node:crypto'
import { reloadViewer, startRetryMarker, readRetryMarker } from '@/utils/loadFailedRetry'
import { renameDiagramTitle } from '@/utils/renameDiagramTitle'

vi.mock('@/utils/requestUtil', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/utils/requestUtil')>(),
  callRemote: vi.fn(() => Promise.resolve({ outcome: 'miss' })),
}))

// Default: every viewer is licensed, so the existing writeback tests keep
// reaching callRemote. The guest/anonymous tests override it per test.
import { loadLicenseNoticeEvidence } from '@/features/licenseNotice/loadEvidence'
vi.mock('@/features/licenseNotice/loadEvidence', () => ({
  loadLicenseNoticeEvidence: vi.fn(() => Promise.resolve({ state: 'unknown' })),
}))

vi.mock('@/utils/magic/viewerAccount', () => ({
  viewerAccountKind: vi.fn(() => Promise.resolve('licensed')),
}))

vi.mock('@/utils/analytics/trackAnalyticsEvent', () => ({
  trackAnalyticsEvent: vi.fn(),
  trackAnalyticsEventBeforeUnload: vi.fn(() => Promise.resolve()),
}))

// Real marker behaviour (it is the thing under test), stubbed reload — jsdom's
// location.reload throws "Not implemented" and would navigate the runner.
vi.mock('@/utils/loadFailedRetry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/loadFailedRetry')>()
  return { ...actual, reloadViewer: vi.fn() }
})

// Live Agent Link master flag defaults to resolved-false here so every
// EXISTING test in this file below exercises the flag-off ("renders exactly
// as today") path without opting in. Individual agent-link tests override
// this per-test with mockResolvedValueOnce(true).
vi.mock('@/apis/aiTitleFeatureFlag', () => ({
  isNoLicenseNoticeEnabled: vi.fn(() => Promise.resolve(false)),
}))

// The first release offers the headless MCP only (RELAY_SESSIONS_ENABLED is
// false), which hides the relay UI. The relay suites below switch it back on
// so that code stays covered; the getter makes the switch per-test.
const relaySwitch = vi.hoisted(() => ({ on: false }))
vi.mock('@/composables/agentLink/connectInstructions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/agentLink/connectInstructions')>()
  return { ...actual, get RELAY_SESSIONS_ENABLED() { return relaySwitch.on } }
})

vi.mock('@/features/titleDraft/canEdit', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/features/titleDraft/canEdit')>(),
  canEditPage: vi.fn(() => Promise.resolve('unknown')),
}))

vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      isDisplayMode: vi.fn(() => true),
      _getCurrentUser: vi.fn(() => Promise.resolve({ atlassianAccountId: 'test-user-id' })),
      getCurrentSpace: vi.fn(() => Promise.resolve({ key: 'TEST' })),
      // Page context, the same read agentLink's readPage uses.
      _getCurrentPageId: vi.fn(() => Promise.resolve('page-123')),
      getCurrentPage: vi.fn(() => Promise.resolve({
        title: 'Login flow page',
        body: { export_view: { value: '<p>Some page context.</p>' } },
        _links: { base: 'https://example.atlassian.net/wiki', webui: '/spaces/TEST/pages/123' },
      })),
    }
  }
}))

vi.mock('@forge/bridge', () => ({
  view: {
    getContext: vi.fn(() => Promise.resolve({
      // A realistic UUID (parseEmbedDeeplink requires 32-36 hex/dash chars) —
      // NOT the plain 'cloud-1' this used to be, which silently produced an
      // unparseable minted URL that no test ever actually parsed back.
      cloudId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      environmentType: 'DEVELOPMENT',
      extension: {
        content: { id: 'page-123' },
        modal: { macroMode: 'fullscreen' },
      },
    })),
  },
  requestConfluence: vi.fn(() => Promise.resolve({
    ok: true,
    json: () => Promise.resolve({ _links: { base: 'https://example.atlassian.net/wiki', webui: '/spaces/TEST/pages/123' } })
  })),
  // copyLink uses a dynamic import; vitest still routes that through this mock factory.
}))

vi.mock('@/utils/window', () => ({
  trackEvent: vi.fn(),
  getUrlParam: vi.fn(),
}))

vi.mock('@/utils/toast', () => ({
  toast: vi.fn(),
}))

// The persistence half of inline rename has its own spec
// (utils/renameDiagramTitle.spec.ts); here it is a seam so the component tests
// cover only the UI state machine + the events it fires.
vi.mock('@/utils/renameDiagramTitle', () => ({
  renameDiagramTitle: vi.fn(),
}))

vi.mock('@/model/globals/forgeGlobal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/model/globals/forgeGlobal')>()
  return {
    ...actual,
    openUrl: vi.fn(() => Promise.resolve()),
  }
})

vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  getClientDomain: vi.fn(() => 'example.atlassian.net'),
  getSpaceKey: vi.fn(() => 'TEST'),
}))

// Isolated from forgeRuntime/getContext() on purpose: those back the
// copyDeeplink tests' @forge/bridge-mocked cloudId resolution below, which
// requires forgeContext to stay falsy until getContext()'s own lazy
// getView() call resolves it. Mutating the real forgeGlobal singleton here
// would short-circuit that for every test in the file, not just these ones.
vi.mock('@/utils/viewerLoadOutcome', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/viewerLoadOutcome')>()
  return {
    ...actual,
    getForgeCustomContentId: vi.fn(() => 'content-123'),
  }
})

// The Lite notice tests swap the service per test through `customerSuccess.fake`;
// every other test gets the real one. Registered once for the whole file:
// vi.doUnmock + vi.doMock per test are applied in parallel by the next import,
// so on a slow runner the unmock could land last and hand the viewer the real
// service.
const customerSuccess = vi.hoisted(() => ({ fake: null as null | (() => unknown) }))
vi.mock('@/composables/useCustomerSuccessService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/composables/useCustomerSuccessService')>()
  return {
    ...actual,
    useCustomerSuccessService: () => customerSuccess.fake?.() ?? actual.useCustomerSuccessService(),
  }
})

// A viewer from an earlier test can still be importing the service. Let it
// finish first, or its late lookup would be recorded on this test's fake.
async function useFakeCustomerSuccess(service: Record<string, unknown>) {
  await vi.dynamicImportSettled()
  customerSuccess.fake = () => service
}

// A wrapper left mounted keeps watching the shared store and fires analytics
// and callRemote into whichever test runs next.
enableAutoUnmount(afterEach)

const mountViewer = () => mount(GenericViewer, { global: { plugins: [store], stubs: { VersionActions: true } } })
type ViewerWrapper = ReturnType<typeof mountViewer>

// The bottom pill is gone (staged header, 2026-10): its actions live in the
// header More (⋯) menu. Opens it and returns the menu item with that label.
async function openMoreMenu(wrapper: ViewerWrapper) {
  await wrapper.find('.viewer-act-more .overflow-menu-trigger').trigger('click')
  await wrapper.vm.$nextTick()
}
function moreMenuLabels(wrapper: ViewerWrapper) {
  return wrapper.findAll('.viewer-act-more [role="menuitem"]').map(item => item.text())
}
async function clickMoreItem(wrapper: ViewerWrapper, label: string, { clearAnalytics = false } = {}) {
  await openMoreMenu(wrapper)
  if (clearAnalytics) vi.mocked(trackAnalyticsEvent).mockClear()
  const item = wrapper.findAll('.viewer-act-more [role="menuitem"]').find(i => i.text() === label)
  if (!item) throw new Error(`No More menu item "${label}" in ${JSON.stringify(moreMenuLabels(wrapper))}`)
  await item.trigger('click')
}

describe('GenericViewer (chrome-less)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(callRemote).mockImplementation(async (path) => {
      if (path === '/magic-writeback') return { outcome: 'miss' };
      throw new Error('No remote configured in unit test');
    })
    vi.mocked(viewerAccountKind).mockReset().mockResolvedValue('licensed')
    // Before the store assignments below: wrappers mounted by earlier tests in
    // this file stay mounted and still watch viewerLoadState, so a retry marker
    // left in sessionStorage would make one of them report a retry outcome
    // against the NEXT test's state change.
    sessionStorage.clear()
    localStorage.clear()
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.source = DataSource.CustomContent
    store.state.diagram.isCopy = false
    store.state.diagram.title = 'Login flow'
    // Numeric (parseEmbedDeeplink requires \d+) — NOT the plain 'content-123'
    // this used to be, for the same reason as the cloudId fixture above.
    store.state.diagram.id = '987654321'
    store.state.diagram.snapshotFallback = false
    store.state.diagram.snapshotAt = undefined
    store.state.diagram.magic = undefined
    store.state.diagram.recoveredFromOrphan = false
    store.state.viewerLoadState = 'ready'
    store.state.loadError = null
    // @ts-expect-error — matches the production `// @ts-ignore\nwindow.forgeGlobal = global`
    // assignment in forgeGlobal.ts; isFullscreenMode() reads this directly.
    window.forgeGlobal = {
      forgeContext: {
        extension: { config: { customContentId: 'content-123' } },
      },
    } as any
  })

  describe('Fullscreen Magic', () => {
    it('automatically pulls a persisted artifact and still sanitizes before display', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid);
      store.state.diagram.mermaidCode = PI_MAGIC_SYNTHETIC_SOURCE;
      vi.mocked(callRemote).mockResolvedValue({ outcome: 'written', artifact: PI_MAGIC_SYNTHETIC_ARTIFACT });
      const wrapper = mountViewer();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
      expect(callRemote).toHaveBeenCalledWith('/magic-writeback', 'POST', { contentId: '987654321' });
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('magic_writeback_completed', expect.objectContaining({ magic_writeback_outcome: 'written' }));
      wrapper.unmount();
    });
    describe('writeback unavailable reason', () => {
      const completed = () => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'magic_writeback_completed').map(([, props]) => props as any);
      const run = async (impl: () => Promise<unknown>) => {
        store.commit('updateDiagramType', DiagramType.Mermaid);
        store.state.diagram.mermaidCode = PI_MAGIC_SYNTHETIC_SOURCE;
        vi.mocked(callRemote).mockImplementation(impl as any);
        const wrapper = mountViewer();
        await vi.waitFor(() => expect(completed()).toHaveLength(1));
        wrapper.unmount();
        return completed()[0];
      };
      it('passes through the backend reason code', async () => {
        const props = await run(async () => ({ outcome: 'unavailable', reason: 'read_403' }));
        expect(props).toEqual(expect.objectContaining({ magic_writeback_outcome: 'unavailable', magic_writeback_reason: 'read_403' }));
      });
      it('reports unknown for a missing or malformed backend reason', async () => {
        const props = await run(async () => ({ outcome: 'unavailable', reason: 'Bad Reason: secret' }));
        expect(props.magic_writeback_reason).toBe('unknown');
      });
      it('maps a thrown HTTP error to remote_<status> without message text', async () => {
        const props = await run(async () => { throw new RemoteCallError(401, 'private body'); });
        expect(props.magic_writeback_reason).toBe('remote_401');
        expect(JSON.stringify(props)).not.toContain('private');
      });
      it('maps a backend 403 no_user_credential to its own reason, not remote_403', async () => {
        const props = await run(async () => { throw new RemoteCallError(403, { error: 'no_user_credential' }); });
        expect(props).toEqual(expect.objectContaining({ magic_writeback_outcome: 'unavailable', magic_writeback_reason: 'no_user_credential' }));
      });
      it('maps any other throw to client_exception', async () => {
        const props = await run(async () => { throw new Error('boom'); });
        expect(props.magic_writeback_reason).toBe('client_exception');
      });
      it('omits the reason for non-unavailable outcomes', async () => {
        const props = await run(async () => ({ outcome: 'source_changed' }));
        expect(props).not.toHaveProperty('magic_writeback_reason');
      });
    });
    it('keeps Original on a miss and does not repeat the optional request', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid);
      const wrapper = mountViewer();
      await flushPromises();
      const count = vi.mocked(callRemote).mock.calls.filter(([path]) => path === '/magic-writeback').length;
      await (wrapper.vm as any).initializeMagic();
      expect(vi.mocked(callRemote).mock.calls.filter(([path]) => path === '/magic-writeback')).toHaveLength(count);
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
      expect((wrapper.vm as any).magicActive).toBe(false);
      wrapper.unmount();
    });
    it('discards a delivered artifact when the viewer source changed during the request', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid);
      store.state.diagram.mermaidCode = PI_MAGIC_SYNTHETIC_SOURCE;
      let finish: (value: unknown) => void = () => {};
      vi.mocked(callRemote).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
      const wrapper = mountViewer();
      await flushPromises();
      store.state.diagram.mermaidCode = PI_MAGIC_SYNTHETIC_SOURCE + ' ';
      // Resolve the prior request before Vue starts the request for the new source.
      finish({ outcome: 'written', artifact: PI_MAGIC_SYNTHETIC_ARTIFACT });
      await flushPromises();
      expect(store.state.diagram.magic).toBeUndefined();
      expect((wrapper.vm as any).magicActive).toBe(false);
      wrapper.unmount();
    });
    it('rejects a delivered unsafe SVG and keeps Original', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid);
      store.state.diagram.mermaidCode = PI_MAGIC_SYNTHETIC_SOURCE;
      vi.mocked(callRemote).mockResolvedValue({ outcome: 'written', artifact: { ...PI_MAGIC_SYNTHETIC_ARTIFACT, svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>' } });
      const wrapper = mountViewer();
      await flushPromises();
      expect(store.state.diagram.magic).toBeUndefined();
      expect((wrapper.vm as any).magicActive).toBe(false);
      wrapper.unmount();
    });
    const source = 'graph LR\n  A-->B';
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><path d="M0 0L20 20"/></svg>';
    const mounted: ReturnType<typeof mount>[] = [];

    afterEach(async () => {
      // Stop shared-store watchers before the next test changes the artifact.
      // An earlier automatic display can still be pending under CI load and
      // otherwise report source_changed into the next test's analytics spy.
      mounted.splice(0).forEach((wrapper) => wrapper.unmount());
      await flushPromises();
      Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    });

    beforeEach(() => {
      Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
      store.commit('updateDiagramType', DiagramType.Mermaid);
      store.commit('updateMermaidCode', source);
      (window.forgeGlobal!.forgeContext!.extension as any).modal = { macroMode: 'fullscreen' };
    });

    async function mountMagic() {
      const wrapper = mount(GenericViewer, { global: { plugins: [store] }, slots: { default: '<div class="original-diagram">Original canvas</div>' } });
      mounted.push(wrapper);
      await flushPromises();
      return wrapper;
    }

    it('hides the version switch when the current diagram has no Magic artifact', async () => {
      const wrapper = await mountMagic();
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="original-toggle"]').exists()).toBe(false);
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'missing_artifact' }));
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_default_resolved', expect.objectContaining({ magic_default_result: 'original_unavailable' }));
      expect(vi.mocked(trackAnalyticsEvent)).not.toHaveBeenCalledWith('magic_view_failed', expect.anything());
      const assessment = vi.mocked(trackAnalyticsEvent).mock.calls.find(([name]) => name === 'magic_availability_checked')?.[1];
      expect(Object.keys(assessment ?? {}).sort()).toEqual(['feature_area', 'macro_type', 'magic_availability', 'surface']);
    });

    it('records one current availability and default outcome without repeating a validated assessment', async () => {
      store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'available' }));
      await vi.waitFor(() => expect((wrapper.vm as any).magicDefaultReported).toHaveLength(1));
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_default_resolved', expect.objectContaining({ magic_default_result: 'magic_shown' }));
      await (wrapper.vm as any).initializeMagic();
      expect((wrapper.vm as any).magicAvailabilityReported).toHaveLength(1);
      expect((wrapper.vm as any).magicDefaultReported).toHaveLength(1);
    });

    it('counts an available artifact with a saved Original view as Original preferred', async () => {
      const sourceHash = await sha256Hex(source);
      const previousContext = forgeRuntime.forgeContext;
      forgeRuntime.forgeContext = { ...window.forgeGlobal!.forgeContext, accountId: 'choice-user', cloudId: 'choice-site' };
      // Restore in finally: a leaked 'choice-site' cloudId breaks later tests
      // in this file (Copy diagram link) whenever an assertion here fails.
      try {
        expect(writeMagicPreference({ accountId: 'choice-user', cloudId: 'choice-site', contentId: '987654321', sourceHash }, 'original')).toBe(true);
        store.state.diagram.magic = { sourceHash, svg, rulesVersion: 'magic-v1', outcome: 'validated' };
        const wrapper = await mountMagic();
        await vi.waitFor(() => expect(wrapper.find('[data-testid="original-toggle"]').attributes('aria-pressed')).toBe('true'));
        await vi.waitFor(() => expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'available' })));
        // The default outcome follows an async feedback digest, so it can land
        // after the availability event under load.
        await vi.waitFor(() => expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_default_resolved', expect.objectContaining({ magic_default_result: 'original_preferred' })));
        expect((wrapper.vm as any).magicActive).toBe(false);
      } finally {
        forgeRuntime.forgeContext = previousContext;
      }
    });

    it('records an automatic verification failure as unavailable without a display error', async () => {
      store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: () => Promise.reject(new Error('digest unavailable')) } }, configurable: true });
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'check_failed' })));
      expect(wrapper.find('[data-testid="original-toggle"]').exists()).toBe(false);
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_default_resolved', expect.objectContaining({ magic_default_result: 'original_unavailable' }));
      expect(vi.mocked(trackAnalyticsEvent)).not.toHaveBeenCalledWith('magic_view_failed', expect.anything());
      Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    });

    it('hides the version switch when an artifact contains unsafe SVG', async () => {
      store.state.diagram.magic = { sourceHash: await sha256Hex(source),
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
        rulesVersion: 'magic-v1', outcome: 'validated' };
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'unsafe_svg' })));
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="original-toggle"]').exists()).toBe(false);
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
    });

    // Staged header (2026-10): the inline macro gets a single Refined toggle
    // (it used to be Fullscreen-only), with the same availability gate.
    describe('inline Refined toggle', () => {
      beforeEach(() => { (window as any).forgeGlobal.forgeContext.extension.modal = undefined; });

      it('stays absent inline when the diagram has no Magic artifact, without assessment events', async () => {
        const wrapper = await mountMagic();
        expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
        expect(wrapper.find('[data-testid="original-toggle"]').exists()).toBe(false);
        // An inline view of a plain Mermaid diagram is not a Magic assessment —
        // that would be one event per Mermaid page view.
        expect(vi.mocked(trackAnalyticsEvent)).not.toHaveBeenCalledWith('magic_availability_checked', expect.anything());
      });

      // Inline writeback (2026-10): staged refined layouts must reach viewers
      // who never open Fullscreen, without one request per inline page view.
      const writebackCalls = () => vi.mocked(callRemote).mock.calls.filter(([path]) => path === '/magic-writeback');
      const writebackEvents = () => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => String(name).startsWith('magic_writeback_'));

      it('requests a staged layout inline when the diagram has no artifact', async () => {
        await mountMagic();
        expect(writebackCalls()).toEqual([['/magic-writeback', 'POST', { contentId: '987654321' }]]);
        expect(Object.keys(localStorage).some(key => key.startsWith('zenuml.magicWriteback.v1:987654321:'))).toBe(true);
      });

      it('does not repeat the inline request on a remount within 24h', async () => {
        (await mountMagic()).unmount();
        await mountMagic();
        expect(writebackCalls()).toHaveLength(1);
      });

      it('requests again inline for a different source of the same diagram', async () => {
        (await mountMagic()).unmount();
        store.commit('updateMermaidCode', source + '\n  B-->C');
        await mountMagic();
        expect(writebackCalls()).toHaveLength(2);
      });

      it('falls back to per-mount dedup when storage throws', async () => {
        const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('denied'); });
        const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
        try {
          const first = await mountMagic();
          await (first.vm as any).initializeMagic();
          expect(writebackCalls()).toHaveLength(1);
          first.unmount();
          await mountMagic();
          expect(writebackCalls()).toHaveLength(2);
        } finally {
          getItem.mockRestore();
          setItem.mockRestore();
        }
      });

      it('reports nothing for an inline miss', async () => {
        await mountMagic();
        expect(writebackCalls()).toHaveLength(1);
        expect(writebackEvents()).toEqual([]);
      });

      it('shows the delivered refined layout inline and reports only completion', async () => {
        vi.mocked(callRemote).mockResolvedValue({ outcome: 'written', artifact: { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' } });
        const wrapper = await mountMagic();
        await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
        expect((wrapper.vm as any).magicActive).toBe(true);
        expect((wrapper.vm as any).magicAvailable).toBe(true);
        expect(writebackEvents()).toEqual([['magic_writeback_completed', expect.objectContaining({ surface: 'viewer', magic_writeback_outcome: 'written' })]]);
      });

      it('does not request from the chrome-less editor preview (hideHeader)', async () => {
        // Workspace.vue renders DiagramPortal -> GenericViewer with hide-header
        // while editing: every edited source would otherwise send a request.
        const wrapper = mount(GenericViewer, { props: { hideHeader: true }, global: { plugins: [store] }, slots: { default: '<div class="original-diagram">Original canvas</div>' } });
        mounted.push(wrapper);
        await flushPromises();
        expect(writebackCalls()).toHaveLength(0);
      });

      it('requests inline for a stale artifact', async () => {
        store.state.diagram.magic = { sourceHash: await sha256Hex(source + ' old'), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
        await mountMagic();
        await vi.waitFor(() => expect(writebackCalls()).toHaveLength(1));
      });

      it('shows a single pressed toggle inline for a valid artifact and toggles to Original', async () => {
        store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
        const wrapper = await mountMagic();
        await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
        const toggle = wrapper.find('[data-testid="magic-toggle"]');
        expect(toggle.classes()).toContain('viewer-refined-toggle');
        expect(toggle.attributes('aria-label')).toBe('Refined layout');
        expect(toggle.find('.viewer-btn-label').text()).toBe('Refined');
        expect(wrapper.find('[data-testid="original-toggle"]').exists()).toBe(false);
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_view_succeeded', expect.objectContaining({ surface: 'viewer', magic_activation: 'automatic' }));
        expect(callRemote).not.toHaveBeenCalledWith('/magic-writeback', expect.anything(), expect.anything());

        await toggle.trigger('click');
        await flushPromises();
        expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('false');
        expect(wrapper.find('.original-diagram').exists()).toBe(true);
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_view_restored', expect.objectContaining({ surface: 'viewer' }));

        await wrapper.find('[data-testid="magic-toggle"]').trigger('click');
        await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_view_requested', expect.objectContaining({ surface: 'viewer', magic_activation: 'manual' }));
      });

      it('shows the layout survey strip inline, thanks the voter, then retires it', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
          const wrapper = await mountMagic();
          await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-layout-feedback"]').exists()).toBe(true));
          const strip = wrapper.find('[data-testid="magic-layout-feedback"]');
          expect(strip.classes()).toContain('magic-inline-survey');
          expect(strip.text()).toContain('Which layout do you prefer?');
          expect(wrapper.find('[data-testid="magic-disclosure"]').exists()).toBe(false);

          await strip.findAll('button').find(b => b.text() === 'Original')!.trigger('click');
          expect(wrapper.find('[data-testid="magic-layout-feedback"]').text()).toContain('Thanks for sharing');
          expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_layout_feedback_submitted', expect.objectContaining({ surface: 'viewer', magic_layout_preference: 'original' }));

          await vi.advanceTimersByTimeAsync(4100);
          expect(wrapper.find('[data-testid="magic-layout-feedback"]').exists()).toBe(false);
        } finally {
          vi.useRealTimers();
        }
      });

      // The feedback is loaded twice: once when the artifact proves available,
      // again after the Magic view attaches. This viewer has no accountId, so
      // the vote has no storage key and lives only in the component. When the
      // second load landed after the click it re-read storage, found nothing,
      // and the survey came back after the thanks — the race that made the test
      // above fail about one run in ten under load. Forced here in that order.
      it('keeps a vote it could not store when the feedback reloads after the click', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        try {
          store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
          const wrapper = await mountMagic();
          await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-layout-feedback"]').exists()).toBe(true));

          await wrapper.find('[data-testid="magic-layout-feedback"]').findAll('button').find(b => b.text() === 'Original')!.trigger('click');
          // The store's own (reactive) artifact: loadMagicFeedback ignores any other.
          await (wrapper.vm as any).loadMagicFeedback(store.state.diagram.magic, store.state.diagram.mermaidCode);
          expect((wrapper.vm as any).magicPreviousFeedback).toBe('original');

          await vi.advanceTimersByTimeAsync(4100);
          expect(wrapper.find('[data-testid="magic-layout-feedback"]').exists()).toBe(false);
        } finally {
          vi.useRealTimers();
        }
      });
    });

    // Forge sends no user token on invokeRemote for guest and anonymous viewers,
    // so the writeback call can only fail for them. The viewer asks who it is
    // first (before the inline per-browser claim) and skips the backend.
    describe('guest and anonymous viewers', () => {
      const skipped = () => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'magic_writeback_skipped').map(([, props]) => props as any);
      const writebackCalls = () => vi.mocked(callRemote).mock.calls.filter(([path]) => path === '/magic-writeback');
      const writebackEventNames = () => vi.mocked(trackAnalyticsEvent).mock.calls.map(([name]) => String(name)).filter(name => name.startsWith('magic_writeback_'));
      const claimKeys = () => Object.keys(localStorage).filter(key => key.startsWith('zenuml.magicWriteback.v1:'));

      describe('inline', () => {
        beforeEach(() => { (window as any).forgeGlobal.forgeContext.extension.modal = undefined; });

        it.each([['guest', 'guest_viewer'], ['anonymous', 'anonymous_viewer']] as const)(
          'skips the backend for a %s viewer, reports it once and consumes the per-browser claim',
          async (kind, reason) => {
            vi.mocked(viewerAccountKind).mockResolvedValue(kind);
            const wrapper = await mountMagic();
            await vi.waitFor(() => expect(skipped()).toHaveLength(1));
            expect(skipped()[0]).toEqual({ feature_area: 'ai', surface: 'viewer', macro_type: 'mermaid', magic_writeback_reason: reason });
            expect(writebackCalls()).toHaveLength(0);
            expect(claimKeys()).toHaveLength(1);
            expect(writebackEventNames()).toEqual(['magic_writeback_skipped']);
            // Recorded as an attempt: a repeated readiness signal for the same
            // diagram+source in this iframe neither asks again nor re-reports.
            await (wrapper.vm as any).initializeMagic();
            await flushPromises();
            expect(skipped()).toHaveLength(1);
            expect(viewerAccountKind).toHaveBeenCalledTimes(1);
          },
        );

        // The skipped path shares the inline 24h per-browser claim with the
        // request path, so a guest reloading a 20-diagram page reports each
        // diagram once a day, not once per page view. The claim is taken before
        // the account lookup, so a repeat view costs no lookup either.
        it('consumes the claim, so the same browser neither re-reports nor re-asks within 24h', async () => {
          vi.mocked(viewerAccountKind).mockResolvedValue('guest');
          (await mountMagic()).unmount();
          await vi.waitFor(() => expect(skipped()).toHaveLength(1));
          await mountMagic();
          await flushPromises();
          expect(skipped()).toHaveLength(1);
          expect(writebackCalls()).toHaveLength(0);
          expect(viewerAccountKind).toHaveBeenCalledTimes(1);
          expect(claimKeys()).toHaveLength(1);
        });

        it('asks about the viewer account and tenant domain from the Forge context', async () => {
          const previousContext = forgeRuntime.forgeContext;
          forgeRuntime.forgeContext = { ...previousContext, ...window.forgeGlobal!.forgeContext, accountId: 'viewer-a' };
          try {
            await mountMagic();
            await vi.waitFor(() => expect(viewerAccountKind).toHaveBeenCalledWith({ accountId: 'viewer-a', clientDomain: 'example.atlassian.net' }));
          } finally {
            forgeRuntime.forgeContext = previousContext;
          }
        });

        it.each(['licensed', 'unknown'] as const)('still requests writeback for a %s viewer', async (kind) => {
          vi.mocked(viewerAccountKind).mockResolvedValue(kind);
          await mountMagic();
          await vi.waitFor(() => expect(writebackCalls()).toEqual([['/magic-writeback', 'POST', { contentId: '987654321' }]]));
          expect(skipped()).toHaveLength(0);
          expect(claimKeys()).toHaveLength(1);
        });

        it('does not look the viewer up from the chrome-less editor preview', async () => {
          vi.mocked(viewerAccountKind).mockResolvedValue('guest');
          const wrapper = mount(GenericViewer, { props: { hideHeader: true }, global: { plugins: [store] }, slots: { default: '<div class="original-diagram">Original canvas</div>' } });
          mounted.push(wrapper);
          await flushPromises();
          expect(viewerAccountKind).not.toHaveBeenCalled();
          expect(skipped()).toHaveLength(0);
        });
      });

      describe('fullscreen', () => {
        it('skips a guest viewer without a requested or completed event', async () => {
          vi.mocked(viewerAccountKind).mockResolvedValue('guest');
          await mountMagic();
          await vi.waitFor(() => expect(skipped()).toHaveLength(1));
          expect(skipped()[0]).toEqual({ feature_area: 'ai', surface: 'fullscreen', macro_type: 'mermaid', magic_writeback_reason: 'guest_viewer' });
          expect(writebackCalls()).toHaveLength(0);
          expect(writebackEventNames()).toEqual(['magic_writeback_skipped']);
        });

        it('skips an anonymous viewer the same way', async () => {
          vi.mocked(viewerAccountKind).mockResolvedValue('anonymous');
          await mountMagic();
          await vi.waitFor(() => expect(skipped()).toHaveLength(1));
          expect(skipped()[0]).toEqual(expect.objectContaining({ surface: 'fullscreen', magic_writeback_reason: 'anonymous_viewer' }));
          expect(writebackCalls()).toHaveLength(0);
          expect(writebackEventNames()).toEqual(['magic_writeback_skipped']);
        });

        it('still requests for a licensed viewer, with a requested event', async () => {
          await mountMagic();
          await vi.waitFor(() => expect(writebackCalls()).toHaveLength(1));
          expect(writebackEventNames()).toContain('magic_writeback_requested');
          expect(skipped()).toHaveLength(0);
        });
      });
    });

    it('switches prepared SVG into the capture viewport and restores Original without changing source', async () => {
      store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(true));
      await wrapper.find('[data-testid="magic-toggle"]').trigger('click');
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
      expect(wrapper.find('.screen-capture-content .diagram-viewport svg').exists()).toBe(true);
      expect(wrapper.find('.original-diagram').exists()).toBe(false);
      expect(store.state.diagram.mermaidCode).toBe(source);
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_view_succeeded', expect.objectContaining({ surface: 'fullscreen', macro_type: 'mermaid' }));
      await wrapper.find('[data-testid="original-toggle"]').trigger('click');
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
      expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('false');
      expect(wrapper.find('[data-testid="original-toggle"]').attributes('aria-pressed')).toBe('true');
      expect(wrapper.find('[data-testid="magic-toggle"]').text()).toBe('Refined layout');
      expect(wrapper.find('[data-testid="magic-toggle"]').attributes('title')).toBe('Layout refined with AI.');
      expect(wrapper.find('[data-testid="original-toggle"]').text()).toBe('Original layout');
      expect(wrapper.find('[data-testid="original-toggle"]').attributes('title')).toBe('Show original layout');
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_view_restored', expect.anything());
    });

    it('keeps comparative feedback unselected until a vote in either view', async () => {
      (window.forgeGlobal!.forgeContext as any).accountId = 'feedback-user';
      (window.forgeGlobal!.forgeContext as any).cloudId = 'feedback-site';
      store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
      const choices = () => wrapper.findAll('[data-testid="magic-layout-feedback"] button');
      expect(wrapper.find('[data-testid="magic-layout-feedback"]').text()).toContain('Which layout do you prefer?');
      expect(choices().map(button => button.text())).toEqual(['Refined', 'Original', 'No preference']);
      expect(choices().map(button => button.attributes('aria-pressed'))).toEqual(['false', 'false', 'false']);
      await wrapper.find('[data-testid="original-toggle"]').trigger('click');
      expect(wrapper.find('[data-testid="magic-layout-feedback"]').exists()).toBe(true);
      expect(choices().map(button => button.attributes('aria-pressed'))).toEqual(['false', 'false', 'false']);
      expect(vi.mocked(trackAnalyticsEvent)).not.toHaveBeenCalledWith('magic_layout_feedback_submitted', expect.anything());
      await choices()[0].trigger('click');
      expect(wrapper.find('[data-testid="original-toggle"]').attributes('aria-pressed')).toBe('true');
      expect(choices().map(button => button.attributes('aria-pressed'))).toEqual(['true', 'false', 'false']);
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_layout_feedback_submitted', expect.objectContaining({ magic_layout_preference: 'magic' }));
      await choices()[2].trigger('click');
      expect(choices().map(button => button.attributes('aria-pressed'))).toEqual(['false', 'false', 'true']);
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_layout_feedback_updated', expect.objectContaining({ magic_layout_preference: 'no_preference' }));
      await wrapper.find('[data-testid="magic-toggle"]').trigger('click');
      await flushPromises();
      expect(choices().map(button => button.attributes('aria-pressed'))).toEqual(['false', 'false', 'true']);
      wrapper.unmount();
      const reopened = await mountMagic();
      await vi.waitFor(() => expect(reopened.find('[data-testid="magic-layout-feedback"]').exists()).toBe(true));
      expect(reopened.findAll('[data-testid="magic-layout-feedback"] button').map(button => button.attributes('aria-pressed')))
        .toEqual(['false', 'false', 'false']);
    });

    it('loads the actual Pi-produced artifact from a raw-body JSON round trip and rejects a stale edit', async () => {
      // Confluence custom content stores the Diagram body as JSON. Exercise that
      // shape without writing to a tenant or substituting a hand-drawn SVG.
      const rawBody = JSON.stringify({
        diagramType: DiagramType.Mermaid,
        mermaidCode: PI_MAGIC_SYNTHETIC_SOURCE,
        magic: PI_MAGIC_SYNTHETIC_ARTIFACT,
      });
      const loaded = JSON.parse(rawBody);
      expect(await sha256Hex(loaded.mermaidCode)).toBe(PI_MAGIC_SYNTHETIC_ARTIFACT.sourceHash);
      store.commit('updateMermaidCode', loaded.mermaidCode);
      store.state.diagram.magic = loaded.magic;
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(true));
      await wrapper.find('[data-testid="magic-toggle"]').trigger('click');
      await vi.waitFor(() => {
        expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true');
        expect(wrapper.find('.screen-capture-content .diagram-viewport marker#arrow').exists()).toBe(true);
      });
      expect(wrapper.find('.screen-capture-content .diagram-viewport').text()).toContain('Start');
      expect(wrapper.find('.screen-capture-content .diagram-viewport').text()).toContain('Finish');
      await wrapper.find('[data-testid="original-toggle"]').trigger('click');
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
      expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('false');
      store.commit('updateMermaidCode', loaded.mermaidCode + ' ');
      await flushPromises();
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
      expect(wrapper.find('[data-testid="original-toggle"]').exists()).toBe(false);
      expect(wrapper.find('.screen-capture-content .diagram-viewport marker#arrow').exists()).toBe(false);
    });

    it('rejects stale artifacts, and resets active Magic on source or type change', async () => {
      store.state.diagram.magic = { sourceHash: await sha256Hex(source + ' '), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'stale_source' })));
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'stale_source' }));
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_default_resolved', expect.objectContaining({ magic_default_result: 'original_unavailable' }));
      expect(vi.mocked(trackAnalyticsEvent)).not.toHaveBeenCalledWith('magic_view_failed', expect.objectContaining({ magic_failure_reason: 'stale_source' }));
      store.state.diagram.magic = { sourceHash: await sha256Hex(source), svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(true));
      await wrapper.find('[data-testid="magic-toggle"]').trigger('click');
      await vi.waitFor(() => {
        expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true');
        expect(wrapper.find('.diagram-viewport svg').exists()).toBe(true);
      });
      store.commit('updateMermaidCode', source + '\n');
      await flushPromises();
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
      store.commit('updateDiagramType', DiagramType.Sequence);
      await flushPromises();
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
    });

    it('ignores a validation result that arrives after the source changes', async () => {
      const hash = await sha256Hex(source);
      store.state.diagram.magic = { sourceHash: hash, svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      const wrapper = await mountMagic();
      await vi.waitFor(() => expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-pressed')).toBe('true'));
      await wrapper.find('[data-testid="original-toggle"]').trigger('click');
      let releaseDigest!: (value: ArrayBuffer) => void;
      const digest = new Promise<ArrayBuffer>(resolve => { releaseDigest = resolve; });
      Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: () => digest } }, configurable: true });
      await wrapper.find('[data-testid="magic-toggle"]').trigger('click');
      expect(wrapper.find('[data-testid="magic-toggle"]').attributes('aria-busy')).toBe('true');
      store.commit('updateMermaidCode', source + '\n');
      await flushPromises();
      releaseDigest(Uint8Array.from(Buffer.from(hash, 'hex')).buffer);
      await flushPromises();
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
      expect(wrapper.find('.diagram-viewport svg').exists()).toBe(false);
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('magic_view_failed', expect.objectContaining({ magic_failure_reason: 'source_changed' }));
      Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    });

    it('drops an automatic validation result after source changes before it resolves', async () => {
      const hash = await sha256Hex(source);
      store.state.diagram.magic = { sourceHash: hash, svg, rulesVersion: 'magic-v1', outcome: 'validated' };
      let releaseDigest!: (value: ArrayBuffer) => void;
      const digest = new Promise<ArrayBuffer>(resolve => { releaseDigest = resolve; });
      const digestOnce = vi.fn().mockImplementationOnce(() => digest)
        .mockImplementation((...args: Parameters<typeof webcrypto.subtle.digest>) => webcrypto.subtle.digest(...args));
      Object.defineProperty(globalThis, 'crypto', { value: { subtle: { digest: digestOnce } }, configurable: true });
      const wrapper = await mountMagic();
      expect(wrapper.find('[data-testid="magic-toggle"]').exists()).toBe(false);
      store.commit('updateMermaidCode', source + '\n');
      releaseDigest(Uint8Array.from(Buffer.from(hash, 'hex')).buffer);
      await flushPromises();
      expect(wrapper.find('.original-diagram').exists()).toBe(true);
      expect(wrapper.find('.diagram-viewport svg').exists()).toBe(false);
      expect(vi.mocked(trackAnalyticsEvent)).not.toHaveBeenCalledWith('magic_availability_checked', expect.objectContaining({ magic_availability: 'available' }));
      expect(vi.mocked(trackAnalyticsEvent)).not.toHaveBeenCalledWith('magic_default_resolved', expect.objectContaining({ magic_default_result: 'magic_shown' }));
      Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
    });
  });

  describe('layout', () => {
    it('renders the viewer frame with the title and the slot content', () => {
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        slots: { default: '<div class="diagram-stub">slot</div>' },
      })
      expect(wrapper.find('.viewer-frame').exists()).toBe(true)
      expect(wrapper.find('.viewer-title').text()).toBe('Login flow')
      expect(wrapper.find('.diagram-stub').exists()).toBe(true)
      expect(wrapper.find('.screen-capture-content').exists()).toBe(true)
    })

    it('emits export capture mode synchronously on every open and close', () => {
      const wrapper = mountViewer()
      wrapper.vm.showExportModal = true
      expect(wrapper.emitted('capture-mode-change')).toEqual([[true]])
      wrapper.vm.showExportModal = false
      expect(wrapper.emitted('capture-mode-change')).toEqual([[true], [false]])
      wrapper.unmount()
    })

    it('adds adjacent layout only when a sidebar slot is supplied', () => {
      const plain = mountViewer()
      expect(plain.find('.viewer-body').classes()).not.toContain('viewer-body--with-sidebar')
      plain.unmount()
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        slots: {
          default: '<div class="diagram-stub">diagram</div>',
          'viewer-actions': '<button class="extra-action">Highlights</button>',
          'viewer-sidebar': '<aside class="extra-sidebar">Feedback</aside>',
        },
      })
      expect(wrapper.find('.viewer-top-actions .extra-action').exists()).toBe(true)
      expect(wrapper.find('.viewer-body').classes()).toContain('viewer-body--with-sidebar')
      expect(wrapper.find('.extra-sidebar').element.previousElementSibling?.classList.contains('viewer-surface')).toBe(true)
      expect(wrapper.find('.screen-capture-content .diagram-stub').exists()).toBe(true)
      wrapper.unmount()
    })

    it('leads the More menu with the viewer-more-menu-start slot and keeps it in the keyboard order', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, {
        attachTo: document.body,
        global: { plugins: [store] },
        slots: {
          default: '<div class="diagram-stub">diagram</div>',
          'viewer-more-menu-start': '<template #viewer-more-menu-start="{ close }"><button type="button" role="menuitemcheckbox" aria-checked="true" class="overflow-menu-item lead-item" @click="close()">Relationship highlights</button></template>',
        },
      })
      await flushPromises()
      await openMoreMenu(wrapper)
      const lead = wrapper.find('.viewer-act-more .lead-item')
      expect(lead.exists()).toBe(true)
      expect(lead.element.nextElementSibling?.getAttribute('role')).toBe('separator')
      expect(wrapper.findAll('.viewer-act-more [role="menuitem"]').length).toBeGreaterThan(0)
      expect(document.activeElement).toBe(lead.element)
      await wrapper.find('.viewer-act-more [role="menu"]').trigger('keydown', { key: 'ArrowDown' })
      expect(document.activeElement?.getAttribute('role')).toBe('menuitem')
      await wrapper.find('.viewer-act-more [role="menu"]').trigger('keydown', { key: 'ArrowUp' })
      expect(document.activeElement).toBe(lead.element)
      await lead.trigger('click')
      expect(wrapper.find('.viewer-act-more [role="menu"]').exists()).toBe(false)
      wrapper.unmount()
    })

    it('falls back to a default title when the diagram has no title', () => {
      store.state.diagram.title = ''
      const wrapper = mountViewer()
      expect(wrapper.find('.viewer-title').text()).toBe('Untitled diagram')
    })

    it('shows the default title instead of a saved model refusal, and records it once', async () => {
      store.state.diagram.title = 'Please provide the DSL that describes your flowchart and I will suggest a tit'
      await flushPromises()
      // Viewers left mounted by earlier tests share the store; count only this mount.
      vi.mocked(trackAnalyticsEvent).mockClear()
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('.viewer-title').text()).toBe('Untitled diagram')
      const hidden = vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'saved_refusal_title_hidden')
      expect(hidden).toEqual([['saved_refusal_title_hidden', expect.objectContaining({ feature_area: 'ai', surface: 'viewer' })]])
      wrapper.unmount()
    })

    it('reveals top + bottom edges on mouseenter and hides on mouseleave', async () => {
      const wrapper = mountViewer()
      const surface = wrapper.find('.viewer-surface')
      expect(surface.classes()).not.toContain('viewer-surface--hover')

      await surface.trigger('mouseenter')
      expect(surface.classes()).toContain('viewer-surface--hover')

      await surface.trigger('mouseleave')
      expect(surface.classes()).not.toContain('viewer-surface--hover')
    })

    it('skips the viewer chrome when hideHeader is true', () => {
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { hideHeader: true },
        slots: { default: '<div class="diagram-stub" />' },
      })
      expect(wrapper.find('.viewer-frame').exists()).toBe(false)
      expect(wrapper.find('.viewer-header-zoom').exists()).toBe(false)
      expect(wrapper.find('.screen-capture-content').exists()).toBe(true)
      expect(wrapper.find('.diagram-stub').exists()).toBe(true)
    })

    it('mounts a renderer zoom toolbar in the header and leaves editor preview controls floating', async () => {
      const toolbar = () => h(DiagramViewportToolbar, { label: 'Mermaid', macroType: 'mermaid' })
      const inline = mount(GenericViewer, {
        attachTo: document.body,
        global: { plugins: [store] },
        slots: { default: toolbar },
      })
      try {
        await flushPromises()
        const headerToolbar = inline.find('.viewer-header-zoom [role="toolbar"]')
        expect(headerToolbar.exists()).toBe(true)
        expect(headerToolbar.attributes('aria-label')).toBe('Mermaid zoom controls')
        expect(headerToolbar.findAll('button').map(button => button.attributes('aria-label'))).toEqual([
          'Zoom out', 'Zoom in',
        ])
      } finally {
        inline.unmount()
      }

      const editor = mount(GenericViewer, {
        attachTo: document.body,
        props: { hideHeader: true },
        global: { plugins: [store] },
        slots: { default: toolbar },
      })
      try {
        await flushPromises()
        expect(editor.find('.viewer-header-zoom').exists()).toBe(false)
        expect(editor.find('.diagram-viewport-toolbar').exists()).toBe(true)
        expect(editor.find('.diagram-viewport-toolbar').findAll('button').map(button => button.attributes('aria-label'))).toEqual([
          'Zoom out', 'Zoom in',
        ])
      } finally {
        editor.unmount()
      }
    })
  })

  // The fullscreen viewer modal mounts DiagramPortal with autoResize=false, so
  // GenericViewer's `wide` prop is false and the frame is `.viewer-frame--auto`
  // (width: fit-content). ONLY mermaid breaks there: its SVG is width:100% with no
  // intrinsic px, so in a shrink-to-fit parent it collapses to the CSS default 300px.
  // sequence (ZenUML, explicit px) and plantuml (explicit px) wrap correctly and stay
  // centered — forcing them wide would left-align them. So the fix is mermaid-scoped.
  describe('fullscreen width (mermaid-scoped)', () => {
    const setFullscreen = (on: boolean) => {
      ;(window as any).forgeGlobal = on
        ? { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } }
        : undefined
    }
    afterEach(() => { delete (window as any).forgeGlobal })

    it('forces the frame full-width in fullscreen for MERMAID (the type that collapses)', () => {
      setFullscreen(true)
      store.commit('updateDiagramType', DiagramType.Mermaid)
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { wide: false },
        slots: { default: '<div class="diagram-stub" />' },
      })
      const frame = wrapper.find('.viewer-frame')
      expect(frame.classes()).toContain('viewer-frame--wide')
      expect(frame.classes()).not.toContain('viewer-frame--auto')
    })

    // Regression guard: sequence/plantuml don't collapse, so they must stay
    // fit-content (centered) in fullscreen — NOT forced wide (which left-aligns them).
    it('keeps SEQUENCE fit-content (auto) in fullscreen — must not be forced wide', () => {
      setFullscreen(true)
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { wide: false },
        slots: { default: '<div class="diagram-stub" />' },
      })
      const frame = wrapper.find('.viewer-frame')
      expect(frame.classes()).toContain('viewer-frame--auto')
      expect(frame.classes()).not.toContain('viewer-frame--wide')
    })

    it('keeps the frame fit-content (auto) on the inline page when not fullscreen and wide is false', () => {
      setFullscreen(false)
      store.commit('updateDiagramType', DiagramType.Mermaid)
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { wide: false },
        slots: { default: '<div class="diagram-stub" />' },
      })
      const frame = wrapper.find('.viewer-frame')
      expect(frame.classes()).toContain('viewer-frame--auto')
      expect(frame.classes()).not.toContain('viewer-frame--wide')
    })
  })

  // ZEN fullscreen-fit follow-up: .viewer-frame had no height rule, so a
  // diagram shorter than the fullscreen viewport left most of the screen a
  // bare void beneath it. viewer-frame--fullscreen ties the frame to the
  // viewport height regardless of diagram type/width (isWide is orthogonal).
  describe('fullscreen height (all diagram types)', () => {
    const setFullscreen = (on: boolean) => {
      ;(window as any).forgeGlobal = on
        ? { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } }
        : undefined
    }
    afterEach(() => { delete (window as any).forgeGlobal })

    it('applies viewer-frame--fullscreen in fullscreen mode', () => {
      setFullscreen(true)
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { wide: false },
        slots: { default: '<div class="diagram-stub" />' },
      })
      expect(wrapper.find('.viewer-frame').classes()).toContain('viewer-frame--fullscreen')
    })

    // The debug strip stacks above .viewer-frame. With the frame at
    // min-height:100vh the page would exceed the viewport and scroll, and the
    // strip covers the top of a surface meant to show the diagram large.
    // jsdom has window.self === window.top, so Debug's own gate is open here
    // and these assertions exercise the isFullscreenMode gate specifically.
    it('hides the debug strip in fullscreen', () => {
      setFullscreen(true)
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { wide: false },
        slots: { default: '<div class="diagram-stub" />' },
      })
      expect(wrapper.find('[aria-label="Debug information"]').exists()).toBe(false)
    })

    it('keeps the debug strip on the inline page', () => {
      setFullscreen(false)
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { wide: false },
        slots: { default: '<div class="diagram-stub" />' },
      })
      expect(wrapper.find('[aria-label="Debug information"]').exists()).toBe(true)
    })

    it('does not apply viewer-frame--fullscreen on the inline (non-fullscreen) page', () => {
      setFullscreen(false)
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        props: { wide: false },
        slots: { default: '<div class="diagram-stub" />' },
      })
      expect(wrapper.find('.viewer-frame').classes()).not.toContain('viewer-frame--fullscreen')
    })
  })

  describe('top-edge actions', () => {
    it('emits edit on the EventBus when Edit is clicked', async () => {
      const spy = vi.spyOn(EventBus, '$emit')
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      await wrapper.find('button[aria-label="Edit"]').trigger('click')
      expect(spy).toHaveBeenCalledWith('edit')
    })

    it('emits fullscreen on the EventBus when Fullscreen is clicked', async () => {
      const spy = vi.spyOn(EventBus, '$emit')
      const wrapper = mountViewer()
      await wrapper.find('button[aria-label="Fullscreen"]').trigger('click')
      expect(spy).toHaveBeenCalledWith('fullscreen')
    })

    it('fires fullscreen_opened Mixpanel event with macro_type when Fullscreen is clicked', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid)
      const wrapper = mountViewer()
      await wrapper.find('button[aria-label="Fullscreen"]').trigger('click')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('fullscreen_opened', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: 'mermaid',
        entry_point: 'page_view',
      })
    })
  })

  // #1608 F2: Graph, OpenAPI and Embed viewers mount before their content
  // arrives (bootstrapForgeViewer sets 'loading', then fetches). The row
  // painted then lacks page nav, zoom and Edit, and is laid out again when
  // they arrive, so a More menu opened on it ends up past the frame edge.
  describe('header actions before the content arrives (#1608 F2)', () => {
    afterEach(() => { store.state.diagramLoadComplete = false })

    it('holds the actions while the viewer content is loading, and shows them when it arrives', async () => {
      store.state.viewerLoadState = 'loading'
      store.state.diagramLoadComplete = false
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-frame').classes()).toContain('viewer-frame--content-pending')
      store.state.diagramLoadComplete = true
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-frame').classes()).not.toContain('viewer-frame--content-pending')
    })

    it.each([
      ['a content load that failed', 'failed_with_source', false],
      ['content from the cache, before the state is set', 'loading', true],
      ['a ready viewer', 'ready', false],
      ['a surface that never loads through the viewer bootstrap', null, false],
    ] as const)('shows the actions for %s', async (_name, state, complete) => {
      store.state.viewerLoadState = state
      store.state.diagramLoadComplete = complete
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-frame').classes()).not.toContain('viewer-frame--content-pending')
    })
  })

  // viewer_source_opened must say where the panel was opened. The surface
  // property stays 'viewer' in both places (existing reports filter on it),
  // so the split lives in is_fullscreen.
  describe('viewer_source_opened location', () => {
    afterEach(() => {
      if ((window as any).forgeGlobal?.forgeContext?.extension) {
        delete (window as any).forgeGlobal.forgeContext.extension.modal
      }
    })

    const openSource = async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid)
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      vi.mocked(trackAnalyticsEvent).mockClear()
      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      return vi.mocked(trackAnalyticsEvent).mock.calls.find(([name]) => name === 'viewer_source_opened')?.[1]
    }

    it('sends is_fullscreen: false from the inline viewer', async () => {
      const props = await openSource()
      expect(props).toEqual(expect.objectContaining({ surface: 'viewer', macro_type: 'mermaid', is_fullscreen: false }))
    })

    it('sends is_fullscreen: true from the Fullscreen viewer', async () => {
      ;(window as any).forgeGlobal ??= {}
      ;(window as any).forgeGlobal.forgeContext ??= {}
      ;(window as any).forgeGlobal.forgeContext.extension ??= {}
      ;(window as any).forgeGlobal.forgeContext.extension.modal = { macroMode: 'fullscreen' }
      const props = await openSource()
      expect(props).toEqual(expect.objectContaining({ surface: 'viewer', macro_type: 'mermaid', is_fullscreen: true }))
    })
  })

  // Inline title rename: rename a diagram from the viewer's top edge without
  // opening the editor modal. Same gate as the Edit button; persistence is
  // renameDiagramTitle (mocked above).
  describe('inline title rename', () => {
    const renameMock = vi.mocked(renameDiagramTitle)
    const titleButton = (w: ReturnType<typeof mountViewer>) => w.find('[data-testid="viewer-title-rename"]')
    const titleInput = (w: ReturnType<typeof mountViewer>) => w.find('[data-testid="viewer-title-input"]')
    const openRename = async () => {
      const wrapper = mountViewer()
      await flushPromises()
      await titleButton(wrapper).trigger('click')
      return wrapper
    }

    // The viewer resolves its account from the memoised Forge context; the
    // bridge mock above carries no accountId, which the gate reads as an
    // anonymous visitor. Give these tests a signed-in viewer and put the
    // previous context back afterwards (same pattern as the Magic tests).
    let previousContext: typeof forgeRuntime.forgeContext
    beforeEach(() => {
      renameMock.mockReset()
      renameMock.mockResolvedValue({ ok: true, id: '987654321', durationMs: 42 } as any)
      previousContext = forgeRuntime.forgeContext
      forgeRuntime.forgeContext = { ...previousContext, ...window.forgeGlobal!.forgeContext, accountId: 'rename-user' }
    })
    afterEach(() => {
      forgeRuntime.forgeContext = previousContext
    })

    it('renders the rename control on a Mermaid diagram too', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid)
      store.state.diagram.mermaidCode = 'sequenceDiagram\n  A->>B: hi'
      const wrapper = mountViewer()
      await flushPromises()
      expect(titleButton(wrapper).exists()).toBe(true)
      expect(wrapper.find('span.viewer-title').exists()).toBe(false)
    })

    it('renders the title as a rename control when the diagram is editable custom content', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      expect(titleButton(wrapper).exists()).toBe(true)
      expect(titleButton(wrapper).text()).toBe('Login flow')
      // The layout tests above keep reading the title through .viewer-title.
      expect(wrapper.find('.viewer-title').text()).toBe('Login flow')
      expect(titleInput(wrapper).exists()).toBe(false)
      // Exactly one title on screen: the control REPLACES the plain span
      // (caught live in Storybook — a stray v-if between the chain's
      // branches rendered both).
      expect(wrapper.find('span.viewer-title').exists()).toBe(false)
      expect(wrapper.findAll('.viewer-title')).toHaveLength(1)
    })

    it.each([
      ['a cross-page copy', () => { store.state.diagram.isCopy = true; store.state.diagram.copyReason = 'cross-page' }],
      ['a snapshot fallback', () => { store.state.diagram.snapshotFallback = true }],
      ['a non custom-content source', () => { store.state.diagram.source = DataSource.ContentProperty }],
      ['the fullscreen modal', () => { (window as any).forgeGlobal.forgeContext.extension.modal = { macroMode: 'fullscreen' } }],
      ['an embed macro', () => { (window as any).forgeGlobal.forgeContext.moduleKey = 'zenuml-embed-macro' }],
      ['a failed load', () => { store.state.viewerLoadState = 'failed_with_source' }],
      // First rollout is the sequence and Mermaid macros: the other types keep
      // the editor as the one place to rename until the control has proven
      // itself there.
      ['a PlantUML diagram', () => { store.commit('updateDiagramType', DiagramType.PlantUml) }],
      ['a Graph diagram', () => { store.commit('updateDiagramType', DiagramType.Graph) }],
      // No accountId in the Forge context = anonymous visitor of a public page:
      // the bridge PUT can only fail for them, so the control is not offered.
      ['an anonymous viewer', () => { forgeRuntime.forgeContext = { ...forgeRuntime.forgeContext, accountId: undefined } }],
    ])('renders a plain title with no rename control for %s', async (_label, arrange) => {
      arrange()
      const wrapper = mountViewer()
      await flushPromises()
      expect(titleButton(wrapper).exists()).toBe(false)
      expect(wrapper.find('span.viewer-title').exists()).toBe(true)
    })

    it('hides the rename control when hideEdit is set', async () => {
      const wrapper = mount(GenericViewer, { global: { plugins: [store] }, props: { hideEdit: true } })
      await flushPromises()
      expect(titleButton(wrapper).exists()).toBe(false)
      expect(wrapper.find('span.viewer-title').exists()).toBe(true)
    })

    it('opens an input prefilled with the current title and fires viewer_rename_started', async () => {
      const wrapper = await openRename()
      const input = titleInput(wrapper)
      expect(input.exists()).toBe(true)
      expect((input.element as HTMLInputElement).value).toBe('Login flow')
      expect(input.attributes('maxlength')).toBe('255')
      expect(titleButton(wrapper).exists()).toBe(false)
      expect(wrapper.find('span.viewer-title').exists()).toBe(false)
      expect(wrapper.findAll('.viewer-title')).toHaveLength(1)
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_rename_started', expect.objectContaining({
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: 'sequence',
        custom_content_id: '987654321',
      }))
      expect(renameMock).not.toHaveBeenCalled()
    })

    it('Enter with a new title persists it, updates the store, closes the input and fires viewer_rename_succeeded', async () => {
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('  Checkout flow  ')
      await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
      await flushPromises()

      expect(renameMock).toHaveBeenCalledTimes(1)
      expect(renameMock).toHaveBeenCalledWith(expect.objectContaining({
        customContentId: '987654321',
        title: 'Checkout flow',
        macroType: 'sequence',
      }))
      expect(store.state.diagram.title).toBe('Checkout flow')
      expect(titleInput(wrapper).exists()).toBe(false)
      expect(wrapper.find('.viewer-title').text()).toBe('Checkout flow')
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_rename_succeeded', expect.objectContaining({
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: 'sequence',
        custom_content_id: '987654321',
        content_id: '987654321',
        save_duration_ms: 42,
      }))
    })

    it('blur commits the draft the same way Enter does', async () => {
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('Checkout flow')
      await titleInput(wrapper).trigger('blur')
      await flushPromises()
      expect(renameMock).toHaveBeenCalledTimes(1)
      expect(store.state.diagram.title).toBe('Checkout flow')
      expect(titleInput(wrapper).exists()).toBe(false)
    })

    it('Escape leaves edit mode without a write, keeps the old title and fires viewer_rename_cancelled (escape)', async () => {
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('Half typed')
      await titleInput(wrapper).trigger('keydown', { key: 'Escape' })
      await flushPromises()
      expect(renameMock).not.toHaveBeenCalled()
      expect(store.state.diagram.title).toBe('Login flow')
      expect(titleInput(wrapper).exists()).toBe(false)
      expect(titleButton(wrapper).text()).toBe('Login flow')
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_rename_cancelled', expect.objectContaining({
        surface: 'viewer',
        rename_exit_reason: 'escape',
      }))
    })

    it('committing the unchanged title does not write and fires viewer_rename_cancelled (unchanged)', async () => {
      const wrapper = await openRename()
      await titleInput(wrapper).setValue(' Login flow ')
      await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(renameMock).not.toHaveBeenCalled()
      expect(titleInput(wrapper).exists()).toBe(false)
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_rename_cancelled', expect.objectContaining({
        rename_exit_reason: 'unchanged',
      }))
    })

    it('Enter with a blank title shows the error state and stays in edit mode without writing', async () => {
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('   ')
      await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(renameMock).not.toHaveBeenCalled()
      expect(titleInput(wrapper).exists()).toBe(true)
      expect(titleInput(wrapper).classes()).toContain('viewer-title-input--error')
      expect(store.state.diagram.title).toBe('Login flow')
      expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('viewer_rename_cancelled', expect.anything())
    })

    it('blur with a blank title leaves edit mode, keeps the previous title and fires viewer_rename_cancelled (empty)', async () => {
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('')
      await titleInput(wrapper).trigger('blur')
      await flushPromises()
      expect(renameMock).not.toHaveBeenCalled()
      expect(titleInput(wrapper).exists()).toBe(false)
      expect(store.state.diagram.title).toBe('Login flow')
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_rename_cancelled', expect.objectContaining({
        rename_exit_reason: 'empty',
      }))
    })

    // Where the opening click landed and whether the field was touched ride on
    // every rename event, so a cancel can be split into "clicked and typed
    // nothing" vs "typed, then left". A mouse click has event.detail >= 1; a
    // click synthesised by Enter/Space on the focused button has detail 0.
    describe('rename_trigger and had_input', () => {
      const lastCall = (name: string) => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === name).at(-1)?.[1]
      // VTU's trigger() cannot set the read-only UIEvent.detail; dispatch a real one.
      const clickWithDetail = async (wrapper: ReturnType<typeof mountViewer>, selector: string, detail: number) => {
        wrapper.find(selector).element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }))
        await flushPromises()
      }
      const openBy = async (selector: string, detail: number) => {
        const wrapper = mountViewer()
        await flushPromises()
        await clickWithDetail(wrapper, selector, detail)
        return wrapper
      }

      it.each([
        ['title_text', '[data-testid="viewer-title-rename"] .viewer-title-text', 1],
        ['pencil', '[data-testid="viewer-title-rename"] .viewer-title-pencil', 1],
        ['title_edge', '[data-testid="viewer-title-rename"]', 1],
        ['keyboard', '[data-testid="viewer-title-rename"]', 0],
      ])('records rename_trigger=%s on started and on the cancel', async (trigger, selector, detail) => {
        const wrapper = await openBy(selector, detail)
        expect(lastCall('viewer_rename_started')).toEqual(expect.objectContaining({ rename_trigger: trigger, had_input: false }))
        await titleInput(wrapper).trigger('keydown', { key: 'Escape' })
        expect(lastCall('viewer_rename_cancelled')).toEqual(expect.objectContaining({
          rename_trigger: trigger,
          had_input: false,
          rename_exit_reason: 'escape',
        }))
      })

      it('records had_input=true once the field changed, and carries both on succeeded', async () => {
        const wrapper = await openBy('[data-testid="viewer-title-rename"] .viewer-title-text', 1)
        await titleInput(wrapper).setValue('Checkout flow')
        await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
        await flushPromises()
        expect(lastCall('viewer_rename_succeeded')).toEqual(expect.objectContaining({ rename_trigger: 'title_text', had_input: true }))
      })

      it('a blank blur is had_input=true (the text was deleted)', async () => {
        const wrapper = await openBy('[data-testid="viewer-title-rename"] .viewer-title-pencil', 1)
        await titleInput(wrapper).setValue('')
        await titleInput(wrapper).trigger('blur')
        expect(lastCall('viewer_rename_cancelled')).toEqual(expect.objectContaining({
          rename_trigger: 'pencil',
          had_input: true,
          rename_exit_reason: 'empty',
        }))
      })

      it('records had_copy=false by default and true after a copy in the field', async () => {
        const wrapper = await openBy('[data-testid="viewer-title-rename"] .viewer-title-text', 1)
        expect(lastCall('viewer_rename_started')).toEqual(expect.objectContaining({ had_copy: false }))
        await titleInput(wrapper).trigger('copy')
        await titleInput(wrapper).trigger('keydown', { key: 'Escape' })
        expect(lastCall('viewer_rename_cancelled')).toEqual(expect.objectContaining({
          rename_trigger: 'title_text',
          had_input: false,
          had_copy: true,
        }))
        await clickWithDetail(wrapper, '[data-testid="viewer-title-rename"] .viewer-title-text', 1)
        expect(lastCall('viewer_rename_started')).toEqual(expect.objectContaining({ had_copy: false }))
      })

      it('carries both on failed, and a second start resets had_input', async () => {
        renameMock.mockResolvedValueOnce({ ok: false, reason: 'save_error', durationMs: 7, error: new Error('403') } as any)
        const wrapper = await openBy('[data-testid="viewer-title-rename"]', 0)
        await titleInput(wrapper).setValue('Checkout flow')
        await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
        await flushPromises()
        expect(lastCall('viewer_rename_failed')).toEqual(expect.objectContaining({ rename_trigger: 'keyboard', had_input: true }))
        await clickWithDetail(wrapper, '[data-testid="viewer-title-rename"] .viewer-title-text', 1)
        expect(lastCall('viewer_rename_started')).toEqual(expect.objectContaining({ rename_trigger: 'title_text', had_input: false }))
      })
    })

    it('disables the input AND the Edit button while the write is in flight, and ignores a blur during it', async () => {
      let resolve!: (v: unknown) => void
      renameMock.mockReturnValue(new Promise((r) => { resolve = r }) as any)
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('Checkout flow')
      await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
      await wrapper.vm.$nextTick()
      expect(titleInput(wrapper).exists()).toBe(true)
      expect(titleInput(wrapper).attributes('disabled')).toBeDefined()
      // The editor modal would boot on the pre-rename body and its later save
      // would reinstate the old title — so Edit waits for the PUT.
      expect(wrapper.find('button[aria-label="Edit"]').attributes('disabled')).toBeDefined()
      await titleInput(wrapper).trigger('blur')
      resolve({ ok: true, id: '987654321', durationMs: 5 })
      await flushPromises()
      expect(renameMock).toHaveBeenCalledTimes(1)
      expect(titleInput(wrapper).exists()).toBe(false)
      expect(store.state.diagram.title).toBe('Checkout flow')
      expect(wrapper.find('button[aria-label="Edit"]').attributes('disabled')).toBeUndefined()
    })

    it('a failed write reverts to the previous title, toasts once and fires viewer_rename_failed with failure_reason', async () => {
      renameMock.mockResolvedValue({ ok: false, reason: 'save_error', durationMs: 7, error: new Error('403') } as any)
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('Checkout flow')
      await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(store.state.diagram.title).toBe('Login flow')
      expect(titleInput(wrapper).exists()).toBe(false)
      expect(titleButton(wrapper).text()).toBe('Login flow')
      expect(toast).toHaveBeenCalledTimes(1)
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_rename_failed', expect.objectContaining({
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: 'sequence',
        custom_content_id: '987654321',
        failure_reason: 'save_error',
        save_duration_ms: 7,
      }))
      expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('viewer_rename_succeeded', expect.anything())
    })

    it('a guard-blocked rename fires viewer_rename_failed but does not toast again (the guard already explained)', async () => {
      renameMock.mockResolvedValue({ ok: false, reason: 'gate_blocked', durationMs: 3 } as any)
      const wrapper = await openRename()
      await titleInput(wrapper).setValue('Checkout flow')
      await titleInput(wrapper).trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(store.state.diagram.title).toBe('Login flow')
      expect(titleInput(wrapper).exists()).toBe(false)
      expect(toast).not.toHaveBeenCalled()
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_rename_failed', expect.objectContaining({
        failure_reason: 'gate_blocked',
      }))
    })

    it('a document-level Escape while renaming leaves the open source panel alone', async () => {
      store.commit('updateCode2', 'A->B: hi')
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      expect((wrapper.vm as any).showSourcePanel).toBe(true)
      await titleButton(wrapper).trigger('click')
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      expect((wrapper.vm as any).showSourcePanel).toBe(true)
    })
  })

  // Edit follows the page edit permission (three states, canEdit.ts):
  // yes/unknown/pending show it, no and an anonymous viewer do not.
  describe('page edit permission', () => {
    let previousContext: typeof forgeRuntime.forgeContext
    let previousWindowGlobal: any
    const signIn = (accountId: string | undefined) => {
      forgeRuntime.forgeContext = { cloudId: 'cloud-1', accountId, extension: { content: { id: '42' } } } as any
      ;(window as any).forgeGlobal = { forgeContext: { cloudId: 'cloud-1', accountId, extension: { content: { id: '42' } } } }
    }
    beforeEach(() => {
      localStorage.clear()
      sessionStorage.clear()
      previousContext = forgeRuntime.forgeContext
      previousWindowGlobal = (window as any).forgeGlobal
      vi.mocked(canEditPage).mockReset()
      resetPageEditPermissionForTest()
      store.commit('updateDiagramType', DiagramType.Sequence)
    })
    afterEach(() => {
      forgeRuntime.forgeContext = previousContext
      ;(window as any).forgeGlobal = previousWindowGlobal
    })

    it('shows Edit when Confluence says the person can edit the page, asking about the page', async () => {
      signIn('acct-1')
      vi.mocked(canEditPage).mockResolvedValue('yes')
      const wrapper = mountViewer()
      await flushPromises()
      expect(canEditPage).toHaveBeenCalledWith('42', 'acct-1')
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
    })

    it('hides Edit, in the row and in More, when Confluence says the person cannot edit the page', async () => {
      signIn('acct-1')
      vi.mocked(canEditPage).mockResolvedValue('no')
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(false)
      expect(wrapper.find('[data-testid="viewer-title-rename"]').exists()).toBe(false)
      ;(wrapper.vm as any).headerStage = 3
      ;(wrapper.vm as any).headerSpill = 2
      await wrapper.vm.$nextTick()
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper)).not.toContain('Edit')
    })

    it('keeps Edit when the check fails', async () => {
      signIn('acct-1')
      vi.mocked(canEditPage).mockResolvedValue('unknown')
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
    })

    // M3: with no cached answer, Edit keeps its place but is hidden and
    // cannot be clicked until the answer arrives, at most 1.5 s.
    const isHeldBack = (wrapper: any) => {
      const btn = wrapper.find('.viewer-act-edit')
      return btn.exists() && btn.classes().includes('viewer-act-edit--pending') && btn.attributes('disabled') !== undefined
    }

    it('holds Edit back (place kept, not clickable) while the check is pending, then shows it on "yes"', async () => {
      signIn('acct-1')
      let answer!: (v: 'yes') => void
      vi.mocked(canEditPage).mockReturnValue(new Promise((r) => { answer = r }))
      const wrapper = mountViewer()
      await flushPromises()
      expect(isHeldBack(wrapper)).toBe(true)
      answer('yes')
      await flushPromises()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
      expect(isHeldBack(wrapper)).toBe(false)
    })

    it('shows Edit after 1.5 s when the check has not answered (fails open)', async () => {
      vi.useFakeTimers()
      try {
        signIn('acct-1')
        vi.mocked(canEditPage).mockReturnValue(new Promise(() => {}))
        const wrapper = mountViewer()
        await flushPromises()
        expect(isHeldBack(wrapper)).toBe(true)
        await vi.advanceTimersByTimeAsync(1_500)
        expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
        expect(isHeldBack(wrapper)).toBe(false)
      } finally {
        // The never-resolving request would mask later checks for this page and account.
        resetPageEditPermissionForTest()
        vi.useRealTimers()
      }
    })

    it('a cached "yes" shows Edit at once, then follows the fresh answer of this load (F2)', async () => {
      signIn('acct-1')
      localStorage.setItem('zenuml.canEditPage:42:acct-1', JSON.stringify({ v: 'yes', at: Date.now() }))
      let answer!: (v: 'no') => void
      vi.mocked(canEditPage).mockReturnValue(new Promise((r) => { answer = r }))
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
      expect(isHeldBack(wrapper)).toBe(false)
      await flushPromises()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
      expect(canEditPage).toHaveBeenCalledTimes(1)
      answer('no')
      await flushPromises()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(false)
      expect(wrapper.find('[data-testid="viewer-title-rename"]').exists()).toBe(false)
    })

    // F1: after the 1.5 s hold Edit is shown, but a click while the answer is
    // still pending waits for it instead of opening the editor.
    const clickEditAfterHold = async (wrapper: any) => {
      await vi.advanceTimersByTimeAsync(1_500)
      expect(isHeldBack(wrapper)).toBe(false)
      await wrapper.find('.viewer-act-edit').trigger('click')
      await flushPromises()
    }
    const editEmitted = (spy: any) => spy.mock.calls.some((c: any[]) => c[0] === 'edit')

    for (const [answerValue, opens] of [['no', false], ['yes', true], ['unknown', true]] as const) {
      it(`a click on Edit while the check is pending waits for it: "${answerValue}" ${opens ? 'opens the editor' : 'removes Edit and says why'}`, async () => {
        vi.useFakeTimers()
        try {
          signIn('acct-1')
          let answer!: (v: 'yes' | 'no' | 'unknown') => void
          vi.mocked(canEditPage).mockReturnValue(new Promise((r) => { answer = r }))
          vi.mocked(toast).mockClear()
          const spy = vi.spyOn(EventBus, '$emit')
          const wrapper = mountViewer()
          await flushPromises()
          await clickEditAfterHold(wrapper)
          expect(editEmitted(spy)).toBe(false)
          answer(answerValue)
          await flushPromises()
          expect(editEmitted(spy)).toBe(opens)
          if (!opens) {
            expect(wrapper.find('.viewer-act-edit').exists()).toBe(false)
            expect(vi.mocked(toast).mock.calls.some((c: any[]) => /permission to edit this page/.test(c[0]?.message))).toBe(true)
          }
          spy.mockRestore()
        } finally {
          vi.useRealTimers()
        }
      })
    }

    // #1608: on a narrow macro Edit sits in More. The same rules hold there:
    // held back for 1.5 s, then a click while the answer is pending waits.
    for (const [answerValue, opens] of [['no', false], ['yes', true]] as const) {
      it(`Edit in More while the check is pending: held, then a click waits ("${answerValue}")`, async () => {
        vi.useFakeTimers()
        try {
          signIn('acct-1')
          let answer!: (v: 'yes' | 'no' | 'unknown') => void
          vi.mocked(canEditPage).mockReturnValue(new Promise((r) => { answer = r }))
          vi.mocked(toast).mockClear()
          const spy = vi.spyOn(EventBus, '$emit')
          const wrapper = mountViewer()
          await flushPromises()
          ;(wrapper.vm as any).headerStage = 3
          ;(wrapper.vm as any).headerSpill = 2
          await wrapper.vm.$nextTick()
          expect((wrapper.vm as any).moreMenuItemDisabled('edit')).toBe(true)
          await vi.advanceTimersByTimeAsync(1_500)
          expect((wrapper.vm as any).moreMenuItemDisabled('edit')).toBe(false)
          await clickMoreItem(wrapper, 'Edit')
          expect(editEmitted(spy)).toBe(false)
          answer(answerValue)
          await flushPromises()
          expect(editEmitted(spy)).toBe(opens)
          if (!opens) {
            await openMoreMenu(wrapper)
            expect(moreMenuLabels(wrapper)).not.toContain('Edit')
            expect(vi.mocked(toast).mock.calls.some((c: any[]) => /permission to edit this page/.test(c[0]?.message))).toBe(true)
          }
          spy.mockRestore()
        } finally {
          vi.useRealTimers()
        }
      })
    }

    it('hides Edit for a viewer without an account, without asking', async () => {
      signIn(undefined)
      const wrapper = mountViewer()
      await flushPromises()
      expect(canEditPage).not.toHaveBeenCalled()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(false)
    })
  })

  // Staged header (Claude Design prototype, 2026-10): labels collapse in a
  // fixed order driven by how much of the title is visible
  // (src/utils/viewerHeaderLayout.ts, unit-tested there). jsdom has no layout,
  // so these tests pin the contract the CSS keys off — data-stage — and the
  // rendered result is checked in a browser.
  describe('staged header', () => {

    // Edit needs a signed-in viewer (an anonymous one gets no Edit).
    let previousContext: typeof forgeRuntime.forgeContext
    beforeEach(() => {
      previousContext = forgeRuntime.forgeContext
      forgeRuntime.forgeContext = { ...previousContext, ...(window as any).forgeGlobal?.forgeContext, accountId: 'staged-user' }
    })
    afterEach(() => {
      forgeRuntime.forgeContext = previousContext
    })
    const source = readFileSync(resolve(__dirname, './GenericViewer.vue'), 'utf-8')
    const mounted: ReturnType<typeof mountViewer>[] = []

    beforeEach(() => {
      vi.stubEnv('DEV', false)
      vi.stubEnv('PRODUCT_TYPE', 'lite')
      forgeRuntime.isLite = true
    })

    afterEach(() => {
      mounted.splice(0).forEach((wrapper) => wrapper.unmount())
      vi.unstubAllEnvs()
      forgeRuntime.isLite = undefined
    })

    it('exposes the collapse stage on the inline frame, starting with every label shown', async () => {
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      expect(wrapper.find('.viewer-frame').attributes('data-stage')).toBe('0')
      ;(wrapper.vm as any).headerStage = 2
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-frame').attributes('data-stage')).toBe('2')
    })

    it('has no stage in Fullscreen, whose header is not staged', async () => {
      ;(window as any).forgeGlobal.forgeContext.extension.modal = { macroMode: 'fullscreen' }
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      expect(wrapper.find('.viewer-frame').attributes('data-stage')).toBeUndefined()
    })

    it('replaces the fixed container-query breakpoints with stage rules', () => {
      expect(source).not.toMatch(/@container viewer-header/)
      expect(source).not.toMatch(/container: viewer-header/)
      expect(source).toMatch(/\[data-stage="3"\] \.viewer-act-source/)
    })

    // The stage is measured against the whole viewer's width: an auto frame is
    // fit-content, so its own width follows the header and would feed back.
    it('observes the root viewer element, not the fit-content frame', () => {
      expect(source).toMatch(/const root = this\.\$refs\.viewerRoot;[\s\S]*?headerResizeObserver\.observe\(root\)/)
    })

    // #1600 redo: on an embed page the fit-content frame grew past the column
    // with a wide diagram; the row's right edge then always read as past the
    // column and Edit, Fullscreen and zoom left for More, so E2E could not find
    // Edit. A focused control can also scroll the clipped row. The decision
    // reads widths only, in one pass, with no per-frame loop state.
    it('decides the header row from widths, never from where the rendered row ends', () => {
      const body = source.slice(source.indexOf('    updateHeaderStage() {'), source.indexOf('    moreMenuZoom(label) {'))
      expect(body).toContain('pickHeaderRow(')
      // #1608 F1: overflow only where the frame clips the row.
      expect(body).toContain('clipsRow: this.isWide')
      expect(body).not.toMatch(/getBoundingClientRect\(\)\.(right|left)/)
      expect(body).not.toMatch(/scheduleHeaderLayout\(false\)/)
      expect(source).not.toMatch(/headerOverflow\b|stepOverflow/)
    })

    // F13 (PR #1575 user test): docking the comments list narrows the surface
    // but not the viewer, so the stage was not measured again and the title
    // was cut to "Checkout sequ…" while the actions kept their labels.
    it('measures the header again when the comments list docks beside the surface', async () => {
      const observed: Element[] = []
      vi.stubGlobal('ResizeObserver', class {
        constructor(_cb: () => void) {}
        observe(el: Element) { observed.push(el) }
        disconnect() {}
      })
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      expect(observed).toContain(wrapper.find('#zenuml-comments-sidebar').element)
      vi.unstubAllGlobals()
    })

    // Figma Conf App 07.10 (PR #1575, F15 group): the Comment button and the
    // comment-mode hint live in the header row, never on the drawing.
    describe('diagram comments in the header (07.10)', () => {
      const fakeComments = (over: Record<string, unknown> = {}) => markRaw({
        canComment: true,
        setup: { pins: true },
        state: reactive({ placing: false, moving: false, listOpen: false }),
        open: computed(() => [{}, {}, {}]),
        togglePlacing: vi.fn(),
        ...over,
      }) as any
      afterEach(() => { headerComments.value = null })

      // Layout frames run only when a test says so. A real jsdom frame that is
      // still pending re-measures the header whenever it fires; on a slow run
      // that was inside a later flushPromises(), and it overwrote the state a
      // test had just set (PR #1575 round 8: 21 of 400 runs). Install before
      // mounting, so no frame of these tests is ever real.
      const manualFrames = () => {
        const queue = new Map<number, FrameRequestCallback>()
        let next = 1
        const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => { queue.set(next, cb); return next++ })
        const caf = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id: number) => { queue.delete(id) })
        return {
          run() {
            for (let round = 0; queue.size && round < 20; round++) {
              const batch = [...queue.values()]
              queue.clear()
              batch.forEach(cb => cb(0))
            }
          },
          restore() { raf.mockRestore(); caf.mockRestore() },
        }
      }

      it('flag off (no comments started): no Comment button, no hint, no strip, same header as before', async () => {
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await flushPromises()
        expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
        expect(wrapper.find('[data-testid="diagram-comments-hint"]').exists()).toBe(false)
        expect(wrapper.find('.viewer-edge-top').classes()).not.toContain('viewer-edge-top--commenting')
        const chromeless = mount(GenericViewer, { props: { hideHeader: true }, global: { plugins: [store] } })
        mounted.push(chromeless)
        expect(chromeless.find('[data-testid="viewer-comment-strip"]').exists()).toBe(false)
      })

      // F26 (Figma 07.08 panel H): a reader who cannot comment gets no Comment
      // button. The open count stays (it opens the list); with nothing open there
      // is no entry and no room is reserved for one.
      it('read-only reader: only the count, which opens the list; the model reserves only the count', async () => {
        const entry = fakeComments({ canComment: false })
        headerComments.value = entry
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
        expect((wrapper.vm as any).headerModel.comments).toEqual({ count: 3, readOnly: true })
        await wrapper.get('[data-testid="comment-count"]').trigger('click')
        expect(entry.state.listOpen).toBe(true)
        expect(entry.togglePlacing).not.toHaveBeenCalled()
      })

      it('read-only reader with no open threads: no entry, no comments in the header model, no strip', async () => {
        headerComments.value = fakeComments({ canComment: false, open: computed(() => []) })
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        expect(wrapper.find('[data-testid="comment-entry"]').exists()).toBe(false)
        expect((wrapper.vm as any).headerModel).not.toHaveProperty('comments')
        const chromeless = mount(GenericViewer, { props: { hideHeader: true }, global: { plugins: [store] } })
        mounted.push(chromeless)
        expect(chromeless.find('[data-testid="viewer-comment-strip"]').exists()).toBe(false)
      })

      it('read-only reader with Comment in More: More lists "Comments (N)" and it opens the list, never comment mode', async () => {
        const entry = fakeComments({ canComment: false })
        headerComments.value = entry
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        expect(vm.moreMenuItemLabel('comment')).toBe('Comments (3)')
        vm.onMoreMenuSelect('comment', () => {})
        expect(entry.state.listOpen).toBe(true)
        expect(entry.togglePlacing).not.toHaveBeenCalled()
      })

      it('comments started: the Comment button ends the actions row, named with the count', async () => {
        headerComments.value = fakeComments()
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const actions = wrapper.get('.viewer-top-actions').element
        expect(actions.lastElementChild?.classList.contains('viewer-act-comment')).toBe(true)
        expect(wrapper.get('[data-testid="comment-trigger"]').attributes('aria-label')).toBe('Comment (C), 3 open')
        expect(wrapper.get('[data-testid="comment-count"]').text()).toBe('3')
        // Visible at rest: excluded from the hover-only reveal rule.
        expect(source).toMatch(/:not\(\.viewer-act-comment\) \{\s*opacity: 0;/)
      })

      it('the header layout counts the Comment button, and it goes icon-only from stage 2 (condition 3)', async () => {
        const off = mountViewer()
        mounted.push(off)
        await flushPromises()
        expect((off.vm as any).headerModel).not.toHaveProperty('comments')
        headerComments.value = fakeComments()
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        expect((wrapper.vm as any).headerModel.comments).toEqual({ count: 3 })
        expect(wrapper.find('.comment-label').exists()).toBe(true)
        ;(wrapper.vm as any).headerStage = 2
        await flushPromises()
        expect(wrapper.find('.comment-label').exists()).toBe(false)
        expect(wrapper.get('[data-testid="comment-count"]').text()).toBe('3')
      })

      // Staging 2420c1f6d, graph with pages at 1440px: starting comment mode
      // re-staged the header to 2 (the hidden title was still given room next
      // to the hint), so the Comment button lost its label under the pointer.
      it('comment mode keeps the header stage it started with', async () => {
        headerComments.value = fakeComments()
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        const root = vm.$refs.viewerRoot as HTMLElement
        Object.defineProperty(root, 'clientWidth', { configurable: true, value: 300 })
        // The row fits at stage 0 with room for the icon hint (16 + 4 + 21),
        // but leaves the title too few characters.
        const rect = vi.spyOn(root.querySelector('.viewer-top-actions') as HTMLElement, 'getBoundingClientRect')
          .mockReturnValue({ width: 250 } as DOMRect)
        const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) } as any)
        try {
          vm.headerStage = 0
          headerComments.value!.state.placing = true
          await flushPromises()
          vm.updateHeaderStage()
          expect(vm.headerStage).toBe(0)
          headerComments.value!.state.placing = false
          await flushPromises()
          vm.updateHeaderStage()
          expect(vm.headerStage).toBeGreaterThan(0)
        } finally {
          ctx.mockRestore()
          rect.mockRestore()
        }
      })

      // The hold must not leave the row overflowing: while placing, the list
      // can dock beside the diagram and the first comment adds a count, both
      // narrowing the row. Then the header moves up (never down) to a stage
      // that fits.
      it('comment mode holds its stage only while the row fits', async () => {
        headerComments.value = fakeComments()
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        const root = vm.$refs.viewerRoot as HTMLElement
        Object.defineProperty(root, 'clientWidth', { configurable: true, value: 300 })
        const actions = root.querySelector('.viewer-top-actions') as HTMLElement
        let actionsWidth = 0
        const rect = vi.spyOn(actions, 'getBoundingClientRect').mockImplementation(() => ({ width: actionsWidth } as DOMRect))
        const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) } as any)
        try {
          vm.headerStage = 1
          headerComments.value!.state.placing = true
          await flushPromises()
          actionsWidth = 120
          vm.updateHeaderStage()
          expect(vm.headerStage).toBe(1)
          actionsWidth = 400
          vm.updateHeaderStage()
          expect(vm.headerStage).toBeGreaterThan(1)
          const raised = vm.headerStage
          actionsWidth = 60
          vm.updateHeaderStage()
          expect(vm.headerStage).toBe(raised)
        } finally {
          ctx.mockRestore()
          rect.mockRestore()
        }
      })

      // Staging afdd0fdf7, 221px ZenUML macro: the header measured the row
      // while the Comment button chunk was still loading (row 166px, fits at
      // stage 3); the button then added 62px and nothing measured again, so it
      // ran 33px past the edge. The loaded button asks for a new measurement.
      it('the header measures again once the Comment button is in the row', async () => {
        headerComments.value = fakeComments()
        const frames = manualFrames()
        // A wide frame clips the row at the column, so it can overflow (#1608).
        const wrapper = mount(GenericViewer, { props: { wide: true }, global: { plugins: [store] } })
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        // Run the layout frames scheduled on mount, so none is pending.
        frames.run()
        const vm = wrapper.vm as any
        const root = vm.$refs.viewerRoot as HTMLElement
        Object.defineProperty(root, 'clientWidth', { configurable: true, value: 221 })
        const rect = vi.spyOn(root.querySelector('.viewer-top-actions') as HTMLElement, 'getBoundingClientRect')
          .mockReturnValue({ width: 228 } as DOMRect)
        const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) } as any)
        try {
          vm.headerStage = 3
          await flushPromises()
          wrapper.findComponent({ name: 'DiagramCommentEntry' }).vm.$emit('ready')
          await flushPromises()
          frames.run()
          // The overflow: the first control that moves into More is Comment.
          expect(vm.headerSpilled[0]).toBe('comment')
        } finally {
          frames.restore()
          ctx.mockRestore()
          rect.mockRestore()
        }
      })

      // Decision msg_31051e55c319: where even stage 3 overflows (graph with
      // pages below ~330px) the Comment entry moves into More.
      it('overflow: the Comment entry leaves the row for More as "Comment (N)" and starts comment mode', async () => {
        headerComments.value = fakeComments()
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        expect(vm.moreMenuEntries).not.toContain('comment')
        // The overflowing row moved its first control, Comment, into More (#1601).
        vm.headerStage = 3
        vm.headerSpill = 1
        await flushPromises()
        expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
        expect(vm.moreMenuEntries[0]).toBe('comment')
        expect(vm.moreMenuItemLabel('comment')).toBe('Comment (3)')
        const close = vi.fn()
        vm.onMoreMenuSelect('comment', close)
        expect(close).toHaveBeenCalled()
        expect(headerComments.value!.togglePlacing).toHaveBeenCalled()
      })

      // Staging 1d352a0ad at 300px: the hint only gets the title's space and
      // shows "Cli…"; the full text stays in the tooltip.
      it('the hint carries its full text as a tooltip', async () => {
        headerComments.value = fakeComments()
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        headerComments.value!.state.placing = true
        await flushPromises()
        const hint = wrapper.get('.viewer-edge-top [data-testid="diagram-comments-hint"]')
        expect(hint.attributes('title')).toBe(hint.text())
        expect(hint.text()).toContain('Esc to cancel')
      })

      // Staging 1d352a0ad, graph with pages at 300px: the open More menu
      // (now holding "Comment (N)") was drawn under the comment pins. The pin
      // layer sat at 10003, above every viewer overlay (Connect MCP dialog,
      // Source panel, the "Report a bug" overlay too). It belongs just above
      // the diagram and the header, below everything that opens over them.
      it('the comment pin layer sits above the diagram and header, below every overlay', () => {
        const z = (file: string, selector: string) => {
          const css = readFileSync(resolve(__dirname, file), 'utf-8')
          const rule = css.slice(css.indexOf(selector))
          return Number(/z-index:\s*(\d+)/.exec(rule.slice(0, rule.indexOf('}')))![1])
        }
        const layer = z('../../features/diagramComments/PinLayer.vue', '.dc-layer {')
        expect(layer).toBeGreaterThan(z('./GenericViewer.vue', '.viewer-frame--fullscreen .viewer-edge-top {'))
        expect(layer).toBeGreaterThan(z('./ViewportZoomHint.vue', 'z-index'))
        expect(layer).toBeLessThan(z('./OverflowMenu.vue', '.overflow-menu-popover {'))
        expect(layer).toBeLessThan(z('./ViewSourcePanel.vue', 'z-index'))
        expect(layer).toBeLessThan(z('../AgentLink/ConnectMcpDialog.vue', 'z-index'))
        expect(layer).toBeLessThan(z('../../features/feedback/FeedbackHost.vue', '.feedback-overlay {'))
        // No comments-only override on the shared menu (condition 1: flag off unchanged).
        expect(source).not.toContain('.viewer-act-more :deep(.overflow-menu-popover)')
      })

      // Superseded by F26 (owner, 2026-12-11): the reader keeps the open count;
      // still no Comment button and no comment-mode hint.
      it('a reader who may not comment gets no Comment button and no hint', async () => {
        headerComments.value = fakeComments({ canComment: false })
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        expect(wrapper.find('[data-testid="comment-trigger"]').exists()).toBe(false)
        expect(wrapper.find('[data-testid="diagram-comments-hint"]').exists()).toBe(false)
      })

      it('comment mode: the title area becomes the hint, in a live region that exists before the mode starts', async () => {
        const comments = fakeComments()
        headerComments.value = comments
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await flushPromises()
        const hint = wrapper.get('[data-testid="diagram-comments-hint"]')
        expect(hint.attributes('role')).toBe('status')
        expect(hint.text()).toBe('')
        comments.state.placing = true
        await flushPromises()
        expect(hint.text()).toBe('Click a point on the diagram to comment · Esc to cancel')
        expect(wrapper.get('.viewer-edge-top').classes()).toContain('viewer-edge-top--commenting')
        comments.state.moving = true
        await flushPromises()
        expect(hint.text()).toBe('Click the new spot for this pin · Esc to cancel')
      })

      // Conf App division decision (2026-12-11): no clipped hint at any
      // measured width. The visible hint picks the full sentence, a short
      // form, or the icon plus "Esc" by the room the row leaves it; the live
      // region keeps the full sentence for screen readers.
      it('comment mode: the visible hint fits its room (full, short, icon + Esc); the announced text stays full', async () => {
        const comments = fakeComments()
        headerComments.value = comments
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        const root = vm.$refs.viewerRoot as HTMLElement
        Object.defineProperty(root, 'clientWidth', { configurable: true, value: 1000 })
        let actionsWidth = 100
        const rect = vi.spyOn(root.querySelector('.viewer-top-actions') as HTMLElement, 'getBoundingClientRect')
          .mockImplementation(() => ({ width: actionsWidth } as DOMRect))
        const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) } as any)
        try {
          comments.state.placing = true
          await flushPromises()
          const visible = () => wrapper.get('[data-testid="diagram-comments-hint-visible"]')
          vm.updateHeaderStage()
          await flushPromises()
          expect(visible().text()).toBe('Click a point on the diagram to comment · Esc to cancel')
          actionsWidth = 700
          vm.updateHeaderStage()
          await flushPromises()
          expect(visible().text()).toBe('Click to comment · Esc')
          actionsWidth = 900
          vm.updateHeaderStage()
          await flushPromises()
          expect(visible().text()).toBe('Esc')
          expect(visible().find('svg').exists()).toBe(true)
          expect(visible().attributes('aria-hidden')).toBe('true')
          const live = wrapper.get('[data-testid="diagram-comments-hint"]')
          expect(live.text()).toBe('Click a point on the diagram to comment · Esc to cancel')
          expect(visible().attributes('title')).toBe('Click a point on the diagram to comment · Esc to cancel')
        } finally {
          ctx.mockRestore()
          rect.mockRestore()
        }
      })

      // Staging, head f117c3b25: at 300-359 px the stage held while the row
      // fit, leaving the hint less room than the icon and "Esc", so it showed
      // clipped. The header now moves up until the icon form fits; when no
      // stage gives it room, the visible hint is left out (the live region
      // still announces the full sentence).
      it('comment mode: the header moves up until the icon and "Esc" fit, and shows no clipped hint when nothing fits', async () => {
        const comments = fakeComments()
        headerComments.value = comments
        const frames = manualFrames()
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        const root = vm.$refs.viewerRoot as HTMLElement
        Object.defineProperty(root, 'clientWidth', { configurable: true, value: 1000 })
        let actionsWidth = 100
        const rect = vi.spyOn(root.querySelector('.viewer-top-actions') as HTMLElement, 'getBoundingClientRect')
          .mockImplementation(() => ({ width: actionsWidth } as DOMRect))
        const ctx = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ font: '', measureText: (t: string) => ({ width: t.length * 7 }) } as any)
        try {
          vm.headerStage = 0
          comments.state.placing = true
          await flushPromises()
          // 20px left at stage 0: less than the icon form (16 + 4 + 21).
          actionsWidth = 980
          vm.updateHeaderStage()
          await flushPromises()
          expect(vm.headerStage).toBeGreaterThan(0)
          // A later stage gives at least the icon and "Esc" (or more).
          expect(vm.commentHintForm).toMatch(/^(icon|short|full)$/)
          expect(wrapper.find('[data-testid="diagram-comments-hint-visible"]').exists()).toBe(true)
          // No stage leaves room: no visible hint at all, the announcement stays.
          actionsWidth = 5000
          vm.updateHeaderStage()
          await flushPromises()
          expect(wrapper.find('[data-testid="diagram-comments-hint-visible"]').exists()).toBe(false)
          expect(wrapper.get('[data-testid="diagram-comments-hint"]').text()).toBe('Click a point on the diagram to comment · Esc to cancel')
          // Every frame scheduled so far measures 5000px as well: still no hint.
          frames.run()
          expect(vm.commentHintForm).toBe('none')
          // The 'mark' form (16-40px of room): the icon alone, no clipped "Esc".
          vm.commentHintForm = 'mark'
          await flushPromises()
          const mark = wrapper.get('[data-testid="diagram-comments-hint-visible"]')
          expect(mark.find('svg').exists()).toBe(true)
          expect(mark.text()).toBe('')
          expect(mark.attributes('title')).toBe('Click a point on the diagram to comment · Esc to cancel')
        } finally {
          frames.restore()
          ctx.mockRestore()
          rect.mockRestore()
        }
      })

      // Same decision: in comment mode the More item (Comment moved into More) reads "Cancel
      // comment" and choosing it ends comment mode, like Esc.
      it('Comment in More, comment mode: the More item reads "Cancel comment" and ends comment mode', async () => {
        const comments = fakeComments()
        headerComments.value = comments
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        // The overflowing row moved its first control, Comment, into More (#1601).
        vm.headerStage = 3
        vm.headerSpill = 1
        comments.state.placing = true
        await flushPromises()
        expect(vm.moreMenuItemLabel('comment')).toBe('Cancel comment')
        vm.onMoreMenuSelect('comment', vi.fn())
        expect(comments.togglePlacing).toHaveBeenCalledTimes(1)
        comments.state.placing = false
        comments.state.moving = true
        await flushPromises()
        expect(vm.moreMenuItemLabel('comment')).toBe('Cancel move')
        vm.onMoreMenuSelect('comment', vi.fn())
        expect(comments.state.moving).toBe(false)
        expect(comments.togglePlacing).toHaveBeenCalledTimes(1)
      })

      // N7 (round-2 user test, Graph at 320px): once the overflow moved the Comment entry into More it is
      // in More, so in comment mode no Leave button showed; only the hint's
      // "Esc" told the way out. In comment mode the active Comment button takes
      // More's 28px slot (More only cancels then); the count stays in the list.
      it('Comment in More, comment mode: the Leave button replaces More in the row, at the same width', async () => {
        const comments = fakeComments()
        headerComments.value = comments
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        const vm = wrapper.vm as any
        // The overflowing row moved its first control, Comment, into More (#1601).
        vm.headerStage = 3
        vm.headerSpill = 1
        await flushPromises()
        expect(wrapper.find('.viewer-top-actions [data-testid="comment-trigger"]').exists()).toBe(false)
        expect(wrapper.find('.viewer-top-actions .viewer-act-more').exists()).toBe(true)
        comments.state.placing = true
        await flushPromises()
        const trigger = wrapper.get('.viewer-top-actions [data-testid="comment-trigger"]')
        expect(trigger.attributes('aria-label')).toMatch(/^Leave comment mode/)
        expect(wrapper.find('.viewer-top-actions [data-testid="comment-count"]').exists()).toBe(false)
        expect(wrapper.find('.viewer-top-actions .viewer-act-more').exists()).toBe(false)
        await trigger.trigger('click')
        expect(comments.togglePlacing).toHaveBeenCalledTimes(1)
      })

      it('no stage hides the graph "1 of N" page label (N6)', () => {
        expect(source).not.toMatch(/data-stage="[34]"\][^{]*viewer-page-nav-label/)
      })

      it('no header row (chrome-less): a 32px strip holds the button and the hint', async () => {
        headerComments.value = fakeComments()
        const wrapper = mount(GenericViewer, { props: { hideHeader: true }, global: { plugins: [store] } })
        mounted.push(wrapper)
        await vi.dynamicImportSettled()
        await flushPromises()
        expect(wrapper.find('[data-testid="viewer-comment-strip"] [data-testid="comment-trigger"]').exists()).toBe(true)
        expect(source).toMatch(/\.viewer-comment-strip \{[^}]*height: 32px;/)
      })

      it('a new count measures the header again (the title gives way first)', async () => {
        const comments = fakeComments()
        headerComments.value = comments
        const wrapper = mountViewer()
        mounted.push(wrapper)
        await flushPromises()
        const before = (wrapper.vm as any).headerLayoutSignature
        headerComments.value = fakeComments({ open: computed(() => Array(12).fill({})) })
        await flushPromises()
        expect((wrapper.vm as any).headerLayoutSignature).not.toBe(before)
      })
    })

    // lite-stg, 2026-10-02: a squeezed row wrapped "Connect to Agent" onto two lines. The title
    // truncates instead.
    it('lets the title give way rather than squeezing the buttons', () => {
      expect(source).toMatch(/\.viewer-top-actions \{[^}]*flex-shrink: 0;/)
    })

    // #1600: in a 221 px Mermaid macro the inline layout survey's three
    // buttons (Refined, Original, No preference) held the frame at 258 px.
    it('wraps the inline layout survey buttons instead of widening the frame', () => {
      expect(source).toMatch(/\.magic-inline-survey-options \{[^}]*flex-wrap: wrap;/)
    })

    it('gives every action the hooks the stage rules target, and a visible name once icon-only', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      for (const [action, label] of [['edit', 'Edit'], ['source', 'Source'], ['connect-mcp', 'Use with AI'], ['fullscreen', 'Fullscreen']]) {
        const el = wrapper.find(`.viewer-act-${action}`)
        expect(el.exists(), action).toBe(true)
        expect(el.find('.viewer-btn-label').text(), action).toBe(label)
      }
      expect(wrapper.find('.viewer-act-edit').attributes('title')).toBe('Edit')
      expect(wrapper.find('.viewer-act-fullscreen').attributes('title')).toBe('Fullscreen')
      expect(wrapper.find('.viewer-act-more .overflow-menu-trigger').attributes('aria-label')).toBe('More')
    })

    it('moves Source and Connect MCP into the More menu at stage 3', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      ;(wrapper.vm as any).headerStage = 3
      await wrapper.vm.$nextTick()
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper)).toEqual([
        'Source', 'Connect MCP', 'Copy diagram link', 'Export PNG', 'Version history', 'Download debug info',
      ])
      expect(wrapper.findAll('.viewer-act-more [role="separator"]')).toHaveLength(2)
    })

    it('runs Source from the menu, recording where it came from', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      ;(wrapper.vm as any).headerStage = 3
      await wrapper.vm.$nextTick()
      await clickMoreItem(wrapper, 'Source')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(true)
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_source_opened', expect.objectContaining({ action_location: 'header_more_menu' }))
    })

    // #1600: at 221 px the row still overflowed at stage 3 and the frame cut
    // off More's neighbours. Spill moves Edit, then Refined, then Fullscreen.
    // #1608: from the right end of the row, so Edit stays while main keeps it reachable.
    it('moves Fullscreen and then Edit out of the row and into the top of More when the row overflows', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      ;(wrapper.vm as any).headerStage = 3
      ;(wrapper.vm as any).headerSpill = 1
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-act-fullscreen').exists()).toBe(false)
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
      expect(wrapper.find('.viewer-frame').attributes('data-spill')).toBe('1')
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper).slice(0, 2)).toEqual(['Fullscreen', 'Source'])

      ;(wrapper.vm as any).headerSpill = 2
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(false)
      expect(moreMenuLabels(wrapper).slice(0, 3)).toEqual(['Edit', 'Fullscreen', 'Source'])
    })

    it('runs Edit and Fullscreen from More once they have moved there', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      ;(wrapper.vm as any).headerStage = 3
      ;(wrapper.vm as any).headerSpill = 2
      await wrapper.vm.$nextTick()
      const emit = vi.spyOn(EventBus, '$emit')
      await clickMoreItem(wrapper, 'Edit')
      expect(emit).toHaveBeenCalledWith('edit')
      emit.mockRestore()
      await clickMoreItem(wrapper, 'Fullscreen', { clearAnalytics: true })
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('fullscreen_opened', expect.objectContaining({ action_location: 'header_more_menu' }))
    })

    it('keeps every control in the row when nothing overflows', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      mounted.push(wrapper)
      await flushPromises()
      ;(wrapper.vm as any).headerStage = 3
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(true)
      expect(wrapper.find('.viewer-act-fullscreen').exists()).toBe(true)
      expect(wrapper.find('.viewer-frame').attributes('data-spill')).toBeUndefined()
    })

    // Round 4 (A4): moved controls come first, then the diagram type's own
    // items (the relationship-highlights switch), then the existing items.
    it('lists moved controls above the diagram type\'s own More items', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, {
        attachTo: document.body,
        global: { plugins: [store] },
        slots: {
          default: '<div class="diagram-stub">diagram</div>',
          'viewer-more-menu-start': '<template #viewer-more-menu-start><button type="button" role="menuitemcheckbox" class="overflow-menu-item lead-item">Relationship highlights</button></template>',
        },
      }) as unknown as ViewerWrapper
      mounted.push(wrapper)
      await flushPromises()
      ;(wrapper.vm as any).headerStage = 3
      ;(wrapper.vm as any).headerSpill = 1
      await wrapper.vm.$nextTick()
      await openMoreMenu(wrapper)
      const items = wrapper.findAll('.viewer-act-more .overflow-menu-item').map(i => i.text())
      expect(items.slice(0, 3)).toEqual(['Fullscreen', 'Relationship highlights', 'Source'])
    })

    // Round 4 (A1): the zoom buttons are the last controls to move; More stays.
    it('moves the zoom buttons into More last and runs them from there', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, { attachTo: document.body, global: { plugins: [store] } }) as unknown as ViewerWrapper
      mounted.push(wrapper)
      await flushPromises()
      const target = wrapper.find('.viewer-header-zoom').element as HTMLElement
      const zoomIn = document.createElement('button')
      zoomIn.setAttribute('aria-label', 'Zoom in')
      const onZoomIn = vi.fn()
      zoomIn.addEventListener('click', onZoomIn)
      target.appendChild(zoomIn)
      ;(wrapper.vm as any).headerZoomWidth = 64
      ;(wrapper.vm as any).headerStage = 3
      ;(wrapper.vm as any).headerSpill = 3
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-header-zoom').classes()).toContain('viewer-header-zoom--spilled')
      expect(wrapper.find('.viewer-act-more').exists()).toBe(true)
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper).slice(0, 5)).toEqual(['Edit', 'Fullscreen', 'Zoom in', 'Zoom out', 'Source'])
      const item = wrapper.findAll('.viewer-act-more [role="menuitem"]').find(i => i.text() === 'Zoom in')
      await item!.trigger('click')
      expect(onZoomIn).toHaveBeenCalledTimes(1)
    })
  })

  describe('header reveal', () => {
    it('reveals the header while keyboard focus is inside the macro', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      const surface = wrapper.find('.viewer-surface')
      expect(surface.classes()).not.toContain('viewer-surface--revealed')

      await surface.trigger('focusin')
      expect(surface.classes()).toContain('viewer-surface--revealed')

      // Focus moving between controls inside the macro keeps it revealed.
      await surface.trigger('focusout', { relatedTarget: wrapper.find('.viewer-act-fullscreen').element })
      expect(surface.classes()).toContain('viewer-surface--revealed')

      await surface.trigger('focusout', { relatedTarget: document.body })
      expect(surface.classes()).not.toContain('viewer-surface--revealed')
      wrapper.unmount()
    })

    it('stays revealed while a header menu is open', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      await openMoreMenu(wrapper)
      expect(wrapper.find('.viewer-surface').classes()).toContain('viewer-surface--revealed')
      wrapper.unmount()
    })
  })

  // #333 — View Source: read-only DSL panel for text-DSL types, available to
  // ALL viewers (including users without edit permission).
  describe('View Source (#333)', () => {
    const SOURCE_DSL = 'Alice->Bob: hello\nBob->Alice: hi'

    beforeEach(() => {
      store.state.diagram.code = SOURCE_DSL
      store.state.diagram.mermaidCode = 'sequenceDiagram\n  A->>B: hi'
      store.state.diagram.plantUmlCode = '@startuml\nA -> B\n@enduml'
    })

    it.each([
      [DiagramType.Sequence, 'ZenUML', SOURCE_DSL],
      [DiagramType.Mermaid, 'Mermaid', 'sequenceDiagram\n  A->>B: hi'],
      [DiagramType.PlantUml, 'PlantUML', '@startuml\nA -> B\n@enduml'],
    ] as const)(
      'shows Source for %s and opens a read-only panel with in-memory DSL',
      async (type, dslLabel, expectedSource) => {
        store.commit('updateDiagramType', type)
        const wrapper = mountViewer()
        await flushPromises()

        const btn = wrapper.find('[data-testid="view-source-btn"]')
        expect(btn.exists()).toBe(true)
        expect(btn.text()).toContain('Source')

        await btn.trigger('click')
        await wrapper.vm.$nextTick()

        const panel = wrapper.find('[data-testid="view-source-panel"]')
        expect(panel.exists()).toBe(true)
        expect(panel.find('#view-source-panel-title').text()).toBe(`Diagram source · ${dslLabel}`)
        expect(panel.find('[data-testid="view-source-code"]').text()).toBe(expectedSource)
        expect(panel.find('[data-testid="view-source-meta"]').text()).toMatch(/read-only/)
      },
    )

    // P4: OpenAPI readers used the editor only to read the spec. The panel
    // shows the stored text unchanged: YAML stays YAML, JSON stays JSON.
    it.each([
      ['YAML', 'openapi: 3.0.0\ninfo:\n  title: Pets\n  version: 1.0.0\npaths: {}'],
      ['JSON', '{\n  "openapi": "3.0.0",\n  "info": { "title": "Pets", "version": "1.0.0" },\n  "paths": {}\n}'],
    ] as const)('shows Source for OpenAPI with the stored %s text unchanged', async (_format, spec) => {
      store.state.diagram.code = spec
      store.commit('updateDiagramType', DiagramType.OpenApi)
      const wrapper = mountViewer()
      await flushPromises()

      const btn = wrapper.find('[data-testid="view-source-btn"]')
      expect(btn.exists()).toBe(true)
      await btn.trigger('click')
      await wrapper.vm.$nextTick()

      const panel = wrapper.find('[data-testid="view-source-panel"]')
      expect(panel.find('#view-source-panel-title').text()).toBe('Diagram source · OpenAPI')
      expect(panel.find('[data-testid="view-source-code"]').text()).toBe(spec)
    })

    it('does not truncate a large OpenAPI spec', async () => {
      const lines = Array.from({ length: 13000 }, (_, i) => `    x-line-${i}: value`)
      const spec = ['openapi: 3.0.0', 'info:', '  title: Big', ...lines].join('\n')
      store.state.diagram.code = spec
      store.commit('updateDiagramType', DiagramType.OpenApi)
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      await wrapper.vm.$nextTick()

      const panel = wrapper.find('[data-testid="view-source-panel"]')
      expect(panel.find('[data-testid="view-source-code"]').text()).toBe(spec)
      expect(panel.find('[data-testid="view-source-meta"]').text()).toContain('13003 lines')
    })

    it.each([
      DiagramType.Graph,
      DiagramType.AsyncApi,
      DiagramType.Embed,
    ])('hides Source for non-text-DSL type %s', async (type) => {
      store.commit('updateDiagramType', type)
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('[data-testid="view-source-btn"]').exists()).toBe(false)
    })

    it('fires viewer_source_opened with macro_type and surface viewer, without has_edit_permission (#879)', async () => {
      store.commit('updateDiagramType', DiagramType.Mermaid)
      const wrapper = mountViewer()
      await flushPromises()

      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('viewer_source_opened', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: DiagramType.Mermaid,
        is_fullscreen: false,
      })
    })

    it('fires viewer_source_copied when Copy is clicked in the panel', async () => {
      const writeText = vi.fn(() => Promise.resolve())
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: { writeText },
      })
      Object.defineProperty(window, 'isSecureContext', {
        configurable: true,
        value: true,
      })

      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      await flushPromises()

      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      await wrapper.vm.$nextTick()
      vi.mocked(trackAnalyticsEvent).mockClear()

      await wrapper.find('[data-testid="view-source-copy"]').trigger('click')
      await flushPromises()

      expect(writeText).toHaveBeenCalledWith(SOURCE_DSL)
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'viewer_source_copied',
        expect.objectContaining({
          feature_area: 'macro',
          surface: 'viewer',
          macro_type: DiagramType.Sequence,
          outcome: 'copied',
          copy_source: 'view_source',
          copy_id: expect.any(String),
        }),
      )
      const call = vi.mocked(trackAnalyticsEvent).mock.calls
        .find(([event]) => event === 'viewer_source_copied')
      expect(call?.[1]).not.toHaveProperty('has_edit_permission')
      expect(readCopyAttribution('content-123')).toMatchObject({
        copy_id: (call?.[1] as any).copy_id,
        copy_source: 'view_source',
        custom_content_id: 'content-123',
      })
    })

    it('closes the panel when the close button is clicked', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(true)

      await wrapper.find('[data-testid="view-source-close"]').trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(false)
    })

    // ZEN fullscreen-fit: .viewer-frame is fit-content-sized to the diagram
    // in the fullscreen modal (see isWide comment), so the panel must anchor
    // to the actual viewport (fixed) instead of that short box (absolute).
    it('sizes the panel for the fullscreen viewport when opened from the fullscreen modal', async () => {
      ;(window as any).forgeGlobal = { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } }
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      await flushPromises()

      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="view-source-panel"]').classes()).toContain('view-source-panel--fullscreen')

      delete (window as any).forgeGlobal
    })

    it('does not use fullscreen sizing for the inline (non-fullscreen) viewer', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      await flushPromises()

      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="view-source-panel"]').classes()).not.toContain('view-source-panel--fullscreen')
    })

    // ZEN fullscreen-fit follow-up: the panel is position:fixed (out of
    // layout flow) once open, so .viewer-frame's own centering can't see it —
    // the diagram centered on the FULL width, landing right of the actually-
    // visible left pane. generic--source-panel-open reserves the panel's
    // width so the frame centers against the space that's actually visible.
    it('reserves space for the open fullscreen panel so the frame centers on the visible pane', async () => {
      ;(window as any).forgeGlobal = { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } }
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      await flushPromises()

      expect(wrapper.find('.generic').classes()).not.toContain('generic--source-panel-open')

      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.generic').classes()).toContain('generic--source-panel-open')

      await wrapper.find('[data-testid="view-source-close"]').trigger('click')
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.generic').classes()).not.toContain('generic--source-panel-open')

      delete (window as any).forgeGlobal
    })

    it('does not reserve panel space on the inline (non-fullscreen) viewer', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      await flushPromises()

      await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
      await wrapper.vm.$nextTick()

      expect(wrapper.find('.generic').classes()).not.toContain('generic--source-panel-open')
    })
  })

  // Fullscreen Viewer v2: Source toggles and Escape unwinds one layer at a time.
  describe('Fullscreen Viewer v2', () => {
    const asFullscreen = () => {
      ;(window as any).forgeGlobal = { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } }
    }

    afterEach(() => {
      delete (window as any).forgeGlobal
    })

    describe('diagram-type chip', () => {
      it.each([
        DiagramType.Sequence, DiagramType.Mermaid, DiagramType.PlantUml,
        DiagramType.Graph, DiagramType.OpenApi, DiagramType.AsyncApi,
      ])('omits the static type chip for %s in fullscreen', async (type) => {
        asFullscreen()
        store.commit('updateDiagramType', type)
        const wrapper = mountViewer()
        await flushPromises()
        expect(wrapper.find('[data-testid="viewer-type-chip"]').exists()).toBe(false)
      })

      it('is not rendered on the inline viewer', async () => {
        store.commit('updateDiagramType', DiagramType.Sequence)
        const wrapper = mountViewer()
        await flushPromises()

        expect(wrapper.find('[data-testid="viewer-type-chip"]').exists()).toBe(false)
      })

    })

    describe('Source toggle', () => {
      it('closes the panel it opened when clicked a second time', async () => {
        asFullscreen()
        store.commit('updateDiagramType', DiagramType.Sequence)
        const wrapper = mountViewer()
        await flushPromises()

        const button = wrapper.find('[data-testid="view-source-btn"]')
        await button.trigger('click')
        await wrapper.vm.$nextTick()
        expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(true)
        expect(button.attributes('aria-expanded')).toBe('true')

        await button.trigger('click')
        await wrapper.vm.$nextTick()
        expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(false)
        expect(button.attributes('aria-expanded')).toBe('false')
      })

      // The toggle must not double-count the funnel: viewer_source_opened still
      // means "a panel was opened", once per open.
      it('tracks viewer_source_opened only on the opening click', async () => {
        asFullscreen()
        store.commit('updateDiagramType', DiagramType.Sequence)
        const wrapper = mountViewer()
        await flushPromises()

        const button = wrapper.find('[data-testid="view-source-btn"]')
        await button.trigger('click')
        await button.trigger('click')
        await button.trigger('click')
        await wrapper.vm.$nextTick()

        const opens = vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'viewer_source_opened')
        expect(opens).toHaveLength(2)
      })
    })

    describe('Escape', () => {
      it('closes the source panel', async () => {
        asFullscreen()
        store.commit('updateDiagramType', DiagramType.Sequence)
        const wrapper = mountViewer()
        await flushPromises()

        await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
        await wrapper.vm.$nextTick()
        expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(true)

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await wrapper.vm.$nextTick()
        expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(false)

        wrapper.unmount()
      })

      // One Escape, one layer: the More menu is on top, so it goes first and
      // the panel behind it survives. Regression guard for the capture-phase
      // listener — a bubble-phase one reads the menu as already closed (the
      // menu's own handler runs first) and closes both.
      it('closes the More menu before the panel', async () => {
        asFullscreen()
        store.commit('updateDiagramType', DiagramType.Sequence)
        const wrapper = mountViewer()
        await flushPromises()

        await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
        await wrapper.find('.viewer-act-more .overflow-menu-trigger').trigger('click')
        await wrapper.vm.$nextTick()
        expect(wrapper.find('[role="menu"]').exists()).toBe(true)

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await wrapper.vm.$nextTick()
        expect(wrapper.find('[role="menu"]').exists()).toBe(false)
        expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(true)

        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await wrapper.vm.$nextTick()
        expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(false)

        wrapper.unmount()
      })

      it('closes the author list before the panel', async () => {
        asFullscreen()
        store.commit('updateDiagramType', DiagramType.Sequence)
        store.commit('setDiagramAttribution', { customContentId: 'content-123', createdByAccountId: 'sam', createdAt: '2026-12-10T00:00:00Z' })
        sessionStorage.setItem('zenuml:author-names', JSON.stringify({ names: { sam: 'Sam Rivera' } }))
        const wrapper = mountViewer()
        await flushPromises()
        const panel = '[data-testid="view-source-panel"]'
        const list = '[data-testid="attribution-list"]'

        await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
        await wrapper.find('.diagram-attribution button').trigger('click')
        expect(wrapper.find(list).exists()).toBe(true)
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
        await wrapper.vm.$nextTick()
        expect(wrapper.find(list).exists()).toBe(false)
        expect(wrapper.find(panel).exists()).toBe(true)

        await wrapper.find('.diagram-attribution button').trigger('click')
        const { trackEvent } = await import('@/utils/window')
        await wrapper.find('[data-testid="attribution-history"]').trigger('click')
        expect((wrapper.vm as any).versionsRequest).toBe(1)
        expect(trackEvent).toHaveBeenCalledWith('show_content_versions', 'click', 'viewing', { action_location: 'attribution_list' })

        wrapper.unmount()
        sessionStorage.clear()
        store.commit('setDiagramAttribution', null)
      })

      // The listener is document-level; an unmounted viewer must not keep
      // answering keystrokes.
      it('stops listening once the viewer unmounts', async () => {
        asFullscreen()
        store.commit('updateDiagramType', DiagramType.Sequence)
        const removeSpy = vi.spyOn(document, 'removeEventListener')
        const wrapper = mountViewer()
        await flushPromises()

        wrapper.unmount()
        expect(removeSpy).toHaveBeenCalledWith('keydown', expect.any(Function), true)
        removeSpy.mockRestore()
      })
    })
  })

  // ZEN-1170 Defect 2b: when the diagram was loaded via orphan-sibling
  // recovery, the in-viewer Edit button must steer the user to Confluence's
  // page editor (where the macro-config surface can actually persist a
  // customContentId repair via view.submit({config})). Our modal-launched
  // edit flow would silently create orphan CCs on save.
  describe('recovered-from-orphan edit gating', () => {
    it('disables the Edit button with a recovery-specific tooltip when diagram.recoveredFromOrphan is true', async () => {
      store.state.diagram.recoveredFromOrphan = true
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      const editBtn = wrapper.find('button[aria-label="Edit"]')
      expect(editBtn.exists()).toBe(true)
      expect(editBtn.attributes('disabled')).toBeDefined()
      const tooltip = editBtn.attributes('title') || ''
      expect(tooltip).toBe('Recovered copy. Save it from the page editor.')
    })

    it('leaves the Edit button enabled when recoveredFromOrphan is not set', async () => {
      store.state.diagram.recoveredFromOrphan = false
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      const editBtn = wrapper.find('button[aria-label="Edit"]')
      expect(editBtn.attributes('disabled')).toBeUndefined()
    })

    // Visible affordance (not just disabled-button tooltip): the recovery
    // chip and banner must render so touch / keyboard users discover the
    // repair path without hovering a disabled button. Variant A treatment:
    // an icon-only chip with a neutral tooltip (IMPACT-MAP F41, ADR-0013 P1)
    // + a thin info-style status row.
    it('renders an icon-only recovered chip and explanatory banner when recoveredFromOrphan is true', async () => {
      store.state.diagram.recoveredFromOrphan = true
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      const chip = wrapper.find('.viewer-recovered-chip')
      expect(chip.exists()).toBe(true)
      expect(chip.text()).toBe('')
      expect(chip.attributes('title')).toBe('Recovered copy. Save it from the page editor.')
      expect(chip.attributes('aria-label')).toBe('Recovered copy. Save it from the page editor.')
      expect(chip.attributes('tabindex')).toBe('0')
      const banner = wrapper.find('[data-testid="recovered-banner"]')
      expect(banner.exists()).toBe(true)
      expect(banner.text()).toContain('Recovered from backup')
      expect(banner.text()).toContain('page editor')
    })

    it('does not render the recovered chip or banner when recoveredFromOrphan is not set', async () => {
      store.state.diagram.recoveredFromOrphan = false
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      expect(wrapper.find('.viewer-recovered-chip').exists()).toBe(false)
      expect(wrapper.find('[data-testid="recovered-banner"]').exists()).toBe(false)
    })
  })

  // Source-snapshot fallback (docs/superpowers/plans/2026-07-18-diagram-
  // source-snapshot-attachments.md Task 6): when the viewer mounts a diagram
  // restored from a host-page JSON snapshot, Edit is disabled with an honest
  // "cached copy" notice rather than claiming the live source is available.
  describe('snapshot fallback cached-copy notice', () => {
    it('editDisabledReason is a neutral recovered-copy notice (no cause) when snapshotFallback is true', () => {
      store.state.diagram.snapshotFallback = true
      store.state.diagram.snapshotAt = '2026-07-01T00:00:00.000Z'
      store.state.diagram.isCopy = false
      store.state.diagram.recoveredFromOrphan = false
      const wrapper = mountViewer()
      const reason = (wrapper.vm as any).editDisabledReason
      expect(reason).toMatch(/^Recovered copy from .+\. Save it from the page editor\.$/)
      expect(reason).not.toContain('deleted')
    })
  })

  // The viewer computes only the zero-network cross-page verdict at load
  // (ApWrapper2.detectCrossPageCopy); same-page duplicates are detected on
  // edit/config surfaces only. An undefined verdict must read as "no
  // restriction", and a verdict written into the store must update the
  // banner reactively without a remount.
  describe('cross-page copy verdict', () => {
    it('treats an undefined verdict as no restriction and reacts when isCopy lands', async () => {
      store.state.diagram.isCopy = undefined
      store.state.diagram.copyReason = undefined
      const wrapper = mountViewer()
      await wrapper.vm.$nextTick()
      expect((wrapper.vm as any).editDisabledReason).toBeNull()

      store.state.diagram.isCopy = true
      store.state.diagram.copyReason = 'cross-page'
      await wrapper.vm.$nextTick()

      expect((wrapper.vm as any).editDisabledReason).toContain('lives on another page')
    })
  })

  // The bottom pill is gone (staged header, 2026-10). Its actions moved into
  // the header More (⋯) menu, in the prototype's order.
  describe('header More menu', () => {


    afterEach(() => { vi.unstubAllEnvs() })

    it('lists the former pill actions for a custom-content diagram, then debug info', async () => {
      vi.stubEnv('PRODUCT_TYPE', 'lite')
      const wrapper = mountViewer()
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper)).toEqual(['Copy diagram link', 'Export PNG', 'Version history', 'Download debug info'])
      expect(wrapper.findAll('.viewer-act-more [role="separator"]')).toHaveLength(1)
    })

    it('hides Versions AND Copy diagram link when the diagram is not custom content (no custom content id)', async () => {
      vi.stubEnv('PRODUCT_TYPE', 'lite')
      store.state.diagram.source = DataSource.MacroBody
      const wrapper = mountViewer()
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper)).toEqual(['Export PNG', 'Download debug info'])
    })

    // asyncapi has no deeplinkHost mapping (embedDeeplink.ts) — deferred, its
    // viewer doesn't route through GenericViewer anyway — so the item must
    // stay hidden even though isCustomContent is true (Versions still shows).
    it('hides Copy diagram link for asyncapi even with a custom content id (no mapped host)', async () => {
      vi.stubEnv('PRODUCT_TYPE', 'asyncapi')
      const wrapper = mountViewer()
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper)).toEqual(['Export PNG', 'Version history', 'Download debug info'])
    })

    it('renders no bottom pill', () => {
      const wrapper = mountViewer()
      expect(wrapper.find('.viewer-edge-bottom-pill').exists()).toBe(false)
      expect(wrapper.find('[aria-label="Diagram actions"]').exists()).toBe(false)
    })

    it('fires viewer_more_menu_opened with the header stage', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      ;(wrapper.vm as any).headerStage = 2
      await wrapper.vm.$nextTick()
      vi.mocked(trackAnalyticsEvent).mockClear()
      await openMoreMenu(wrapper)
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('viewer_more_menu_opened', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: DiagramType.Sequence,
        header_stage: 2,
      })
    })

    // Behaviour change: on the inline macro the button no longer opens the
    // dialog in place — the iframe is 564x256 on production page 2774138946 and
    // the dialog cannot be operated at that size. It opens Fullscreen instead,
    // where the dialog opens on arrival (see openExport / the routing suite).
    it('routes Export PNG to Fullscreen rather than opening the dialog inline', async () => {
      const wrapper = mountViewer()
      const vm = wrapper.vm as any
      const emitted: unknown[] = []
      const handler = (payload: unknown) => emitted.push(payload)
      EventBus.$on('fullscreen', handler)

      expect(vm.showExportModal).toBe(false)
      await clickMoreItem(wrapper, 'Export PNG')

      expect(vm.showExportModal).toBe(false)
      expect(emitted).toEqual([{ openExport: true }])
      expect(trackAnalyticsEvent).toHaveBeenCalledWith('fullscreen_opened', expect.objectContaining({ entry_point: 'export', action_location: 'header_more_menu' }))
      EventBus.$off('fullscreen', handler)
    })

    it('opens the linked pair in a page viewer even with an empty Forge modal context', () => {
      const context = (window as any).forgeGlobal.forgeContext
      context.localId = 'macro-a'
      context.extension.modal = {}
      context.extension.location = 'https://example.com/wiki/demo?zenumlLocal=macro-a&zenumlDiagram=987654321&zenumlHistory=2-5'
      const wrapper = mountViewer()
      expect((wrapper.vm as any).versionsRequest).toBe(1)
      expect((wrapper.vm as any).initialVersion).toEqual({ from: 2, to: 5 })
      wrapper.unmount()
    })

    it('opens Versions without debug mode and tags the menu action', async () => {
      const { trackEvent } = await import('@/utils/window')
      const wrapper = mountViewer()
      await clickMoreItem(wrapper, 'Version history')
      expect((wrapper.vm as any).versionsRequest).toBe(1)
      expect(trackEvent).toHaveBeenCalledWith('show_content_versions', 'click', 'viewing', { action_location: 'header_more_menu' })
    })

    it('opens with the first item focused and moves with the arrow, Home and End keys', async () => {
      const wrapper = mount(GenericViewer, { global: { plugins: [store] }, attachTo: document.body })
      try {
        await openMoreMenu(wrapper)
        await wrapper.vm.$nextTick()
        const items = wrapper.findAll('.viewer-act-more [role="menuitem"]')
        const menu = wrapper.find('.viewer-act-more [role="menu"]')
        expect(document.activeElement).toBe(items[0].element)
        await menu.trigger('keydown', { key: 'ArrowDown' })
        expect(document.activeElement).toBe(items[1].element)
        await menu.trigger('keydown', { key: 'End' })
        expect(document.activeElement).toBe(items[items.length - 1].element)
        await menu.trigger('keydown', { key: 'ArrowDown' })
        expect(document.activeElement).toBe(items[0].element)
        await menu.trigger('keydown', { key: 'ArrowUp' })
        expect(document.activeElement).toBe(items[items.length - 1].element)
        await menu.trigger('keydown', { key: 'Home' })
        expect(document.activeElement).toBe(items[0].element)
      } finally {
        wrapper.unmount()
      }
    })

    it('closes on Escape, returns focus to the trigger, and leaves the Source panel open', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mount(GenericViewer, { global: { plugins: [store] }, attachTo: document.body })
      try {
        await flushPromises()
        await wrapper.find('[data-testid="view-source-btn"]').trigger('click')
        await openMoreMenu(wrapper)
        await wrapper.vm.$nextTick()
        const first = wrapper.find('.viewer-act-more [role="menuitem"]').element as HTMLElement
        const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
        first.dispatchEvent(event)
        await wrapper.vm.$nextTick()
        expect(event.defaultPrevented).toBe(true)
        expect(wrapper.find('.viewer-act-more [role="menu"]').exists()).toBe(false)
        expect(document.activeElement).toBe(wrapper.find('.viewer-act-more .overflow-menu-trigger').element)
        expect(wrapper.find('[data-testid="view-source-panel"]').exists()).toBe(true)
      } finally {
        wrapper.unmount()
      }
    })

    it('closes on Tab and opens from the trigger with ArrowUp', async () => {
      const wrapper = mount(GenericViewer, { global: { plugins: [store] }, attachTo: document.body })
      try {
        const trigger = wrapper.find('.viewer-act-more .overflow-menu-trigger')
        await trigger.trigger('keydown', { key: 'ArrowUp' })
        await wrapper.vm.$nextTick()
        expect(wrapper.find('.viewer-act-more [role="menu"]').exists()).toBe(true)
        await wrapper.find('.viewer-act-more [role="menu"]').trigger('keydown', { key: 'Tab' })
        expect(wrapper.find('.viewer-act-more [role="menu"]').exists()).toBe(false)
      } finally {
        wrapper.unmount()
      }
    })

    // Export PNG (code review): ExportModal must receive the capture element
    // via a getter, not rediscover it with a global querySelector, and must
    // know the diagram title for the export filename.
    it('passes a capture-node getter resolving to .screen-capture-content, and the diagram title, to ExportModal', () => {
      const wrapper = mountViewer()
      const exportModal = wrapper.findComponent(ExportModal)
      expect(exportModal.props('diagramTitle')).toBe('Login flow')
      const getter = exportModal.props('captureNodeGetter') as () => HTMLElement | null
      expect(typeof getter).toBe('function')
      expect(getter()).toBe(wrapper.find('.screen-capture-content').element)
    })

    it('does not render the header actions in the load-failed state', () => {
      store.state.viewerLoadState = 'failed_with_source'
      const wrapper = mountViewer()
      expect(wrapper.find('.viewer-act-more').exists()).toBe(false)
      expect(wrapper.find('[data-testid="load-failed-generic"] .viewer-lf-btn-primary').exists()).toBe(true)
    })
  })

  // Fullscreen header: diagram link and export remain buttons; Versions moves
  // to More, followed by a divider and debug info. Forge owns modal exit.
  describe('Fullscreen header actions', () => {

    beforeEach(() => {
      vi.stubEnv('PRODUCT_TYPE', 'lite')
      ;(window as any).forgeGlobal.forgeContext.extension.modal = { macroMode: 'fullscreen' }
    })
    afterEach(() => { vi.unstubAllEnvs() })

    it('shows only diagram link and export as header action buttons', async () => {
      store.commit('updateDiagramType', DiagramType.Sequence)
      const wrapper = mountViewer()
      await flushPromises()
      const labels = wrapper.findAll('.viewer-top-actions .viewer-fs-act').map(b => b.attributes('aria-label'))
      expect(labels).toEqual(['Diagram link', 'Export PNG'])
      expect(wrapper.find('.viewer-act-edit').exists()).toBe(false)
      expect(wrapper.find('.viewer-act-fullscreen').exists()).toBe(false)
      expect(wrapper.find('[data-testid="viewer-type-chip"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="fullscreen-exit"]').exists()).toBe(false)
      expect(wrapper.find('.viewer-header-zoom').exists()).toBe(true)
    })

    it('puts Versions before a divider and debug info in More', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      await openMoreMenu(wrapper)
      expect(moreMenuLabels(wrapper)).toEqual(['Version history', 'Download debug info'])
      expect(wrapper.findAll('.viewer-act-more [role="separator"]')).toHaveLength(1)
      expect(wrapper.find('.viewer-act-more [role="separator"]').element.previousElementSibling?.textContent?.trim()).toBe('Version history')
      expect(wrapper.find('.viewer-act-more [role="separator"]').element.nextElementSibling?.textContent?.trim()).toBe('Download debug info')
    })

    it('opens Export PNG in place and tags Versions with header_more_menu', async () => {
      const { trackEvent } = await import('@/utils/window')
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('.viewer-fs-act[aria-label="Export PNG"]').trigger('click')
      expect((wrapper.vm as any).showExportModal).toBe(true)
      await clickMoreItem(wrapper, 'Version history')
      expect(trackEvent).toHaveBeenCalledWith('show_content_versions', 'click', 'viewing', { action_location: 'header_more_menu' })
    })

    it('leaves fullscreen dismissal to the modal shell', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('[data-testid="fullscreen-exit"]').exists()).toBe(false)
    })
  })

  describe('load-failed recovery panel', () => {
    it('does not render the diagram slot while load-failed', () => {
      store.state.viewerLoadState = 'failed_with_source'
      const wrapper = mount(GenericViewer, {
        global: { plugins: [store] },
        slots: { default: '<div class="diagram-stub">slot</div>' },
      })
      expect(wrapper.find('.diagram-stub').exists()).toBe(false)
      expect(wrapper.find('[data-testid="load-failed-generic"]').exists()).toBe(true)
    })

    it('renders retry and support actions for failed_with_source', () => {
      store.state.viewerLoadState = 'failed_with_source'
      const wrapper = mountViewer()
      expect(wrapper.text()).toContain("This diagram isn't available")
      expect(wrapper.text()).toContain('Try again')
      expect(wrapper.text()).toContain('Contact support')
    })

    async function mountSignedIn(accountId: string | undefined) {
      const previous = forgeRuntime.forgeContext
      forgeRuntime.forgeContext = { ...window.forgeGlobal!.forgeContext, accountId } as any
      try {
        const wrapper = mountViewer()
        await flushPromises()
        return wrapper
      } finally {
        forgeRuntime.forgeContext = previous
      }
    }

    // #1786 offered no retry on a 404. Production showed the same reader, page
    // and diagram served, then 404, then served again (2027-01-01), so a 404
    // now has a secondary "Try again". The words are unchanged.
    it.each([
      ['signed-in reader', 'reader-1', 'Ask the author of this page to check it.'],
      ['anonymous reader', undefined, 'Log in to Confluence, then open this page again.'],
    ])('tells a %s where the diagram may be, with a secondary retry, on a 404', async (_who, accountId, action) => {
      store.state.viewerLoadState = 'failed_with_source'
      store.state.loadError = { directFetchStatus: 'not_found', httpStatus: 404 }
      const wrapper = await mountSignedIn(accountId)
      expect(wrapper.text()).toContain('This diagram may be stored on another page or site.')
      expect(wrapper.text()).toContain(action)
      expect(wrapper.text()).not.toContain('permission')
      const buttons = wrapper.findAll('.viewer-lf-actions button')
      expect(buttons.map(b => [b.text(), b.classes()[0]])).toEqual([
        ['Contact support', 'viewer-lf-btn-primary'],
        ['Try again', 'viewer-lf-btn-secondary'],
      ])
    })

    // The 2027-01-01 reproduction: the reader can ask again, and asking reloads.
    it('still lets a signed-in reader ask again after a 404', async () => {
      vi.mocked(reloadViewer).mockClear()
      store.state.viewerLoadState = 'failed_with_source'
      store.state.loadError = { directFetchStatus: 'not_found', httpStatus: 404 }
      const wrapper = await mountSignedIn('reader-1')
      await wrapper.find('[data-testid="load-failed-retry"]').trigger('click')
      await flushPromises()
      expect(reloadViewer).toHaveBeenCalledOnce()
    })

    it('offers no retry on a 403', async () => {
      store.state.viewerLoadState = 'failed_with_source'
      store.state.loadError = { directFetchStatus: 'other_error', httpStatus: 403 }
      const wrapper = await mountSignedIn('reader-1')
      expect(wrapper.find('[data-testid="load-failed-retry"]').exists()).toBe(false)
    })

    it('does not retry a 404 by itself', async () => {
      store.state.viewerLoadState = 'failed_with_source'
      store.state.loadError = { directFetchStatus: 'not_found', httpStatus: 404 }
      vi.mocked(reloadViewer).mockClear()
      await mountSignedIn('reader-1')
      expect(reloadViewer).not.toHaveBeenCalled()
    })

    describe('load_failed_shown context', () => {
      async function shownProps() {
        const windowMod = await import('@/utils/window')
        const trackSpy = vi.spyOn(windowMod, 'trackEvent')
        trackSpy.mockClear()
        store.state.viewerLoadState = 'failed_with_source'
        const wrapper = mountViewer()
        await flushPromises()
        const calls = trackSpy.mock.calls.filter(c => c[0] === 'load_failed_shown')
        wrapper.unmount()
        expect(calls).toHaveLength(1)
        return calls[0][3] as Record<string, unknown>
      }

      it('says where it showed, what the fallbacks found, and which iframe it was', async () => {
        store.state.loadError = { httpStatus: 404, snapshotLookup: 'read_failed', probeOutcome: 'multiple_siblings' }
        expect(await shownProps()).toEqual(expect.objectContaining({
          surface: 'viewer',
          snapshot_lookup: 'read_failed',
          probe_outcome: 'multiple_siblings',
          had_cached_copy: false,
          instance_nonce: getRenderIdentity().instance_nonce,
        }))
      })

      it('says when no fallback ran and when this browser held a copy', async () => {
        putCachedContent('content-123', '{"code":"A->B: hi"}')
        try {
          store.state.loadError = null
          expect(await shownProps()).toEqual(expect.objectContaining({
            snapshot_lookup: 'not_applicable',
            probe_outcome: 'not_run',
            had_cached_copy: true,
          }))
        } finally {
          clearContentCache()
        }
      })

      it.each([
        ['fullscreen', 'zenuml-sequence-macro-lite', 'fullscreen'],
        ['modal', 'zenuml-byline-diagrams', 'fullscreen'],
        ['modal', 'zenuml-sequence-macro-lite', 'viewer'],
      ])('reports surface %s for %s opened as %s', async (surface, moduleKey, macroMode) => {
        const previous = forgeRuntime.forgeContext
        forgeRuntime.forgeContext = {
          ...window.forgeGlobal!.forgeContext, moduleKey, extension: { modal: { macroMode } },
        } as any
        const previousWindow = window.forgeGlobal!.forgeContext
        window.forgeGlobal!.forgeContext = forgeRuntime.forgeContext as any
        try {
          expect((await shownProps()).surface).toBe(surface)
        } finally {
          forgeRuntime.forgeContext = previous
          window.forgeGlobal!.forgeContext = previousWindow
        }
      })
    })

    it('keeps Try again when the reader is rate limited', async () => {
      store.state.viewerLoadState = 'failed_with_source'
      store.state.loadError = { directFetchStatus: 'other_error', httpStatus: 429 }
      const wrapper = await mountSignedIn('reader-1')
      expect(wrapper.text()).toContain("Confluence couldn't load this diagram just now.")
      expect(wrapper.text()).not.toContain('another page or site')
      expect(wrapper.find('[data-testid="load-failed-retry"]').exists()).toBe(true)
    })

    it('renders only Contact support for failed_without_source', () => {
      store.state.viewerLoadState = 'failed_without_source'
      vi.mocked(getForgeCustomContentId).mockReturnValueOnce(undefined)
      const wrapper = mountViewer()
      expect(wrapper.text()).toContain("This diagram isn't available")
      expect(wrapper.text()).toContain('This diagram may be stored on another page or site.')
      expect(wrapper.text()).not.toContain('Try again')
      expect(wrapper.find('[data-testid="load-failed-support-link"]').exists()).toBe(true)
    })

    it('fires load_failed_shown once when the failed state appears', async () => {
      const windowMod = await import('@/utils/window')
      const trackSpy = vi.spyOn(windowMod, 'trackEvent')
      store.state.viewerLoadState = 'failed_with_source'
      mountViewer()
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(trackSpy).toHaveBeenCalledWith(
        'load_failed_shown',
        'view',
        'load_failed_generic',
        expect.objectContaining({ state: 'with_id', content_id: 'content-123' }),
      )
    })

    it('puts the load error class, status, name and message on load_failed_shown', async () => {
      const windowMod = await import('@/utils/window')
      const trackSpy = vi.spyOn(windowMod, 'trackEvent')
      store.state.viewerLoadState = 'failed_with_source'
      store.state.loadError = {
        directFetchStatus: 'other_error',
        errorClass: 'thrown',
        errorName: 'TypeError',
        errorMessage: 'Load failed',
      }
      mountViewer()
      await new Promise(resolve => setTimeout(resolve, 0))
      expect(trackSpy).toHaveBeenCalledWith(
        'load_failed_shown',
        'view',
        'load_failed_generic',
        expect.objectContaining({
          direct_fetch_status: 'other_error',
          error_class: 'thrown',
          error_name: 'TypeError',
          error_message: 'Load failed',
        }),
      )
      const props = trackSpy.mock.calls.find(c => c[0] === 'load_failed_shown')?.[3] as Record<string, unknown>
      expect(props).not.toHaveProperty('http_status')
    })

    it('copies diagnostics, tracks support click, then opens the support portal after a delay', async () => {
      const openUrlMod = await import('@/model/globals/forgeGlobal')
      const windowMod = await import('@/utils/window')
      const openUrlSpy = vi.spyOn(openUrlMod, 'openUrl').mockImplementation(() => Promise.resolve())
      const trackSpy = vi.spyOn(windowMod, 'trackEvent')
      const writeText = vi.fn().mockResolvedValue(undefined)
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true })

      vi.useFakeTimers({ shouldAdvanceTime: true })
      try {
        store.state.viewerLoadState = 'failed_without_source'
        store.state.loadError = { httpStatus: 403 }
        const wrapper = mountViewer()
        await wrapper.find('[data-testid="load-failed-support-link"]').trigger('click')
        await vi.advanceTimersByTimeAsync(0)
        expect(writeText).toHaveBeenCalledOnce()
        const payload = writeText.mock.calls[0][0] as string
        expect(payload).toContain("ZenUML couldn't display a diagram")
        expect(payload).toContain('Custom content ID:')
        expect(payload).toContain('Page ID:')
        expect(payload).toContain('Macro UUID:')
        expect(payload).toContain('Space key:')
        expect(payload).toContain('Client domain:')
        expect(payload).toContain('Module key:')
        expect(payload).toContain('Direct fetch status:')
        expect(payload).toContain('Load error HTTP status: 403')
        expect(trackSpy).toHaveBeenCalledWith(
          'support_link_clicked',
          'click',
          'load_failed_generic',
          expect.objectContaining({ content_id: expect.any(String) }),
        )
        expect(openUrlSpy).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(1500)
        expect(openUrlSpy).toHaveBeenCalledWith('https://zenuml.atlassian.net/servicedesk')
      } finally {
        vi.useRealTimers()
      }
    })

    // Retry telemetry. `retry()` reloads the iframe, so the click and its
    // result are two separate page lifetimes joined by the sessionStorage
    // marker; these tests drive each half separately. The marker key falls back
    // to the custom content id here because the forgeContext fixture carries no
    // localId.
    describe('retry outcome', () => {
      // The store is a singleton and these tests drive it directly, so a
      // wrapper left mounted keeps watching viewerLoadState and reacts to the
      // NEXT test's state change with its own marker still in storage.
      const mounted: ReturnType<typeof mountViewer>[] = []
      const mountTracked = () => {
        const wrapper = mountViewer()
        mounted.push(wrapper)
        return wrapper
      }

      afterEach(() => {
        while (mounted.length) mounted.pop()?.unmount()
      })

      // The reload aborts an XHR-transported event, so the click must go out on
      // the unload-safe path AND the reload must wait for it. Production on
      // 2026-08-23 recorded 0 clicked against 1 resolved before this.
      it('tracks the retry click on the unload-safe path, then reloads', async () => {
        const order: string[] = []
        vi.mocked(trackAnalyticsEventBeforeUnload).mockImplementation(async () => {
          order.push('track')
        })
        vi.mocked(reloadViewer).mockImplementation(() => {
          order.push('reload')
        })

        store.state.viewerLoadState = 'failed_with_source'
        const wrapper = mountTracked()
        await wrapper.find('[data-testid="load-failed-retry"]').trigger('click')
        await flushPromises()

        expect(trackAnalyticsEventBeforeUnload).toHaveBeenCalledWith(
          'load_failed_retry_clicked',
          expect.objectContaining({
            feature_area: 'macro',
            surface: 'viewer',
            content_id: 'content-123',
            retry_attempt: 1,
          }),
        )
        expect(reloadViewer).toHaveBeenCalledOnce()
        expect(order).toEqual(['track', 'reload'])
      })

      // A blocked or slow beacon must not strand the user on the failed panel.
      it('reloads even when tracking rejects', async () => {
        vi.mocked(trackAnalyticsEventBeforeUnload).mockRejectedValueOnce(new Error('blocked'))
        store.state.viewerLoadState = 'failed_with_source'
        const wrapper = mountTracked()
        await wrapper.find('[data-testid="load-failed-retry"]').trigger('click')
        await flushPromises()
        expect(reloadViewer).toHaveBeenCalledOnce()
      })

      it('reports a diagram that came back after the reload', async () => {
        startRetryMarker('content-123')
        store.state.viewerLoadState = 'ready'
        mountTracked()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(trackAnalyticsEvent).toHaveBeenCalledWith(
          'load_failed_retry_resolved',
          expect.objectContaining({ retry_outcome: 'recovered', retry_attempt: 1 }),
        )
        expect(readRetryMarker('content-123')).toBeNull()
      })

      it('reports a failure that survived the reload and numbers the next retry 2', async () => {
        startRetryMarker('content-123')
        store.state.viewerLoadState = 'failed_with_source'
        const wrapper = mountTracked()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(trackAnalyticsEvent).toHaveBeenCalledWith(
          'load_failed_retry_resolved',
          expect.objectContaining({ retry_outcome: 'failed_again', retry_attempt: 1 }),
        )
        await wrapper.find('[data-testid="load-failed-retry"]').trigger('click')
        await flushPromises()
        expect(trackAnalyticsEventBeforeUnload).toHaveBeenCalledWith(
          'load_failed_retry_clicked',
          expect.objectContaining({ retry_attempt: 2 }),
        )
      })

      // Same rule as load_failed_shown: the panel also renders fullscreen and
      // in dialogs, and both halves of a retry happen in that iframe.
      it.each([
        ['fullscreen', 'zenuml-sequence-macro', 'fullscreen'],
        ['modal', 'zenuml-byline-diagrams', 'fullscreen'],
        ['modal', 'zenuml-sequence-macro', 'modal'],
      ])('reports surface %s on both retry events for %s opened as %s', async (surface, moduleKey, macroMode) => {
        const previous = window.forgeGlobal!.forgeContext
        window.forgeGlobal!.forgeContext = { ...previous, moduleKey, extension: { modal: { macroMode } } } as any
        try {
          store.state.viewerLoadState = 'failed_with_source'
          const wrapper = mountTracked()
          await wrapper.find('[data-testid="load-failed-retry"]').trigger('click')
          await flushPromises()
          expect(trackAnalyticsEventBeforeUnload).toHaveBeenCalledWith(
            'load_failed_retry_clicked',
            expect.objectContaining({ surface }),
          )

          // The other side of the reload.
          wrapper.unmount()
          mounted.length = 0
          mountTracked()
          await new Promise(resolve => setTimeout(resolve, 0))
          expect(trackAnalyticsEvent).toHaveBeenCalledWith(
            'load_failed_retry_resolved',
            expect.objectContaining({ surface, retry_outcome: 'failed_again' }),
          )
        } finally {
          window.forgeGlobal!.forgeContext = previous
        }
      })

      it('reports nothing when the viewer remounts without a retry', async () => {
        store.state.viewerLoadState = 'ready'
        mountTracked()
        await new Promise(resolve => setTimeout(resolve, 0))
        expect(trackAnalyticsEvent).not.toHaveBeenCalledWith(
          'load_failed_retry_resolved',
          expect.anything(),
        )
      })
    })
  })

  // Task 6 (docs/superpowers/sdd/2026-07-26-embed-deeplink-productization):
  // mints https://<host>/d/<cloudId>/<contentId> — the bare deeplink, never
  // the ticketed /deeplink-ticket share-preview URL — and copies it via the
  // same copyToClipboard/toast pattern as Copy page link.
  describe('Copy diagram link (task 6)', () => {
    // Count only deeplink_copied: Connect MCP's once-a-day
    // agent_link_mcp_button_shown waits two animation frames and can land
    // after the test clears the mock.
    const deeplinkCopiedCalls = () => vi.mocked(trackAnalyticsEvent).mock.calls
      .filter(([name]) => name === 'deeplink_copied')
    let originalClipboard: PropertyDescriptor | undefined
    let originalIsSecureContext: PropertyDescriptor | undefined
    let writeText: ReturnType<typeof vi.fn>
    let contextBefore: typeof forgeRuntime.forgeContext
    let viewBefore: typeof forgeRuntime.view

    beforeEach(async () => {
      // getView() imports '@forge/bridge' dynamically. The first import in a
      // worker takes longer than one flushPromises(), so the test that happens
      // to run first (the order is random) would assert before the copy
      // settles. Load the module here so every test starts from the same state.
      await import('@forge/bridge')
      // These tests need cloudId to come from the lazy getContext() path, so
      // the memoized context left by earlier tests must not be there.
      // getView() also returns early once `view` is cached.
      contextBefore = forgeRuntime.forgeContext
      viewBefore = forgeRuntime.view
      forgeRuntime.forgeContext = undefined
      forgeRuntime.view = undefined
      originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
      originalIsSecureContext = Object.getOwnPropertyDescriptor(window, 'isSecureContext')
      writeText = vi.fn(() => Promise.resolve())
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
      Object.defineProperty(window, 'isSecureContext', { configurable: true, value: true })
    })

    afterEach(() => {
      forgeRuntime.forgeContext = contextBefore
      forgeRuntime.view = viewBefore
      vi.unstubAllEnvs()
      if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
      else delete (navigator as any).clipboard
      if (originalIsSecureContext) Object.defineProperty(window, 'isSecureContext', originalIsSecureContext)
      else delete (window as any).isSecureContext
      delete (document as any).execCommand
    })

    it.each([
      ['lite', 'conf-lite.zenuml.com'],
      ['diagramly', 'conf-lite.zenuml.com'],
      ['full', 'conf-full.zenuml.com'],
    ])('mints the %s-variant host, copies it, and fires deeplink_copied with link_source header_more_menu', async (productType, expectedHost) => {
      vi.stubEnv('PRODUCT_TYPE', productType)
      store.commit('updateDiagramType', DiagramType.Mermaid)
      const wrapper = mountViewer()
      await flushPromises()
      vi.mocked(trackAnalyticsEvent).mockClear()

      await clickMoreItem(wrapper, 'Copy diagram link', { clearAnalytics: true })
      await flushPromises()

      const expectedUrl = `https://${expectedHost}/d/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee/987654321`
      expect(writeText).toHaveBeenCalledWith(expectedUrl)
      // The minted URL must round-trip through the SAME parser the paste-side
      // autoConvert handler uses (finding: the old 'cloud-1'/'content-123'
      // fixtures minted a URL parseEmbedDeeplink could never actually parse).
      expect(parseEmbedDeeplink(expectedUrl)).toEqual({
        cloudId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        contentId: '987654321',
      })
      expect(toast).toHaveBeenCalledWith({ message: 'Diagram link copied to clipboard', duration: 2000 })
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('deeplink_copied', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: DiagramType.Mermaid,
        link_source: 'header_more_menu',
        outcome: 'copied',
      })
    })

    it('surfaces a toast on clipboard failure — never silently swallows — and fires deeplink_copied with outcome clipboard_failed', async () => {
      vi.stubEnv('PRODUCT_TYPE', 'lite')
      writeText.mockRejectedValueOnce(new Error('denied'))
      ;(document as any).execCommand = () => { throw new Error('execCommand unavailable') }
      const wrapper = mountViewer()
      await flushPromises()
      vi.mocked(trackAnalyticsEvent).mockClear()

      await expect(
        clickMoreItem(wrapper, 'Copy diagram link', { clearAnalytics: true }),
      ).resolves.not.toThrow()
      await flushPromises()

      expect(toast).toHaveBeenCalledWith({ message: 'Failed to copy diagram link', duration: 2000 })
      expect(deeplinkCopiedCalls()).toHaveLength(1)
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('deeplink_copied', {
        feature_area: 'macro',
        surface: 'viewer',
        macro_type: DiagramType.Sequence,
        link_source: 'header_more_menu',
        outcome: 'clipboard_failed',
      })
    })

    // getContext() memoizes on forgeRuntime.forgeContext (see forgeGlobal.ts)
    // and by this point in the file it's already cached from the tests
    // above, so mutating it directly (rather than re-mocking '@forge/bridge')
    // is the only way to exercise an unresolvable cloudId without disturbing
    // every other test's fixture.
    it('surfaces a toast (never a thrown error) when cloudId cannot be resolved, and fires deeplink_copied with outcome unavailable', async () => {
      vi.stubEnv('PRODUCT_TYPE', 'lite')
      // Restore the object itself: rebuilding it from a possibly-undefined
      // original leaves a truthy context without a cloudId for later tests.
      const previousContext = (forgeRuntime as any).forgeContext
      ;(forgeRuntime as any).forgeContext = { ...previousContext, cloudId: undefined }
      try {
        const wrapper = mountViewer()
        await flushPromises()
        vi.mocked(trackAnalyticsEvent).mockClear()

        await expect(
          clickMoreItem(wrapper, 'Copy diagram link', { clearAnalytics: true }),
        ).resolves.not.toThrow()
        await flushPromises()

        expect(writeText).not.toHaveBeenCalled()
        expect(toast).toHaveBeenCalledWith({ message: 'Diagram link not available', duration: 2000 })
        expect(deeplinkCopiedCalls()).toHaveLength(1)
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith('deeplink_copied', {
          feature_area: 'macro',
          surface: 'viewer',
          macro_type: DiagramType.Sequence,
          link_source: 'header_more_menu',
          outcome: 'unavailable',
        })
      } finally {
        (forgeRuntime as any).forgeContext = previousContext
      }
    })
  })

  // Live Agent Link (docs/superpowers/specs/2026-07-08-live-agent-link-design.md).
  // Connect MCP shows on every app since agent-link-enabled was retired
  // (2026-11-14); relay sessions stay behind RELAY_SESSIONS_ENABLED.
  describe('Connect MCP (headless only)', () => {
    // agent_link_mcp_button_shown waits two animation frames for the header
    // layout. Run frames synchronously here so each viewer reports inside its
    // own test: with real frames, a viewer an earlier test left mounted could
    // report after the next test cleared the mocks and the per-day dedupe.
    let rafSpy: ReturnType<typeof vi.spyOn>
    let nowSpy: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
      localStorage.clear()
      rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb: FrameRequestCallback) => { cb(0); return 0 })
      // Outside the December 2026 emergency window unless a test says otherwise.
      nowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-20T03:00:00Z'))
    })
    afterEach(() => {
      rafSpy.mockRestore()
      nowSpy.mockRestore()
      delete (window as any).forgeGlobal
    })
    const settleLayout = () => flushPromises()
    const shownCalls = () => vi.mocked(trackAnalyticsEvent).mock.calls
      .filter(([name]) => name === 'agent_link_mcp_button_shown')

    it('shows Connect MCP in the header, with no relay badge', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      const btn = wrapper.find('[data-testid="connect-mcp-btn"]')
      expect(btn.exists()).toBe(true)
      // Labelled at stage 0 (CSS drops the label from stage 1), and drawn
      // with the MCP mark.
      expect(btn.find('.viewer-btn-label').text()).toBe('Use with AI')
      expect(btn.find('svg path').attributes('d')).toMatch(/^M2\.05 11\.25/)
      expect(btn.attributes('aria-label')).toBe('Connect MCP')
      expect(wrapper.find('[data-testid="agent-link-live-badge"]').exists()).toBe(false)
    })

    describe('pin for people who can edit (the 2026-11 button test, shipped to all)', () => {
      // The pin asks Confluence whether this person can edit the page; give
      // it an account and a page, and answer per test.
      let previousContext: any
      beforeEach(() => {
        previousContext = forgeRuntime.forgeContext
        forgeRuntime.forgeContext = { ...previousContext, ...window.forgeGlobal?.forgeContext, accountId: 'acct-1' }
        ;(window as any).forgeGlobal = { forgeContext: { cloudId: 'cloud-1', accountId: 'acct-1', extension: { content: { id: '42' } } } }
        vi.mocked(canEditPage).mockReset()
        vi.mocked(canEditPage).mockResolvedValue('no')
        sessionStorage.clear()
        for (const key of Object.keys(localStorage)) if (key.startsWith('zenuml.canEditPage')) localStorage.removeItem(key)
      })
      afterEach(() => {
        forgeRuntime.forgeContext = previousContext
      })

      it('no longer sends the test arm', async () => {
        const wrapper = mountViewer()
        await settleLayout()
        const btn = wrapper.find('[data-testid="connect-mcp-btn"]')
        expect(btn.attributes('data-mcp-variant')).toBeUndefined()
        expect(shownCalls()[0]?.[1]).not.toHaveProperty('mcp_button_variant')
        await btn.trigger('click')
        const opened = vi.mocked(trackAnalyticsEvent).mock.calls.find(([name]) => name === 'agent_link_mcp_dialog_opened')
        expect(opened?.[1]).not.toHaveProperty('mcp_button_variant')
      })

      it('labels the outcome and keeps the button visible at rest for someone Confluence says can edit the page', async () => {
        vi.mocked(canEditPage).mockResolvedValue('yes')
        const wrapper = mountViewer()
        await settleLayout()
        expect(canEditPage).toHaveBeenCalledWith('42', 'acct-1')
        const btn = wrapper.find('[data-testid="connect-mcp-btn"]')
        expect(btn.find('.viewer-btn-label').text()).toBe('Use with AI')
        expect(btn.attributes('title')).toBe('Connect an AI agent (MCP)')
        expect(btn.attributes('aria-label')).toBe('Connect MCP')
        expect(btn.classes()).toContain('viewer-act-connect-mcp--pinned')
        // At the right end of the row, after Fullscreen, not between Source and More.
        const row = [...wrapper.find('.viewer-top-actions').element.children]
        expect(row.indexOf(btn.element)).toBeGreaterThan(row.indexOf(wrapper.find('.viewer-act-fullscreen').element))
        expect(wrapper.findAll('[data-testid="connect-mcp-btn"]')).toHaveLength(1)
        expect(shownCalls()).toHaveLength(1)
        expect(shownCalls()[0]?.[1]).toMatchObject({ mcp_button_reveal: 'always' })
        await btn.trigger('click')
        await wrapper.find('[data-testid="connect-mcp-tab-cursor"]').trigger('click')
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
          'agent_link_mcp_client_selected', expect.objectContaining({ mcp_client_choice: 'cursor' }))
      })

      // Every page load asks once (#1604), so the end place is taken for each
      // load until the answer comes; a reader keeps it, unpinned.
      it('does not pin the button for a reader', async () => {
        vi.mocked(canEditPage).mockResolvedValue('no')
        const wrapper = mountViewer()
        const btn = () => wrapper.find('[data-testid="connect-mcp-btn"]')
        await settleLayout()
        expect(canEditPage).toHaveBeenCalledTimes(1)
        expect(btn().find('.viewer-btn-label').text()).toBe('Use with AI')
        expect(btn().classes()).not.toContain('viewer-act-connect-mcp--pinned')
        expect(shownCalls()[0]?.[1]).toMatchObject({ mcp_button_reveal: 'hover' })
      })

      // #1608 F3: the button used to render mid-row, then move to the end
      // when the answer came (150-600 ms after load), so an Edit click aimed
      // at Edit landed on Fullscreen. The end is now taken from the first
      // render; only the pin waits for the answer.
      for (const editable of [true, false]) {
        it(`takes the end place before the edit answer, so nothing moves when it is ${editable}`, async () => {
          let answer!: (v: 'yes' | 'no') => void
          vi.mocked(canEditPage).mockReturnValue(new Promise((resolve) => { answer = resolve }))
          const wrapper = mountViewer()
          await wrapper.vm.$nextTick()
          // Edit itself follows the answer (#1604: held, then shown or removed); the rest must not move.
          const order = () => [...wrapper.find('.viewer-top-actions').element.children].map((e) => e.className)
            .filter((c) => !c.includes('viewer-act-edit')).join('|')
          const before = order()
          const row = [...wrapper.find('.viewer-top-actions').element.children]
          const btn = wrapper.find('[data-testid="connect-mcp-btn"]')
          expect(row.indexOf(btn.element)).toBeGreaterThan(row.indexOf(wrapper.find('.viewer-act-fullscreen').element))
          answer(editable ? 'yes' : 'no')
          await settleLayout()
          expect(order().replace(/ viewer-act-connect-mcp--pinned/, '')).toBe(before)
          expect(wrapper.find('[data-testid="connect-mcp-btn"]').classes().includes('viewer-act-connect-mcp--pinned')).toBe(editable)
        })
      }

      it('holds the impression until Confluence has answered, so its reveal is the one the viewer saw', async () => {
        let answer!: (v: 'yes' | 'no' | 'unknown') => void
        vi.mocked(canEditPage).mockReturnValue(new Promise((resolve) => { answer = resolve }))
        mountViewer()
        await settleLayout()
        expect(shownCalls()).toHaveLength(0)
        answer('yes')
        await settleLayout()
        expect(shownCalls()).toHaveLength(1)
        expect(shownCalls()[0]?.[1]).toMatchObject({ mcp_button_reveal: 'always' })
      })
    })

    it.each([
      DiagramType.Sequence,
      DiagramType.Mermaid,
      DiagramType.PlantUml,
      DiagramType.Markdown,
      DiagramType.Graph,
      DiagramType.OpenApi,
      DiagramType.AsyncApi,
    ])('shows Connect MCP for a %s diagram', async (type) => {
      store.commit('updateDiagramType', type)
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('[data-testid="connect-mcp-btn"]').exists()).toBe(true)
    })

    it('does not show Connect MCP for a diagram of unknown type', async () => {
      store.commit('updateDiagramType', DiagramType.Unknown)
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('[data-testid="connect-mcp-btn"]').exists()).toBe(false)
    })

    it('reports agent_link_mcp_button_shown with the macro type for a graph diagram', async () => {
      store.commit('updateDiagramType', DiagramType.Graph)
      mountViewer()
      await flushPromises()
      await settleLayout()
      expect(shownCalls().length).toBe(1)
      expect(shownCalls()[0][1]).toMatchObject({ macro_type: DiagramType.Graph })
    })

    it('opens the dialog inline without minting a session or opening Fullscreen', async () => {
      ;(window as any).forgeGlobal = { forgeContext: { cloudId: 'cloud-1', extension: { content: { id: '42' } } } }
      const emitSpy = vi.spyOn(EventBus, '$emit')
      const wrapper = mountViewer()
      await flushPromises()
      const startConnect = vi.spyOn((wrapper.vm as any).agentLinkSession, 'startConnect')

      await wrapper.find('[data-testid="connect-mcp-btn"]').trigger('click')

      const dialog = wrapper.find('[data-testid="connect-mcp-dialog"]')
      expect(dialog.exists()).toBe(true)
      expect(dialog.attributes('data-mcp-mode')).toBe('headless')
      const prompt = wrapper.find('[data-testid="connect-mcp-prompt"]').text()
      expect(prompt).toContain('cloudId: cloud-1')
      expect(prompt).toContain('pageId: 42')
      expect(startConnect).not.toHaveBeenCalled()
      expect(emitSpy).not.toHaveBeenCalledWith('fullscreen')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_opened',
        expect.objectContaining({ feature_area: 'agent_link', mcp_mode: 'headless', macro_type: DiagramType.Sequence })
      )
    })

    it('closes on Escape and records the dwell', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('[data-testid="connect-mcp-btn"]').trigger('click')

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()

      expect(wrapper.find('[data-testid="connect-mcp-dialog"]').exists()).toBe(false)
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_closed',
        expect.objectContaining({ mcp_mode: 'headless', dwell_ms: expect.any(Number), mcp_close_source: 'escape', mcp_client_choice: 'claude_code' })
      )
    })

    it('reports the client tab on tab clicks, copies and the close', async () => {
      localStorage.clear()
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('[data-testid="connect-mcp-btn"]').trigger('click')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_opened', expect.objectContaining({ mcp_client_choice: 'claude_code' })
      )

      await wrapper.find('[data-testid="connect-mcp-tab-claude_app"]').trigger('click')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_client_selected', expect.objectContaining({ mcp_client_choice: 'claude_app', mcp_mode: 'headless' })
      )
      await wrapper.find('[data-testid="connect-mcp-done"]').trigger('click')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_closed', expect.objectContaining({ mcp_close_source: 'done', mcp_client_choice: 'claude_app' })
      )
    })

    it('reports where the dialog was opened from on its opened, tab, copy and close events', async () => {
      localStorage.clear()
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('[data-testid="connect-mcp-btn"]').trigger('click')
      await wrapper.find('[data-testid="connect-mcp-tab-claude_app"]').trigger('click')
      ;(wrapper.vm as any).onConnectMcpCopied('setup', true)
      await wrapper.find('[data-testid="connect-mcp-done"]').trigger('click')

      for (const event of [
        'agent_link_mcp_dialog_opened',
        'agent_link_mcp_client_selected',
        'agent_link_mcp_dialog_copied',
        'agent_link_mcp_dialog_closed',
      ]) {
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(event, expect.objectContaining({ mcp_button_placement: 'toolbar' }))
      }
    })

    it('reports more_menu on events from a dialog opened from the More menu', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      ;(wrapper.vm as any).openConnectMcpDialog('header_more_menu')
      await flushPromises()
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_opened',
        expect.objectContaining({ mcp_button_placement: 'more_menu', action_location: 'header_more_menu' })
      )
      ;(wrapper.vm as any).closeConnectMcpDialog('escape')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_closed',
        expect.objectContaining({ mcp_button_placement: 'more_menu', mcp_close_source: 'escape' })
      )
    })

    it('shows in fullscreen too, and reports the fullscreen surface', async () => {
      ;(window as any).forgeGlobal = { forgeContext: { cloudId: 'cloud-1', extension: { content: { id: '42' }, modal: { macroMode: 'fullscreen' } } } }
      const wrapper = mountViewer()
      await flushPromises()
      const btn = wrapper.find('[data-testid="connect-mcp-btn"]')
      expect(btn.exists()).toBe(true)
      expect(btn.find('.viewer-btn-label').text()).toBe('Use with AI')
      expect(wrapper.find('[data-testid="agent-link-fullscreen-rail"]').exists()).toBe(false)

      await btn.trigger('click')

      expect(wrapper.find('[data-testid="connect-mcp-dialog"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="connect-mcp-prompt"]').text()).toContain('pageId: 42')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_opened',
        expect.objectContaining({ feature_area: 'agent_link', surface: 'fullscreen', mcp_mode: 'headless' })
      )
    })

    it('reveals on hover like the rest of the inline header, also before it is opened', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.find('[data-testid="connect-mcp-btn"]').trigger('click')
      expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
        'agent_link_mcp_dialog_opened',
        expect.objectContaining({ surface: 'viewer', mcp_button_reveal: 'hover' })
      )
    })

    it('reports agent_link_mcp_button_shown once per viewer per day, not per macro', async () => {
      mountViewer()
      await flushPromises()
      await settleLayout()
      expect(shownCalls()).toEqual([[
        'agent_link_mcp_button_shown',
        expect.objectContaining({
          feature_area: 'agent_link',
          surface: 'viewer',
          macro_type: DiagramType.Sequence,
          mcp_mode: 'headless',
          mcp_button_placement: 'toolbar',
          mcp_button_reveal: 'hover',
          header_stage: 0,
        }),
      ]])

      // A second macro on the same page (same storage) stays quiet.
      mountViewer()
      await flushPromises()
      await settleLayout()
      expect(shownCalls()).toHaveLength(1)
    })

    it('December 2026: keeps 10% of toolbar impressions, stamped sample_rate 0.1', async () => {
      nowSpy.mockReturnValue(Date.parse('2026-12-10T03:00:00Z'))
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.05)
      try {
        mountViewer()
        await flushPromises()
        await settleLayout()
        expect(shownCalls()).toEqual([[
          'agent_link_mcp_button_shown',
          expect.objectContaining({ mcp_button_placement: 'toolbar', sample_rate: 0.1 }),
        ]])
      } finally { random.mockRestore() }
    })

    it('December 2026: drops the other 90% of toolbar impressions', async () => {
      nowSpy.mockReturnValue(Date.parse('2026-12-10T03:00:00Z'))
      const random = vi.spyOn(Math, 'random').mockReturnValue(0.5)
      try {
        mountViewer()
        await flushPromises()
        await settleLayout()
        expect(shownCalls()).toHaveLength(0)
      } finally { random.mockRestore() }
    })

    describe('Fullscreen MCP promo card', () => {
      const fullscreen = () => {
        ;(window as any).forgeGlobal = { forgeContext: { cloudId: 'cloud-1', extension: { content: { id: '42' }, modal: { macroMode: 'fullscreen' } } } }
      }

      it('shows the card in fullscreen and opens the dialog from it', async () => {
        fullscreen()
        const wrapper = mountViewer()
        await flushPromises()
        const card = wrapper.find('[data-testid="mcp-promo-card"]')
        expect(card.exists()).toBe(true)
        expect(shownCalls()).toContainEqual([
          'agent_link_mcp_button_shown',
          expect.objectContaining({ surface: 'fullscreen', mcp_button_placement: 'fullscreen_card', mcp_button_reveal: 'always' }),
        ])

        await wrapper.find('[data-testid="mcp-promo-card-cta"]').trigger('click')
        expect(wrapper.find('[data-testid="connect-mcp-dialog"]').exists()).toBe(true)
        expect(wrapper.find('[data-testid="mcp-promo-card"]').exists()).toBe(false)
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
          'agent_link_mcp_dialog_opened',
          expect.objectContaining({ surface: 'fullscreen', mcp_button_placement: 'fullscreen_card' })
        )
      })

      it('never shows again after a dismissal', async () => {
        fullscreen()
        const wrapper = mountViewer()
        await flushPromises()
        await wrapper.find('[data-testid="mcp-promo-card-dismiss"]').trigger('click')
        expect(wrapper.find('[data-testid="mcp-promo-card"]').exists()).toBe(false)
        expect(vi.mocked(trackAnalyticsEvent)).toHaveBeenCalledWith(
          'agent_link_mcp_promo_dismissed',
          expect.objectContaining({ surface: 'fullscreen', mcp_button_placement: 'fullscreen_card' })
        )

        const again = mountViewer()
        await flushPromises()
        expect(again.find('[data-testid="mcp-promo-card"]').exists()).toBe(false)
      })

      it('is not shown inline', async () => {
        const wrapper = mountViewer()
        await flushPromises()
        expect(wrapper.find('[data-testid="mcp-promo-card"]').exists()).toBe(false)
      })
    })

    it('does not try to reattach a relay session on mount', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      expect((wrapper.vm as any).agentLinkSession.state.value).toBe('idle')
    })
  })

  describe('Live Agent Link (relay sessions)', () => {
    const setFullscreen = (on: boolean) => {
      ;(window as any).forgeGlobal = on
        ? { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } }
        : undefined
    }
    beforeEach(() => { relaySwitch.on = true })
    afterEach(() => {
      relaySwitch.on = false
      delete (window as any).forgeGlobal
    })

    it('mounts the Fullscreen Connect rail (not the small-macro button/badge) when in fullscreen with relay sessions on', async () => {
      setFullscreen(true)
      const wrapper = mountViewer()
      await flushPromises()

      expect(wrapper.find('[data-testid="agent-link-fullscreen-rail"]').exists()).toBe(true)
      expect(wrapper.find('[data-testid="connect-mcp-btn"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="agent-link-live-badge"]').exists()).toBe(false)
    })

    it('does not mount the Fullscreen rail while relay sessions are off', async () => {
      relaySwitch.on = false
      setFullscreen(true)
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('[data-testid="agent-link-fullscreen-rail"]').exists()).toBe(false)
    })

    // The rail is 316px + a 16px gap of the fullscreen width. ConnectPanel has no
    // `idle` branch, so before a session exists it renders nothing at all — and the
    // only way to start one is the small-macro Connect button, which is hidden in
    // fullscreen. A blank 332px column stayed reserved next to the diagram, which is
    // why a wide PlantUML diagram started scrolling well before it ran out of window.
    // The fullscreen column is capped at 1000px so the byline under the diagram stays
    // a readable line length. A PlantUML diagram that overflows that column gains
    // nothing from the cap — it just scrolls sooner while the window sits unused, so
    // the capture box drops the cap for that case (the byline keeps it).
    it('lets an overflowing PlantUML diagram use the full fullscreen width', async () => {
      setFullscreen(true)
      store.commit('updateDiagramType', DiagramType.PlantUml)
      const wrapper = mountViewer()
      await flushPromises()

      expect(wrapper.find('.screen-capture-content').classes())
        .toContain('screen-capture-content--uncapped')
    })

    it('lets a Graph diagram use the full fullscreen width too', async () => {
      setFullscreen(true)
      store.commit('updateDiagramType', DiagramType.Graph)
      const wrapper = mountViewer()
      await flushPromises()

      expect(wrapper.find('.screen-capture-content').classes())
        .toContain('screen-capture-content--uncapped')
    })

    // ZEN-1207: mermaid was grouped with the text types and kept the 1000px cap, but it
    // is a rendered picture that scales down into its column — in a 1920px window it drew
    // into 1000px while PlantUML got 1864px, and no zoom control exists to recover the
    // difference. It belongs with Graph, not with the line-by-line text types.
    it('lets a Mermaid diagram use the full fullscreen width', async () => {
      setFullscreen(true)
      store.commit('updateDiagramType', DiagramType.Mermaid)
      const wrapper = mountViewer()
      await flushPromises()

      expect(wrapper.find('.screen-capture-content').classes())
        .toContain('screen-capture-content--uncapped')
    })

    it('keeps the 1000px column for the text-bearing diagram types', async () => {
      setFullscreen(true)
      const wrapper = mountViewer()
      await flushPromises()

      expect(wrapper.find('.screen-capture-content').classes())
        .not.toContain('screen-capture-content--uncapped')

      for (const type of [DiagramType.OpenApi]) {
        store.commit('updateDiagramType', type)
        const w = mountViewer()
        await flushPromises()
        expect(w.find('.screen-capture-content').classes())
          .not.toContain('screen-capture-content--uncapped')
      }
    })

    it('collapses the Fullscreen rail while the panel is idle', async () => {
      // readAnySession() scans every localStorage key, so a handoff left behind by
      // another spec file hydrates this mount to `waiting` and there is no idle state
      // left to assert. The suite's beforeEach only clears sessionStorage.
      localStorage.clear()
      setFullscreen(true)
      const wrapper = mountViewer()
      await flushPromises()

      const rail = wrapper.find('[data-testid="agent-link-fullscreen-rail"]')
      expect(rail.exists()).toBe(true)
      expect(rail.classes()).toContain('agent-link-rail--collapsed')
      expect(wrapper.find('.viewer-body').classes()).not.toContain('viewer-body--with-agent-rail')
    })

    // Amendment D: the composable's alreadyLinkedUntil (set from a mint 409's
    // lockExpiresAt) must reach ConnectPanel's already_linked SessionNotice for
    // an honest countdown instead of a blind "already linked" notice.
    it('wires the composable alreadyLinkedUntil into the Fullscreen ConnectPanel as lock-expires-at', async () => {
      setFullscreen(true)
      const wrapper = mountViewer()
      await flushPromises()

      const vm = wrapper.vm as any
      const lockExpiresAt = Date.now() + 5 * 60 * 1000
      vm.agentLinkSession.state.value = 'already_linked'
      vm.agentLinkSession.alreadyLinkedUntil.value = lockExpiresAt
      await wrapper.vm.$nextTick()

      const notice = wrapper.find('[data-testid="agent-link-notice"]')
      expect(notice.exists()).toBe(true)
      expect(notice.text()).toContain('expires in ~5 min')
    })

    // Track F — perceived-latency thinking overlay on the diagram render surface.
    it('mounts the thinking overlay seam (idle, rendering nothing) on the render surface', async () => {
      const wrapper = mountViewer()
      await flushPromises()
      // Seam is mounted for both surfaces (inline + fullscreen)...
      expect(wrapper.findComponent(ThinkingOverlay).exists()).toBe(true)
      // ...but renders nothing while idle (no op in flight).
      expect(wrapper.find('[data-testid="agent-thinking-overlay"]').exists()).toBe(false)
    })

    it('does not mount the thinking overlay for a non-MVP diagram type (graph)', async () => {
      store.commit('updateDiagramType', DiagramType.Graph)
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.findComponent(ThinkingOverlay).exists()).toBe(false)
    })

    it('shows the shimmer overlay on the render surface when the session is thinking', async () => {
      const wrapper = mountViewer()
      await flushPromises()

      // Drive the composable's thinking state (a real op would set this via the
      // relay) and confirm it surfaces on the diagram render surface.
      ;(wrapper.vm as any).agentLinkSession.thinkingState.value = 'thinking'
      await wrapper.vm.$nextTick()

      const overlay = wrapper.find('[data-testid="agent-thinking-overlay"]')
      expect(overlay.exists()).toBe(true)
      expect(overlay.classes()).toContain('agent-thinking-overlay--thinking')
      expect(wrapper.find('[data-testid="agent-thinking-spinner"]').exists()).toBe(true)
    })
  })

  // Finding #4 (live spot-check, 2026-07-09): the real Fullscreen modal iframe
  // showed `agent-link-panel--idle` (blank) even though a live session was
  // sitting in localStorage — because the hydration used to live INSIDE the
  // `agentLinkFeatureEnabled && globals.apWrapper` block, and apWrapper wasn't
  // set up the same way in that iframe. Hydration must not depend on
  // apWrapper/the bridge block at all — these tests remove apWrapper entirely
  // and confirm the rail still hydrates.
  describe('Fullscreen hydration is independent of globals.apWrapper (finding #4)', () => {
    beforeEach(() => { relaySwitch.on = true })
    afterEach(() => { relaySwitch.on = false })
    const setFullscreenWithPageId = (pageId?: string) => {
      ;(window as any).forgeGlobal = {
        forgeContext: {
          extension: {
            modal: { macroMode: 'fullscreen' },
            content: pageId != null ? { id: pageId } : undefined,
          },
        },
      }
    }
    let originalApWrapper: any
    let originalGetCurrentPageId: any
    let originalIsForge: any
    let originalForgeContext: any

    beforeEach(() => {
      // The store's `isDisplayMode` getter reads the non-reactive
      // `globals.apWrapper` and Vuex caches its first value for the whole file.
      // When one of these tests ran first in the shuffled order, that first
      // read happened with apWrapper removed, threw, and ~200 later tests failed
      // (seeds 1796971421522, 1796972013233). Read it here, while the product's
      // apWrapper is present, so the cache never depends on test order.
      void store.getters.isDisplayMode
      originalApWrapper = (globals as any).apWrapper
      originalGetCurrentPageId = originalApWrapper?._getCurrentPageId
      originalIsForge = (forgeRuntime as any).isForge
      originalForgeContext = (forgeRuntime as any).forgeContext
    })
    afterEach(() => {
      delete (window as any).forgeGlobal
      ;(globals as any).apWrapper = originalApWrapper
      if (originalApWrapper) {
        if (originalGetCurrentPageId === undefined) {
          delete originalApWrapper._getCurrentPageId
        } else {
          originalApWrapper._getCurrentPageId = originalGetCurrentPageId
        }
      }
      ;(forgeRuntime as any).isForge = originalIsForge
      ;(forgeRuntime as any).forgeContext = originalForgeContext
      localStorage.clear()
    })

    it('reserves the rail width once a session exists', async () => {
      setFullscreenWithPageId('page-123')
      persistSession({
        token: 'tok-abc',
        cloudId: 'cloud-1',
        pageId: 'page-123',
        contentId: 'content-123',
        state: 'waiting',
      })

      const wrapper = mountViewer()
      await flushPromises()

      const rail = wrapper.find('[data-testid="agent-link-fullscreen-rail"]')
      expect(rail.classes()).not.toContain('agent-link-rail--collapsed')
      expect(wrapper.find('.viewer-body').classes()).toContain('viewer-body--with-agent-rail')
    })

    it('hydrates the rail to waiting via readSession(pageId) even when globals.apWrapper is absent', async () => {
      setFullscreenWithPageId('page-123')
      ;(globals as any).apWrapper = undefined
      persistSession({
        token: 'tok-abc',
        cloudId: 'cloud-1',
        pageId: 'page-123',
        contentId: 'content-123',
        state: 'waiting',
      })

      const wrapper = mountViewer()
      await flushPromises()

      const panel = wrapper.find('[data-testid="agent-link-panel"]')
      expect(panel.classes()).toContain('agent-link-panel--waiting')
      expect(wrapper.find('[data-testid="agent-link-prompt"]').text()).toContain('tok-abc')
    })

    it('falls back to readAnySession() when the Fullscreen iframe has no resolvable pageId', async () => {
      setFullscreenWithPageId(undefined)
      ;(globals as any).apWrapper = undefined
      persistSession({
        token: 'tok-xyz',
        cloudId: 'cloud-1',
        pageId: 'some-other-page',
        contentId: 'content-999',
        state: 'waiting',
      })

      const wrapper = mountViewer()
      await flushPromises()

      const panel = wrapper.find('[data-testid="agent-link-panel"]')
      expect(panel.classes()).toContain('agent-link-panel--waiting')
      expect(wrapper.find('[data-testid="agent-link-prompt"]').text()).toContain('tok-xyz')
    })

    it('still hydrates normally when globals.apWrapper IS present (no regression on the inline/bridge path)', async () => {
      setFullscreenWithPageId('page-456')
      persistSession({
        token: 'tok-present',
        cloudId: 'cloud-1',
        pageId: 'page-456',
        contentId: 'content-456',
        state: 'waiting',
      })

      const wrapper = mountViewer()
      await flushPromises()

      const panel = wrapper.find('[data-testid="agent-link-panel"]')
      expect(panel.classes()).toContain('agent-link-panel--waiting')
      expect(wrapper.find('[data-testid="agent-link-prompt"]').text()).toContain('tok-present')
    })

    it('keeps the rendered Fullscreen rail reactive when the real bridge session replaces the placeholder after first render', async () => {
      setFullscreenWithPageId('page-reactive')
      persistSession({
        token: 'CL-TEST',
        cloudId: 'cloud-1',
        pageId: 'page-reactive',
        contentId: 'content-123',
        state: 'waiting',
      })

      let resolvePageId!: (pageId: string) => void
      const pageIdPromise = new Promise<string>((resolve) => {
        resolvePageId = resolve
      })
      ;(forgeRuntime as any).isForge = true
      ;(forgeRuntime as any).forgeContext = undefined
      ;(globals as any).apWrapper._getCurrentPageId = vi.fn(() => pageIdPromise)

      const wrapper = mountViewer()
      await flushPromises()
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="agent-link-panel"]').classes()).toContain('agent-link-panel--idle')

      resolvePageId('page-reactive')
      await flushPromises()
      await wrapper.vm.$nextTick()

      const panel = wrapper.find('[data-testid="agent-link-panel"]')
      expect(panel.classes()).toContain('agent-link-panel--waiting')
      expect(wrapper.find('[data-testid="agent-link-prompt"]').text()).toContain('CL-TEST')
    })

    // Regression (live spot-check 2026-07-09): the normal order is Connect
    // persists 'waiting' FIRST, then Fullscreen opens and finds it. The old
    // code did a one-shot hydrateFrom on the found record and NEVER subscribed,
    // so when the relay owner later persisted 'connected' (agent paired), the
    // panel stayed 'waiting' forever — no green "connected" border, even though
    // localStorage said connected. The fix always keeps watching after the
    // initial hydrate.
    it('flips waiting -> connected when the relay owner persists connected AFTER Fullscreen mount', async () => {
      setFullscreenWithPageId('page-conn')
      persistSession({
        token: 'CL-CONN',
        cloudId: 'cloud-1',
        pageId: 'page-conn',
        contentId: 'content-conn',
        state: 'waiting',
      })

      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('[data-testid="agent-link-panel"]').classes()).toContain(
        'agent-link-panel--waiting',
      )

      // Agent pairs -> relay owner persists 'connected' AFTER mount, and raises
      // the same-origin storage notification a cross-frame write would.
      persistSession({
        token: 'CL-CONN',
        cloudId: 'cloud-1',
        pageId: 'page-conn',
        contentId: 'content-conn',
        state: 'connected',
      })
      window.dispatchEvent(new StorageEvent('storage', { key: 'agentLinkSession:page-conn' }))
      await flushPromises()
      await wrapper.vm.$nextTick()

      expect(wrapper.find('[data-testid="agent-link-panel"]').classes()).toContain(
        'agent-link-panel--connected',
      )
    })
  })

})

describe('GenericViewer — Export PNG routes through Fullscreen', () => {
  // The export dialog cannot be operated inside the inline macro: the iframe is
  // 564x256 on production page 2774138946, and the annotation controls end up in
  // a 24px scroller over 312px of form. Rendering it in flow instead grows the
  // iframe but pushes the preview out of view while the controls are edited, so
  // the export UI belongs on the surface that has room — the Fullscreen modal.
  beforeEach(() => {
    // This describe sits outside 'GenericViewer (chrome-less)', so it does not
    // get that block's context reset; start from the inline (non-modal) one.
    window.forgeGlobal = {
      forgeContext: { extension: { config: { customContentId: 'content-123' } } },
    } as any
  })

  it('opens Fullscreen carrying openExport instead of the inline dialog', async () => {
    const wrapper = mountViewer()
    const emitted: unknown[] = []
    const handler = (payload: unknown) => emitted.push(payload)
    EventBus.$on('fullscreen', handler)

    await wrapper.vm.openExport()

    expect(emitted).toEqual([{ openExport: true }])
    expect(wrapper.vm.showExportModal).toBe(false)
    EventBus.$off('fullscreen', handler)
    wrapper.unmount()
  })

  it('opens the dialog in place when already in Fullscreen', async () => {
    window.forgeGlobal = {
      ...(window.forgeGlobal || {}),
      forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } },
    }
    const wrapper = mountViewer()
    const emitted: unknown[] = []
    const handler = (payload: unknown) => emitted.push(payload)
    EventBus.$on('fullscreen', handler)

    await wrapper.vm.openExport()

    expect(wrapper.vm.showExportModal).toBe(true)
    expect(emitted).toEqual([])
    EventBus.$off('fullscreen', handler)
    wrapper.unmount()
    delete window.forgeGlobal.forgeContext.extension.modal
  })
})

describe('GenericViewer — auto-opening the export dialog in Fullscreen', () => {
  function inFullscreen(openExport: boolean) {
    window.forgeGlobal = {
      ...(window.forgeGlobal || {}),
      forgeContext: { extension: { modal: { macroMode: 'fullscreen', openExport } } },
    }
  }

  afterEach(() => {
    if (window.forgeGlobal?.forgeContext?.extension) {
      delete window.forgeGlobal.forgeContext.extension.modal
    }
  })

  it('covers the viewer immediately, then enables preview capture when the diagram is ready', async () => {
    // The export-entry route intentionally skips the fullscreen paywall. Its
    // opaque export surface must therefore cover viewer controls immediately;
    // only the preview capture waits for the renderer readiness signal.
    inFullscreen(true)
    const wrapper = mountViewer()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(true)
    expect(wrapper.vm.exportPreviewReady).toBe(false)

    EventBus.$emit('diagramLoaded', 'A->B: hi', DiagramType.Sequence)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(true)
    expect(wrapper.vm.exportPreviewReady).toBe(true)
    wrapper.unmount()
  })

  it('opens once, so closing it does not reopen on the next render', async () => {
    inFullscreen(true)
    const wrapper = mountViewer()
    EventBus.$emit('diagramLoaded', 'A->B: hi', DiagramType.Sequence)
    await wrapper.vm.$nextTick()
    wrapper.vm.showExportModal = false

    EventBus.$emit('diagramLoaded', 'A->B: hi', DiagramType.Sequence)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(false)
    wrapper.unmount()
  })

  it('does not reopen when dismissed before renderer readiness', async () => {
    inFullscreen(true)
    const wrapper = mountViewer()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.exportPreviewReady).toBe(false)

    await wrapper.vm.onExportModalClose()
    EventBus.$emit('diagramLoaded', 'A->B: hi', DiagramType.Sequence)
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.showExportModal).toBe(false)
    wrapper.unmount()
  })

  it('opens on viewerRenderSettled, the readiness signal Graph and OpenAPI emit', async () => {
    inFullscreen(true)
    const wrapper = mountViewer()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(true)
    expect(wrapper.vm.exportPreviewReady).toBe(false)

    EventBus.$emit('viewerRenderSettled', 'graph')
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(true)
    expect(wrapper.vm.exportPreviewReady).toBe(true)
    wrapper.unmount()
  })

  it('opens on the last-resort floor when a renderer never reports at all', async () => {
    // A crashed DrawIO boot or a SwaggerUI throw emits nothing; without the
    // floor the user sits in Fullscreen with no dialog and no way to one.
    vi.useFakeTimers()
    inFullscreen(true)
    const wrapper = mountViewer()
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(true)
    expect(wrapper.vm.exportPreviewReady).toBe(false)

    vi.advanceTimersByTime(15000)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(true)
    expect(wrapper.vm.exportPreviewReady).toBe(true)
    vi.useRealTimers()
    wrapper.unmount()
  })

  it('closes the whole Fullscreen modal when an export-entry dialog is dismissed', async () => {
    // The export route skips the fullscreen-viewer paywall, so the fullscreen
    // viewer behind the dialog must not become a way to read a saturated Lite
    // space for free: dismissing the dialog leaves the modal, it does not
    // reveal what the gate protects.
    inFullscreen(true)
    const wrapper = mountViewer()
    const closes: unknown[] = []
    const handler = () => closes.push(true)
    EventBus.$on('closeFullscreen', handler)

    EventBus.$emit('diagramLoaded', 'A->B: hi', DiagramType.Sequence)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(true)

    await wrapper.vm.onExportModalClose()
    expect(wrapper.vm.showExportModal).toBe(false)
    expect(closes).toHaveLength(1)
    EventBus.$off('closeFullscreen', handler)
    wrapper.unmount()
  })

  it('keeps the Fullscreen viewer open when the dialog was opened by hand there', async () => {
    inFullscreen(false)
    const wrapper = mountViewer()
    const closes: unknown[] = []
    const handler = () => closes.push(true)
    EventBus.$on('closeFullscreen', handler)

    await wrapper.vm.openExport()
    expect(wrapper.vm.showExportModal).toBe(true)
    await wrapper.vm.onExportModalClose()

    expect(wrapper.vm.showExportModal).toBe(false)
    expect(closes).toHaveLength(0)
    EventBus.$off('closeFullscreen', handler)
    wrapper.unmount()
  })

  it('leaves the dialog closed for an ordinary Fullscreen open', async () => {
    inFullscreen(false)
    const wrapper = mountViewer()
    EventBus.$emit('diagramLoaded', 'A->B: hi', DiagramType.Sequence)
    await wrapper.vm.$nextTick()
    expect(wrapper.vm.showExportModal).toBe(false)
    wrapper.unmount()
  })
})

describe('GenericViewer embed module context', () => {
  beforeEach(() => {
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.source = DataSource.CustomContent
  })

  it.each([
    ['zenuml-embed-macro', true],
    ['zenuml-sequence-macro', false],
    ['', false],
  ])('renders the embed chip only for %s (embedded: %s)', async (moduleKey, embedded) => {
    window.forgeGlobal = { forgeContext: { moduleKey, extension: {} } } as any
    const wrapper = mountViewer()
    await wrapper.vm.$nextTick()

    expect(wrapper.vm.isEmbedded).toBe(embedded)
    expect(wrapper.find('.viewer-embed-chip').exists()).toBe(embedded)
    wrapper.unmount()
  })
})

// license_notice_shown is sent once per user x site x UTC day; each test is a
// fresh viewer, so forget the previous test's record.
function forgetLicenseNoticeShown() {
  for (const key of Object.keys(window.localStorage)) {
    if (key.startsWith('zenuml.licenseNoticeShownToday')) window.localStorage.removeItem(key)
  }
}

describe('GenericViewer license notice (Full, license inactive)', () => {
  beforeEach(forgetLicenseNoticeShown)
  const UPGRADE_URL = 'https://marketplace.atlassian.com/apps/1218380/zenuml-sequence-diagram'
  let previousContext: typeof forgeRuntime.forgeContext

  beforeEach(() => {
    vi.clearAllMocks()
    previousContext = forgeRuntime.forgeContext
    forgeRuntime.forgeContext = { ...previousContext, environmentType: 'PRODUCTION', license: { active: false } } as any
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.source = DataSource.CustomContent
    store.state.viewerLoadState = 'ready'
    store.state.loadError = null
    window.forgeGlobal = { forgeContext: { extension: {} } } as any
    vi.stubEnv('PRODUCT_TYPE', 'full')
    vi.mocked(isNoLicenseNoticeEnabled).mockResolvedValue(true)
  })
  afterEach(() => {
    forgeRuntime.forgeContext = previousContext
    vi.unstubAllEnvs()
    vi.mocked(isNoLicenseNoticeEnabled).mockResolvedValue(false)
  })

  it('shows the watermark and the upgrade strip, with the watermark outside the capture node', async () => {
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="license-notice-upgrade"]').text()).toBe('Upgrade on Marketplace')
    expect(wrapper.find('[data-testid="license-notice-strip"]').text()).toContain('No active license')
    const watermark = wrapper.find('[data-testid="license-watermark"]').element
    const capture = wrapper.find('.screen-capture-content').element
    expect(capture.contains(watermark)).toBe(false)
    expect(watermark.getAttribute('aria-hidden')).toBe('true')
    expect(watermark.textContent).toContain('NO ACTIVE LICENSE')
    wrapper.unmount()
  })

  it('renders neither part when the flag is off', async () => {
    vi.mocked(isNoLicenseNoticeEnabled).mockResolvedValue(false)
    const wrapper = mountViewer()
    await flushPromises()
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('license_notice_evaluated', expect.anything())
    wrapper.unmount()
  })

  it('renders neither part when the flag lookup rejects', async () => {
    vi.mocked(isNoLicenseNoticeEnabled).mockRejectedValue(new Error('boom'))
    const wrapper = mountViewer()
    await flushPromises()
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders neither part when the license is active', async () => {
    forgeRuntime.forgeContext = { ...previousContext, environmentType: 'PRODUCTION', license: { active: true } } as any
    const wrapper = mountViewer()
    await flushPromises()
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders neither part on a non-Full variant', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    const wrapper = mountViewer()
    await flushPromises()
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders neither part in the load-failed state', async () => {
    store.state.viewerLoadState = 'failed_with_source'
    const wrapper = mountViewer()
    await flushPromises()
    expect(wrapper.find('[data-testid="load-failed-generic"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows Legacy Free with a missing Forge license only after fresh backend evidence', async () => {
    forgeRuntime.forgeContext = { ...previousContext, environmentType: 'PRODUCTION' } as any
    delete forgeRuntime.forgeContext.license
    vi.mocked(loadLicenseNoticeEvidence).mockResolvedValueOnce({ state: 'legacy_free', checkedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() })
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(true)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_shown', expect.objectContaining({ license_notice_basis: 'marketplace_legacy_free' }))
    wrapper.unmount()
  })

  it('keeps an unknown license hidden without positive evidence', async () => {
    forgeRuntime.forgeContext = { ...previousContext, environmentType: 'PRODUCTION' } as any
    delete forgeRuntime.forgeContext.license
    const wrapper = mountViewer()
    await flushPromises()
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_evaluated', expect.objectContaining({ license_notice_outcome: 'unknown' }))
    wrapper.unmount()
  })

  it('does not apply a late Legacy Free response after the license becomes active', async () => {
    forgeRuntime.forgeContext = { ...previousContext, environmentType: 'PRODUCTION' } as any
    delete forgeRuntime.forgeContext.license
    let resolveEvidence!: (value: unknown) => void
    vi.mocked(loadLicenseNoticeEvidence).mockImplementationOnce(() => new Promise(resolve => { resolveEvidence = resolve }))
    const wrapper = mountViewer()
    await flushPromises()
    forgeRuntime.forgeContext.license = { active: true } as any
    resolveEvidence({ state: 'legacy_free', checkedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 60000).toISOString() })
    await flushPromises()
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('removes a displayed Marketplace notice when its evidence expires on an open page', async () => {
    vi.useFakeTimers()
    try {
      forgeRuntime.forgeContext = { ...previousContext, environmentType: 'PRODUCTION' } as any
      delete forgeRuntime.forgeContext.license
      vi.mocked(loadLicenseNoticeEvidence).mockResolvedValueOnce({ state: 'legacy_free', checkedAt: new Date(Date.now() - 1000).toISOString(), expiresAt: new Date(Date.now() + 10000).toISOString() })
      const wrapper = mountViewer()
      await flushPromises()
      expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(true)
      await vi.advanceTimersByTimeAsync(10000)
      expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
      wrapper.unmount()
    } finally {
      vi.useRealTimers()
    }
  })

  it('fires license_notice_shown once, and the click opens the Marketplace page and tracks', async () => {
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-notice-upgrade"]').exists()).toBe(true))
    await flushPromises()
    const shown = () => vi.mocked(trackAnalyticsEvent).mock.calls.filter(([n]) => n === 'license_notice_shown')
    expect(shown()).toHaveLength(1)
    expect(shown()[0][1]).toEqual(expect.objectContaining({ feature_area: 'license_notice', surface: 'viewer', macro_type: 'sequence' }))

    await wrapper.find('[data-testid="license-notice-upgrade"]').trigger('click')
    expect(openUrl).toHaveBeenCalledWith(UPGRADE_URL)
    expect(trackAnalyticsEvent).toHaveBeenCalledWith('license_notice_upgrade_clicked', expect.objectContaining({ feature_area: 'license_notice', surface: 'viewer' }))
    expect(shown()).toHaveLength(1)
    wrapper.unmount()
  })
})

describe('GenericViewer license notice (Lite, per-site enforcement)', () => {
  beforeEach(forgetLicenseNoticeShown)
  const enforcement = (watermark: boolean, stage = 'watermark') => ({
    stage, count: 2282, limit: 100,
    effects: { datedBanner: true, watermark, blockCreate: false, requestEdit: false },
  })
  const siteEnforcement = ref<any>(null)
  let initialize: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    siteEnforcement.value = null
    initialize = vi.fn(() => Promise.resolve())
    await useFakeCustomerSuccess({ initialize, siteEnforcement })
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.source = DataSource.CustomContent
    store.state.viewerLoadState = 'ready'
    store.state.loadError = null
    window.forgeGlobal = { forgeContext: { extension: {} } } as any
    vi.stubEnv('PRODUCT_TYPE', 'lite')
  })
  afterEach(() => {
    customerSuccess.fake = null
    vi.unstubAllEnvs()
  })

  it('shows the Lite watermark and strip when the server says watermark', async () => {
    siteEnforcement.value = enforcement(true)
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(true))
    const watermark = wrapper.find('[data-testid="license-watermark"]').element
    expect(watermark.textContent).toContain('UPGRADE REQUIRED')
    expect(Array.from(watermark.querySelectorAll('text')).map(t => t.textContent)).toEqual([
      'UPGRADE REQUIRED', '2,282 of 100 Lite diagrams in this space', 'Ask your Confluence admin to upgrade',
    ])
    expect(wrapper.find('.screen-capture-content').element.contains(watermark)).toBe(false)
    expect(wrapper.find('.license-notice-title').text()).toBe('Lite diagram limit reached')
    expect(wrapper.find('[data-testid="license-notice-upgrade"]').exists()).toBe(false)
    // One exposure event: the strip's `shown`. No duplicate `evaluated`.
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('license_notice_evaluated', expect.anything())
    const shown = vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'license_notice_shown')
    expect(shown).toHaveLength(1)
    expect(shown[0][1]).toEqual(expect.objectContaining({
      license_notice_basis: 'site_policy_limit_reached', enforcement_stage: 'watermark', macro_count: 2282,
    }))
    wrapper.unmount()
  })

  it.each([
    ['notice stage (watermark effect off)', enforcement(false, 'notice')],
    ['no enforcement', null],
    ['malformed enforcement', { stage: 'watermark' }],
  ])('shows nothing for %s', async (_name, value) => {
    siteEnforcement.value = value
    const wrapper = mountViewer()
    // The lookup starts after a dynamic import; one flush is not always enough on a loaded runner.
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled())
    await flushPromises()
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows nothing, and keeps the diagram, when the space status load fails', async () => {
    initialize.mockRejectedValue(new Error('boom'))
    siteEnforcement.value = enforcement(true)
    const wrapper = mountViewer()
    // Wait for the lookup itself; one flush can end before the dynamic import resolves.
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled())
    await flushPromises()
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    expect(wrapper.find('.screen-capture-content').exists()).toBe(true)
    wrapper.unmount()
  })

  it('keeps the watermark but leaves the strip out in the Fullscreen viewer', async () => {
    // The reader saw the strip on the inline macro before opening Fullscreen.
    window.forgeGlobal = { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } } } } as any
    siteEnforcement.value = enforcement(true)
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    expect(trackAnalyticsEvent).not.toHaveBeenCalledWith('license_notice_shown', expect.anything())
    wrapper.unmount()
  })

  it('does not look up the space status on a Full build', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'full')
    siteEnforcement.value = enforcement(true)
    const wrapper = mountViewer()
    await flushPromises()
    expect(initialize).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

// Item 236, Figma 06.23: Lite licence inactive, one row on every Lite macro,
// no watermark, hidden in Fullscreen, dismissable for 3 days per site.
describe('GenericViewer license notice (Lite, licence inactive)', () => {
  beforeEach(forgetLicenseNoticeShown)
  const siteEnforcement = ref<any>(null)
  const liteLicenceInactive = ref<any>(null)
  let initialize: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.clearAllMocks()
    localStorage.removeItem('zenuml.liteLicenceInactiveDismissedAt:example.atlassian.net')
    siteEnforcement.value = null
    liteLicenceInactive.value = { predictedUninstall: '2099-12-13' }
    initialize = vi.fn(() => Promise.resolve())
    await useFakeCustomerSuccess({ initialize, siteEnforcement, liteLicenceInactive })
    store.commit('updateDiagramType', DiagramType.Sequence)
    store.state.diagram.source = DataSource.CustomContent
    store.state.viewerLoadState = 'ready'
    store.state.loadError = null
    window.forgeGlobal = { forgeContext: { extension: {}, siteUrl: 'https://example-tenant.atlassian.net' } } as any
    vi.stubEnv('PRODUCT_TYPE', 'lite')
  })
  afterEach(() => {
    customerSuccess.fake = null
    vi.unstubAllEnvs()
  })

  it('shows the one-row strip without a watermark', async () => {
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-notice-lite-inactive-text"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="license-notice-lite-inactive-text"]').text()).toContain('around 13 December')
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    const shown = vi.mocked(trackAnalyticsEvent).mock.calls.filter(([name]) => name === 'license_notice_shown')
    expect(shown).toHaveLength(1)
    expect(shown[0][1]).toEqual(expect.objectContaining({ license_notice_basis: 'lite_licence_inactive', surface: 'viewer' }))
    wrapper.unmount()
  })

  it('takes priority over the site-enforcement notice', async () => {
    siteEnforcement.value = {
      stage: 'watermark', count: 2282, limit: 100,
      effects: { datedBanner: true, watermark: true, blockCreate: false, requestEdit: false },
    }
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-notice-lite-inactive-text"]').exists()).toBe(true))
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    expect(wrapper.find('.license-notice-title').exists()).toBe(false)
    wrapper.unmount()
  })

  it('hides the strip on close, and falls back to the enforcement notice while dismissed', async () => {
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(wrapper.find('[data-testid="license-notice-dismiss"]').exists()).toBe(true))
    await wrapper.find('[data-testid="license-notice-dismiss"]').trigger('click')
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    wrapper.unmount()

    siteEnforcement.value = {
      stage: 'watermark', count: 2282, limit: 100,
      effects: { datedBanner: true, watermark: true, blockCreate: false, requestEdit: false },
    }
    const next = mountViewer()
    await vi.waitFor(() => expect(next.find('[data-testid="license-watermark"]').exists()).toBe(true))
    expect(next.find('[data-testid="license-notice-lite-inactive-text"]').exists()).toBe(false)
    next.unmount()
  })

  it('shows nothing in the Fullscreen viewer', async () => {
    window.forgeGlobal = { forgeContext: { extension: { modal: { macroMode: 'fullscreen' } }, siteUrl: 'https://example-tenant.atlassian.net' } } as any
    const wrapper = mountViewer()
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled())
    await flushPromises()
    expect(wrapper.find('[data-testid="license-notice-strip"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="license-watermark"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
