import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const h = vi.hoisted(() => ({ mountRoot: vi.fn(), publish: vi.fn(), recovery: vi.fn() }))

vi.mock('@/model/globals', () => ({ default: { apWrapper: {
  getCustomContentByIdV2: vi.fn(async () => ({
    id: '7', authorId: 'sam', createdAt: '2026-12-10T12:08:00Z',
    version: { number: 1, authorId: 'sam', createdAt: '2026-12-10T12:08:00Z' },
    value: { id: '7', diagramType: 'asyncapi', code: 'asyncapi: 2.6.0' },
  })),
} } }))
vi.mock('@/model/globals/forgeGlobal', () => ({
  default: {}, getView: vi.fn(), openModal: vi.fn(),
  getContext: vi.fn(async () => ({ extension: { config: { customContentId: '7' }, modal: { macroMode: 'fullscreen' } } })),
}))
vi.mock('@/components/Viewer/AsyncApiViewer/AsyncApiViewer', () => ({ default: () => null }))
vi.mock('@/components/Viewer/AsyncApiViewer/AsyncApiMacroViewer.vue', () => ({ default: {} }))
vi.mock('@/services/MacroMetrics', () => ({ default: { reportMacroMetrics: vi.fn(async () => {}) } }))
vi.mock('@/model/ContentProvider/Persistence', () => ({ saveToPlatform: vi.fn() }))
vi.mock('@/mount-root', () => ({ mountRoot: h.mountRoot }))
vi.mock('@/EventBus', () => ({ default: { $on: vi.fn(), $emit: vi.fn() } }))
vi.mock('@/utils/guardEditClick', () => ({ guardEditClick: vi.fn() }))
vi.mock('@/utils/viewerLoadOutcome', () => ({ publishDiagramAttribution: h.publish }))
vi.mock('@/utils/paywall/mountPaywallGate', () => ({ tryFullscreenViewerPaywall: h.recovery }))

beforeEach(() => {
  vi.resetModules()
  h.publish.mockClear()
  document.body.innerHTML = '<div id="app"></div>'
})
afterEach(() => { document.body.innerHTML = '' })

it.each([
  ['opens directly', false],
  ['opens inside the Fullscreen access screen', true],
])('gives the viewer its authors when Fullscreen %s', async (_, handled) => {
  h.recovery.mockResolvedValue(handled)
  await import('./forge-asyncapi-viewer')
  await vi.waitFor(() => expect(h.publish).toHaveBeenCalledOnce())
  expect(h.publish).toHaveBeenCalledWith(expect.objectContaining({ customContentId: '7', createdByAccountId: 'sam' }))
})

it('says the document may be on another page or site when it cannot be loaded', async () => {
  const globals = (await import('@/model/globals')).default
  vi.mocked(globals.apWrapper.getCustomContentByIdV2).mockRejectedValueOnce(new Error('404'))
  h.recovery.mockResolvedValue(false)
  h.mountRoot.mockClear()
  await import('./forge-asyncapi-viewer')
  await vi.waitFor(() => expect(h.mountRoot).toHaveBeenCalled())
  expect(JSON.stringify(h.mountRoot.mock.calls[0])).toContain('stored on another page or site')
})
