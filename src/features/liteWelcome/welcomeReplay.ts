import { view } from '@forge/bridge'
import { startClarityReplayFor } from '@/utils/analytics/trackAnalyticsEvent'

// Replay is optional. Give Forge and the browser a bounded window to confirm
// that the modal is still open and actually visible.
const VISIBILITY_DEADLINE_MS = 5_000

export function createWelcomeReplay() {
  const lifetime = new AbortController()
  let observer: IntersectionObserver | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function stopObserving() {
    clearTimeout(timer)
    observer?.disconnect()
    observer = undefined
    document.removeEventListener('visibilitychange', refreshObservation)
  }

  function close() {
    lifetime.abort()
    stopObserving()
    window.removeEventListener('pagehide', close)
  }

  let target: Element
  function refreshObservation() {
    observer?.disconnect()
    observer?.takeRecords()
    if (document.visibilityState === 'visible') observer?.observe(target)
  }

  async function observe(container: Element) {
    if (lifetime.signal.aborted || typeof IntersectionObserverEntry === 'undefined'
      || !('isVisible' in IntersectionObserverEntry.prototype)) return
    target = container
    const deadline = performance.now() + VISIBILITY_DEADLINE_MS
    timer = setTimeout(close, VISIBILITY_DEADLINE_MS)
    window.addEventListener('pagehide', close, { once: true })

    try {
      await view.onClose(async () => close())
      if (lifetime.signal.aborted) return
      const options: IntersectionObserverInit & { trackVisibility: boolean; delay: number } = {
        trackVisibility: true,
        delay: 100,
      }
      observer = new IntersectionObserver(entries => {
        const entry = entries.at(-1) as (IntersectionObserverEntry & { isVisible: boolean }) | undefined
        if (!observer || lifetime.signal.aborted || performance.now() >= deadline || document.visibilityState !== 'visible'
          || !entry?.isVisible || entry.intersectionRatio <= 0) return
        stopObserving()
        startClarityReplayFor('welcome', lifetime.signal)
      }, options)
      document.addEventListener('visibilitychange', refreshObservation)
      refreshObservation()
    } catch {
      close()
    }
  }

  return { observe, close }
}
