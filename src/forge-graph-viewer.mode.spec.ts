import { beforeEach, describe, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({
  bootstrapForgeViewer: vi.fn(async () => undefined),
  ensureDrawioViewerLoaded: vi.fn(async () => undefined),
  guardEditClick: vi.fn(async () => true),
  eventBusOn: vi.fn(),
  getContext: vi.fn(async (): Promise<any> => ({
    extension: {
      config: {
        customContentId: 'cc-board-1',
        graphEditorMode: 'board',
      },
    },
  })),
}))

const mockGlobals = vi.hoisted(() => ({
  apWrapper: {
    loadCustomContentWithOrphanRecovery: vi.fn(async () => ({
      customContent: {
        value: {
          diagramType: 'graph',
          graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
          boardGraphXml: '',
        },
      },
      probeResult: {},
    })),
  },
}))

vi.mock('@/utils/viewerBootstrap', () => ({
  bootstrapForgeViewer: h.bootstrapForgeViewer,
}))
vi.mock('@/utils/drawio/loadDrawioViewer', () => ({
  ensureDrawioViewerLoaded: h.ensureDrawioViewerLoaded,
}))
vi.mock('@/model/globals', () => ({ default: mockGlobals }))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: { isForge: true, isLite: false, isDiagramly: false, isAsyncApi: false },
  getContext: h.getContext,
  openModal: vi.fn(),
}))
vi.mock('@/EventBus', () => ({
  default: { $on: h.eventBusOn },
}))
vi.mock('@/utils/guardEditClick', () => ({
  guardEditClick: h.guardEditClick,
}))

