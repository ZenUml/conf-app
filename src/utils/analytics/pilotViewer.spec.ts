import { afterEach, expect, it, vi } from 'vitest'
import { observePilot, pilotDocument } from './pilotViewer'
import { callRemote } from '@/utils/requestUtil'
import forgeGlobal from '@/model/globals/forgeGlobal'
import { rememberLoadedCustomContentVersion } from '@/features/feedback/loadedCustomContentVersion'
vi.mock('@/utils/requestUtil', () => ({ callRemote: vi.fn(async () => ({ active: true })) }))
const original = forgeGlobal.forgeContext
afterEach(() => {
  window.dispatchEvent(new Event('pagehide'))
  forgeGlobal.forgeContext = original
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  document.body.replaceChildren()
})
it('requires continuous foreground exposure and pins the cached version across background refresh', async () => {
  vi.useFakeTimers()
  document.body.innerHTML = '<div class="mermaid-diagram"><svg></svg></div>'
  let intersect: (ratio: number) => void
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(fn: Function) {
        intersect = (ratio) =>
          fn([
            { intersectionRatio: ratio, isIntersecting: ratio > 0, intersectionRect: { width: 20, height: 20 } },
          ])
      }
      observe() {}
      disconnect() {}
    },
  )
  forgeGlobal.forgeContext = {
    ...original,
    accountId: 'viewer',
    cloudId: 'site',
    extension: { config: { customContentId: '777' } },
  } as typeof original
  pilotDocument('777', 3)
  rememberLoadedCustomContentVersion('777', 4)
  observePilot('mermaid')
  intersect!(0.6)
  await vi.advanceTimersByTimeAsync(900)
  intersect!(0.1)
  await vi.advanceTimersByTimeAsync(1200)
  expect(callRemote).toHaveBeenCalledTimes(1)
  intersect!(0.5)
  await vi.advanceTimersByTimeAsync(1000)
  expect(vi.mocked(callRemote).mock.calls[1][2].events).toMatchObject({
    name: 'diagram_visible',
    version: 3,
    visibleMs: 1000,
  })
})
