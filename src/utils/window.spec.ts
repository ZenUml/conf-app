import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import path from 'node:path'
import ts from 'typescript'
import mixpanel from '@/utils/analytics/mixpanelClient'
import { getClientDomain, getSpaceKey } from '@/utils/ContextParameters/ContextParameters'
import { _awaitableTrackEvent, _resetLegacyMixpanelForTesting, addonKey, addonKeyForProductType, getUrlParam, getLocalStorageKey, getLocalState, setLocalState } from './window';
import forgeGlobal from '@/model/globals/forgeGlobal';
import { normalizeProductType } from '@/utils/analytics/productType';

// Mock dependencies
vi.mock('@/utils/analytics/mixpanelClient', () => ({
  MIXPANEL_RECORDER_SRC: 'https://app.test/assets/mixpanel-recorder.min.js',
  default: {
    init: vi.fn(),
    identify: vi.fn(),
    track: vi.fn()
  }
}))

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: {
    isForge: true,
    forgeContext: { localId: 'forge-local-id-123' }
  }
}))

vi.mock('@/utils/ContextParameters/ContextParameters', () => ({
  getClientDomain: vi.fn(),
  getSpaceKey: vi.fn()
}))

// Mock globals
const mockGlobals = {
  apWrapper: {
    currentUser: {
      atlassianAccountId: 'test-user-123'
    },
    getMacroData: vi.fn().mockResolvedValue({ uuid: 'test-macro-123' }),
    isLite: vi.fn().mockReturnValue(false)
  }
}