describe('Forge graph viewer mode bootstrap', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.resetModules()
    // clearAllMocks keeps implementations and queued Once values; a test that
    // swaps them would otherwise leak into whichever test runs next.
    h.getContext.mockReset()
    h.getContext.mockImplementation(async () => ({
      extension: { config: { customContentId: 'cc-board-1', graphEditorMode: 'board' } },
    }))
    mockGlobals.apWrapper.loadCustomContentWithOrphanRecovery.mockReset()
    mockGlobals.apWrapper.loadCustomContentWithOrphanRecovery.mockImplementation(async () => ({
      customContent: {
        value: {
          diagramType: 'graph',
          graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
          boardGraphXml: '',
        },
      },
      probeResult: {},
    }))
  })

  it('remembers the loaded custom-content version, so a diagram comment records which version it was placed on', async () => {
    mockGlobals.apWrapper.loadCustomContentWithOrphanRecovery.mockImplementation(async () => ({
      customContent: {
        id: 'cc-board-1',
        version: { number: 7 },
        value: { diagramType: 'graph', graphXml: '<mxfile><diagram name="Diagram" /></mxfile>', boardGraphXml: '' },
      },
      probeResult: {},
    }))
    await import('./forge-graph-viewer')
    await vi.waitFor(() => expect(h.bootstrapForgeViewer).toHaveBeenCalled())
    const options = (h.bootstrapForgeViewer.mock.calls[0] as any[])[0]
    await options.loadDiagram()
    const { loadedCustomContentVersion } = await import('@/features/feedback/loadedCustomContentVersion')
    expect(loadedCustomContentVersion('cc-board-1')).toBe(7)
  })

  it('passes the persisted Board mode into the mounted viewer', async () => {
    await import('./forge-graph-viewer')

    await vi.waitFor(() => expect(h.bootstrapForgeViewer).toHaveBeenCalled())
    expect(h.bootstrapForgeViewer).toHaveBeenCalledWith(expect.objectContaining({
      contentProps: { graphEditorMode: 'board' },
    }))
  })

  it('returns a real Board load failure from bootstrap instead of the Diagram document', async () => {
    await import('./forge-graph-viewer')

    await vi.waitFor(() => expect(h.bootstrapForgeViewer).toHaveBeenCalled())
    const [options] = h.bootstrapForgeViewer.mock.calls.at(-1) as any[]
    const result = await options.loadDiagram()

    expect(result).toMatchObject({
      loadError: {
        errorClass: 'malformed',
        errorCode: 'board_document_empty',
      },
    })
    // Keep the fetched Diagram object intact for diagnostics and to prove the
    // fail-fast path does not mutate or replace the legacy Diagram source.
    expect(result.doc).toMatchObject({
      graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
      boardGraphXml: '',
    })
  })

  it('reports malformed Board XML from bootstrap while preserving the fetched document', async () => {
    mockGlobals.apWrapper.loadCustomContentWithOrphanRecovery.mockResolvedValueOnce({
      customContent: {
        value: {
          diagramType: 'graph',
          graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
          boardGraphXml: '<mxfile><diagram name="Board">',
        },
      },
      probeResult: {},
    })

    await import('./forge-graph-viewer')

    await vi.waitFor(() => expect(h.bootstrapForgeViewer).toHaveBeenCalled())
    const [options] = h.bootstrapForgeViewer.mock.calls.at(-1) as any[]
    const result = await options.loadDiagram()

    expect(result).toMatchObject({
      loadError: {
        errorClass: 'malformed',
        errorCode: 'board_document_malformed',
      },
      doc: {
        graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
      },
    })
  })

  // Board mode shipped in v2026.08.250259-diagramly (the published Diagramly
  // release) before boardGraphXml existed, so a macro published in Board mode
  // in that window carries no boardGraphXml field and holds its body in
  // graphXml. Failing that load would show an error panel over a diagram the
  // customer can still see today.
  it('accepts a Board macro published before boardGraphXml existed', async () => {
    mockGlobals.apWrapper.loadCustomContentWithOrphanRecovery.mockResolvedValueOnce({
      customContent: {
        value: {
          diagramType: 'graph',
          graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
        },
      },
      probeResult: {},
    })
    await import('./forge-graph-viewer')

    await vi.waitFor(() => expect(h.bootstrapForgeViewer).toHaveBeenCalled())
    const [options] = h.bootstrapForgeViewer.mock.calls.at(-1) as any[]
    const result = await options.loadDiagram()

    expect(result.loadError).toBeNull()
    expect(result.doc).toMatchObject({
      graphXml: '<mxfile><diagram name="Diagram" /></mxfile>',
    })
  })
  // #561: a graph macro placed by pasting a typed deeplink has no config id.
  // loadDiagram resolves it through resolveEffectiveCustomContentId; the SWR
  // cache key (resolveContentId) and the Edit duplicate gate must see the same
  // id, or a pasted macro is never cached and never guarded.
  describe('a macro placed by pasting a graph deeplink (no config id)', () => {
    const CLOUD = 'bc8bb5b3-09d2-4932-b68c-9b56fab8e34a'
    const pastedContext = () => ({
      cloudId: CLOUD,
      extension: {
        content: { id: 'page-1' },
        config: {},
        parameters: {
          autoConvertLink: `https://confluence.zenuml.com/d/graph/${CLOUD}/425987`,
        },
      },
    })

    it('keys the SWR cache and macro_viewed enrichment on the id loadDiagram loads', async () => {
      h.getContext.mockResolvedValue(pastedContext())
      await import('./forge-graph-viewer')

      await vi.waitFor(() => expect(h.bootstrapForgeViewer).toHaveBeenCalled())
      const [options] = h.bootstrapForgeViewer.mock.calls.at(-1) as any[]

      await options.loadDiagram()
      expect(mockGlobals.apWrapper.loadCustomContentWithOrphanRecovery).toHaveBeenCalledWith(
        'page-1', '425987', expect.anything(),
      )
      expect(options.resolveContentId(pastedContext())).toBe('425987')
    })

    it('keeps the saved config id for an ordinary macro', async () => {
      await import('./forge-graph-viewer')

      await vi.waitFor(() => expect(h.bootstrapForgeViewer).toHaveBeenCalled())
      const [options] = h.bootstrapForgeViewer.mock.calls.at(-1) as any[]

      expect(options.resolveContentId({
        extension: { config: { customContentId: 'cc-board-1' } },
      })).toBe('cc-board-1')
    })

    it('hands the resolved id to the Edit duplicate gate', async () => {
      h.getContext.mockResolvedValue(pastedContext())
      await import('./forge-graph-viewer')

      await vi.waitFor(() => expect(h.eventBusOn).toHaveBeenCalledWith('edit', expect.any(Function)))
      const handler = h.eventBusOn.mock.calls.find(([name]) => name === 'edit')![1]
      await handler()

      expect(h.guardEditClick).toHaveBeenCalledWith({
        customContentId: '425987',
        macroType: 'graph',
      })
    })
  })
})
