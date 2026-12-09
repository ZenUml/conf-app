import { getCurrentScope, onScopeDispose, readonly, ref, watch, type Ref } from 'vue'
import { ACTIVITY_LINGER_MS } from './useAgentLinkSession'

/**
 * A "current time" ref that ticks every `intervalMs` while `active(source())`
 * is true. Every change of `source()` re-evaluates: when active, the clock
 * restarts and `now` is refreshed at once (a new deadline or activity time
 * shows without waiting for the next tick); when not, the interval stops.
 * The interval is cleared when the owning component or effect scope ends.
 *
 * Shared by the Agent Link status chips (#861), which each had a copy.
 */
export function useTickingNow<T>(
  source: () => T,
  active: (value: T) => boolean,
  intervalMs = 1000,
): Readonly<Ref<number>> {
  const now = ref(Date.now())
  let timer: ReturnType<typeof setInterval> | null = null

  function stop() {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }
  function start() {
    stop()
    now.value = Date.now()
    timer = setInterval(() => {
      now.value = Date.now()
    }, intervalMs)
  }

  watch(source, (value) => (active(value) ? start() : stop()), { immediate: true })
  if (getCurrentScope()) onScopeDispose(stop)

  return readonly(now)
}

/** True while the last agent activity is less than ACTIVITY_LINGER_MS old. */
export function isRecentlyActive(nowMs: number, lastActivityAt: number | null | undefined): boolean {
  if (lastActivityAt === null || lastActivityAt === undefined) return false
  return nowMs - lastActivityAt < ACTIVITY_LINGER_MS
}

/** Whole seconds until `expiresAt`, rounded up; 0 once it has passed. */
export function secondsLeft(nowMs: number, expiresAt: number): number {
  return Math.max(0, Math.ceil((expiresAt - nowMs) / 1000))
}