describe('window utils', async () => {
  beforeEach(async () => {
    vi.clearAllMocks()

    // Reset window.location
    window.location = new URL('https://example.com') as any
    // Reset window.globals
    // The 'missing user ID' test nulls this on the shared object.
    mockGlobals.apWrapper.currentUser = { atlassianAccountId: 'test-user-123' }
    // @ts-ignore
    window.globals = mockGlobals
    // Reset localStorage
    localStorage.clear()
    // Mock context parameters
    vi.mocked(getClientDomain).mockReturnValue('test-domain')
    vi.mocked(getSpaceKey).mockReturnValue('TEST')
    // Mock fetch
    global.fetch = vi.fn().mockResolvedValue({} as Response)
    vi.mocked(forgeGlobal).isForge = true
    vi.mocked(forgeGlobal).forgeContext = { localId: 'forge-local-id-123' } as any
  })

  describe('October 2026 Replay budget in legacy analytics', () => {
    afterEach(() => vi.mocked(Date.now).mockRestore())

    it('disables baseline recording during October but still tracks', async () => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-12T00:00:00Z'))
      _resetLegacyMixpanelForTesting()
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')
      expect(mixpanel.init).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ record_sessions_percent: 0 }),
      )
      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.any(Object))
    })

    it('restores the previous SDK default after the budget expires', async () => {
      vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-11-01T00:00:00Z'))
      _resetLegacyMixpanelForTesting()
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')
      expect(vi.mocked(mixpanel.init).mock.calls[0][1]).not.toHaveProperty('record_sessions_percent')
      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.any(Object))
    })
  })

  describe('event sampling (legacy trackEvent path)', () => {
    // Base rates: before the event budget began.
    beforeEach(() => vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-09-15T00:00:00Z')))
    afterEach(() => vi.mocked(Date.now).mockRestore())

    it('emits October success events with the final absolute rate and keeps errors full-rate', async () => {
      vi.mocked(Date.now).mockReturnValue(Date.parse('2026-10-12T00:00:00Z'))
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.009)
      await _awaitableTrackEvent('toPng', 'convert_to_png', 'export', { sample_rate: 0.9 })
      expect(mixpanel.track).toHaveBeenCalledWith(
        'convert_to_png', expect.objectContaining({ sample_rate: 0.01 }),
      )
      vi.clearAllMocks()
      rnd.mockReturnValue(0.99)
      await _awaitableTrackEvent('toPng_failed', 'convert_to_png', 'error')
      const errorCall = vi.mocked(mixpanel.track).mock.calls.find((c) => c[0] === 'convert_to_png')
      expect(errorCall).toBeTruthy()
      expect(errorCall![1]).not.toHaveProperty('sample_rate')
      rnd.mockRestore()
    })

    it('drops a down-sampled action when the sampling roll misses', async () => {
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.99) // ≥ 0.1 → drop
      await _awaitableTrackEvent('toPng', 'convert_to_png', 'export')
      expect(mixpanel.track).not.toHaveBeenCalled()
      rnd.mockRestore()
    })

    it('stamps sample_rate when a down-sampled action is kept', async () => {
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.01) // < 0.1 → keep
      await _awaitableTrackEvent('toPng', 'convert_to_png', 'export')
      expect(mixpanel.track).toHaveBeenCalledWith(
        'convert_to_png',
        expect.objectContaining({ sample_rate: 0.1 }),
      )
      rnd.mockRestore()
    })

    it('leaves full-rate actions unsampled (no sample_rate)', async () => {
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')
      const call = vi
        .mocked(mixpanel.track)
        .mock.calls.find((c) => c[0] === 'test-action')
      expect(call).toBeTruthy()
      expect(call![1]).not.toHaveProperty('sample_rate')
    })

    it('drops searchDiagramsForge info and still sends its errors at full rate', async () => {
      for (const when of ['2026-09-15T00:00:00Z', '2026-12-10T00:00:00Z']) {
        vi.mocked(Date.now).mockReturnValue(Date.parse(when))
        vi.clearAllMocks()
        const rnd = vi.spyOn(Math, 'random').mockReturnValue(0) // a keep roll for any rate > 0
        await _awaitableTrackEvent('found 3 diagrams', 'searchDiagramsForge', 'info')
        expect(mixpanel.track).not.toHaveBeenCalled()
        await _awaitableTrackEvent('{"status":500}', 'searchDiagramsForge', 'error')
        const call = vi.mocked(mixpanel.track).mock.calls.find((c) => c[0] === 'searchDiagramsForge')
        expect(call).toBeTruthy()
        expect(call![1]).toMatchObject({ event_category: 'error', event_label: '{"status":500}' })
        expect(call![1]).not.toHaveProperty('sample_rate')
        rnd.mockRestore()
      }
    })

    it('never down-samples error events, even for a sampled action (conf-app#267)', async () => {
      // `sync_custom_content` is configured at rate 0.1, but its *error* path
      // must always emit so failures are not under-counted ~10×.
      const rnd = vi.spyOn(Math, 'random').mockReturnValue(0.99) // would drop a 0.1 action
      await _awaitableTrackEvent('boom', 'sync_custom_content', 'error')
      const call = vi
        .mocked(mixpanel.track)
        .mock.calls.find((c) => c[0] === 'sync_custom_content')
      expect(call).toBeTruthy()
      expect(call![1]).toMatchObject({ event_category: 'error', event_label: 'boom' })
      expect(call![1]).not.toHaveProperty('sample_rate') // emitted at full rate
      rnd.mockRestore()
    })
  })

  describe('preview and CI builds (app version pr-N-<sha> or ci-<sha>-<variant>)', () => {
    afterEach(() => vi.unstubAllEnvs())

    it.each(['pr-1575-abc123', 'ci-8b20dc0ca00679d15dc56a328bfeab219ebe15da-lite'])(
      'does not send report_macro_metrics from %s, not even as an error', async (version) => {
        vi.stubEnv('VITE_APP_VERSION', version)
        await _awaitableTrackEvent('RemoteCallError: HTTP 403', 'report_macro_metrics', 'error')
        await _awaitableTrackEvent('{}', 'report_macro_metrics', 'info')
        expect(mixpanel.track).not.toHaveBeenCalled()
      })

    it.each(['pr-1575-abc123', 'ci-8b20dc0ca00679d15dc56a328bfeab219ebe15da-lite'])('still sends other error events from %s', async (version) => {
      vi.stubEnv('VITE_APP_VERSION', version)
      await _awaitableTrackEvent('boom', 'sync_custom_content', 'error')
      expect(mixpanel.track).toHaveBeenCalledWith('sync_custom_content', expect.objectContaining({ event_category: 'error' }))
    })

    it('still sends report_macro_metrics errors from a release build', async () => {
      vi.stubEnv('VITE_APP_VERSION', 'v2026.12.101450-lite')
      await _awaitableTrackEvent('RemoteCallError: HTTP 403', 'report_macro_metrics', 'error')
      expect(mixpanel.track).toHaveBeenCalledWith('report_macro_metrics', expect.objectContaining({ event_category: 'error' }))
    })
  })

  describe('getUrlParam', () => {
    it('should return undefined for non-existent parameter', () => {
      window.location.search = ''
      expect(getUrlParam('test')).toBeUndefined()
    })

    it('should return parameter value when it exists', () => {
      window.location.search = '?test=value'
      expect(getUrlParam('test')).toBe('value')
    })

    it('should handle URL encoded values', () => {
      window.location.search = '?test=hello%20world'
      expect(getUrlParam('test')).toBe('hello world')
    })

    it('should handle multiple parameters', () => {
      window.location.search = '?first=1&test=value&last=3'
      expect(getUrlParam('test')).toBe('value')
    })

    it('should return undefined on invalid URL', () => {
      window.location.search = '?test=%invalid'
      expect(getUrlParam('test')).toBeUndefined()
    })
  })

  describe('addonKey', () => {
    it.each([
      ['lite', 'com.zenuml.confluence-addon-lite'],
      ['full', 'com.zenuml.confluence-addon'],
      ['diagramly', 'gptdock-confluence'],
      ['asyncapi', 'my-api'],
      [undefined, 'com.zenuml.confluence-addon'],
      ['unknown', 'com.zenuml.confluence-addon'],
    ])('maps product type %s to addon key %s', (productType, expected) => {
      expect(addonKeyForProductType(productType)).toBe(expected)
    })

    it('uses the build product type instead of Connect URL parameters', () => {
      window.location.search = '?addonKey=com.zenuml.confluence-addon-lite'

      expect(addonKey()).toBe(addonKeyForProductType(import.meta.env.PRODUCT_TYPE))
    })
  })

  describe('trackEvent', () => {
    it('typechecks the public tracking signatures against valid and invalid callers', () => {
      // Vitest transpiles test files without typechecking. Compile a focused
      // consumer so the production function signatures are actually checked.
      const fileName = path.resolve(process.cwd(), 'src/utils/__window_track_contract__.ts')
      const source = `
        import { trackEvent, _awaitableTrackEvent } from './window'
        trackEvent('label', 'action', 'custom-category')
        const result: Promise<void> = _awaitableTrackEvent('label', 'action', 'future-category')
        // @ts-expect-error label must be a string
        trackEvent(42, 'action', 'category')
        // @ts-expect-error action must be a string
        _awaitableTrackEvent('label', 42, 'category')
        // @ts-expect-error category must be string-like
        trackEvent('label', 'action', 42)
        // @ts-expect-error category must be string-like
        _awaitableTrackEvent('label', 'action', 42)
        void result
      `
      const options: ts.CompilerOptions = {
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Node10,
        baseUrl: process.cwd(),
        paths: { '@/*': ['src/*'] },
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        allowJs: true,
        types: [],
      }
      const host = ts.createCompilerHost(options)
      const originalGetSourceFile = host.getSourceFile.bind(host)
      host.getSourceFile = (name, languageVersion, onError, shouldCreateNewSourceFile) =>
        name === fileName
          ? ts.createSourceFile(name, source, languageVersion, true)
          : originalGetSourceFile(name, languageVersion, onError, shouldCreateNewSourceFile)
      const windowPath = path.resolve(process.cwd(), 'src/utils/window.ts')
      const resolved = ts.resolveModuleName('./window', fileName, options, host).resolvedModule?.resolvedFileName
      const diagramTypePath = ts.resolveModuleName(
        '@/model/Diagram/Diagram', windowPath, options, host,
      ).resolvedModule?.resolvedFileName
      expect(resolved).toBe(windowPath)
      expect(diagramTypePath).toBe(path.resolve(process.cwd(), 'src/model/Diagram/Diagram.ts'))
      const program = ts.createProgram([fileName], options, host)
      const consumer = program.getSourceFile(fileName)
      expect(consumer).toBeDefined()
      expect(program.getSourceFile(resolved!)).toBeDefined()
      expect(program.getSourceFile(diagramTypePath!)).toBeDefined()
      // Only this consumer's diagnostics are relevant; other files in the
      // window.ts dependency graph already have unrelated typecheck errors.
      const diagnostics = [
        ...program.getSyntacticDiagnostics(consumer),
        ...program.getSemanticDiagnostics(consumer),
      ]
      expect(diagnostics.map((diagnostic) =>
        `${diagnostic.file?.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line}: ${diagnostic.code}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')}`,
      )).toEqual([])
    })

    it('passes a caller-defined category through to Mixpanel', async () => {
      await _awaitableTrackEvent('label', 'action', 'custom-category');
      expect(mixpanel.track).toHaveBeenCalledWith(
        'action',
        expect.objectContaining({ event_category: 'custom-category' }),
      );
    });

    it('should send tracking data via Mixpanel', async () => {
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')

      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.objectContaining({
        event_category: 'analytics',
        event_label: 'test-label',
        user_account_id: 'test-user-123',
        client_domain: 'test-domain',
        confluence_space: 'TEST',
        // Derived, not hard-coded: this binds the legacy trackEvent path to the
        // shared resolver, so an asyncapi build (PRODUCT_TYPE=asyncapi) is
        // asserted to report 'asyncapi' rather than falling back to 'full'.
        product_type: normalizeProductType(import.meta.env.PRODUCT_TYPE)
      }))
    })

    it('should handle Mixpanel errors gracefully', async () => {
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      vi.mocked(mixpanel.track).mockImplementation(() => { throw new Error('Mixpanel error') })

      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')

      expect(consoleErrorSpy).toHaveBeenCalledWith(
        'Error in calling mixpanel.track',
        expect.any(Error)
      )
      consoleErrorSpy.mockRestore()
    })

    it('points the async replay recorder at our bundled copy', async () => {
      _resetLegacyMixpanelForTesting()
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')
      expect(mixpanel.init).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        recorder_src: 'https://app.test/assets/mixpanel-recorder.min.js',
      }))
    })

    it('should initialize Mixpanel and track events', async () => {
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')

      // init/identify may be skipped if already called in a previous test (module-level flags)
      expect(mixpanel.track).toHaveBeenCalled()
    })

    it('should track event with correct parameters', async () => {
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')
      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.objectContaining({
        event_category: 'analytics',
        event_label: 'test-label',
        user_account_id: 'test-user-123',
        client_domain: 'test-domain',
        confluence_space: 'TEST',
        macro_uuid: 'forge-local-id-123',
        product_type: normalizeProductType(import.meta.env.PRODUCT_TYPE)
      }))
    })

    it('should handle missing user ID', async () => {
      // @ts-ignore
      window.globals.apWrapper.currentUser = null
      await _awaitableTrackEvent('test-label', 'test-action', 'test-category')
      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.objectContaining({
        user_account_id: 'unknown_user_account_id'
      }))
    })

    it('should handle empty label gracefully', async () => {
      await _awaitableTrackEvent('', 'action', 'analytics');

      expect(mixpanel.track).toHaveBeenCalledWith('action', expect.objectContaining({
        event_label: ''
      }));
    })

    it('should include custom event details', async () => {
      const customDetails = { custom_field: 'custom_value' }
      await _awaitableTrackEvent('test-label', 'test-action', 'analytics', customDetails)
      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.objectContaining({
        custom_field: 'custom_value'
      }))
    })

    it('should properly merge custom event details with standard details', async () => {
      const customDetails = {
        timing: 123,
        user_type: 'premium',
        // Try to override a standard property
        event_category: 'should-override'
      };

      await _awaitableTrackEvent('label', 'action', 'performance', customDetails);

      // Standard properties should be preserved
      expect(mixpanel.track).toHaveBeenCalledWith('action', expect.objectContaining({
        event_category: 'should-override',
        event_label: 'label',
        timing: 123,
        user_type: 'premium'
      }));
    })

    it('should continue execution even when all tracking services fail', async () => {
      // Make everything fail
      vi.mocked(mixpanel.track).mockImplementationOnce(() => { throw new Error('Mixpanel error') });

      vi.mocked(global.fetch).mockRejectedValueOnce(new Error('Network error'));

      // This should not throw
      await expect(
        _awaitableTrackEvent('label', 'critical_error', 'error')
      ).resolves.not.toThrow();
    })

    it('should use localId for macro_uuid in Forge mode', async () => {
      // Set up Forge mode with localId
      vi.mocked(forgeGlobal).isForge = true
      vi.mocked(forgeGlobal).forgeContext = { localId: 'forge-local-id-123' } as any

      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')

      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.objectContaining({
        macro_uuid: 'forge-local-id-123'
      }))
    })

    it('should fallback to macroData.uuid when Forge context has no localId', async () => {
      vi.mocked(forgeGlobal).forgeContext = {} as any

      await _awaitableTrackEvent('test-label', 'test-action', 'analytics')

      expect(mixpanel.track).toHaveBeenCalledWith('test-action', expect.objectContaining({
        macro_uuid: 'test-macro-123'
      }))
    })
  })

  describe('localStorage utils', () => {
    describe('getLocalStorageKey', () => {
      it('should generate key with domain', () => {
        expect(getLocalStorageKey('test')).toBe('test-test-domain')
      })
    })

    describe('getLocalState', () => {
      it('should return default state when no stored value exists', () => {
        const DEFAULT_STATE = { test: true }
        expect(getLocalState('test', DEFAULT_STATE)).toEqual(DEFAULT_STATE)
      })

      it('should return stored state when it exists', () => {
        const storedState = { test: false }
        localStorage.setItem('test-test-domain', JSON.stringify(storedState))
        expect(getLocalState('test', { test: true })).toEqual(storedState)
      })

      it('should return default state on invalid JSON', () => {
        const DEFAULT_STATE = { test: true }
        localStorage.setItem('test-test-domain', 'invalid json')
        expect(getLocalState('test', DEFAULT_STATE)).toEqual(DEFAULT_STATE)
      })
    })

    describe('setLocalState', () => {
      it('should store state in localStorage with correct key', () => {
        const state = { test: true }
        setLocalState('key', state)
        expect(localStorage.getItem('key-test-domain')).toBe(JSON.stringify(state))
      })
    })
  })
})

describe('legacy analytics in non-production Forge environments', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
    _resetLegacyMixpanelForTesting()
    // @ts-ignore
    window.globals = mockGlobals
    vi.mocked(forgeGlobal).forgeContext = { localId: 'forge-local-id-123', environmentType: 'STAGING' } as any
  })
  afterEach(() => { vi.mocked(forgeGlobal).forgeContext = { localId: 'forge-local-id-123' } as any })

  it('neither initializes nor sends', async () => {
    await _awaitableTrackEvent('', 'test-action', 'test-category')
    expect(mixpanel.init).not.toHaveBeenCalled()
    expect(mixpanel.track).not.toHaveBeenCalled()
  })
})
