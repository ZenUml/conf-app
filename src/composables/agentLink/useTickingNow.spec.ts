import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { isRecentlyActive, secondsLeft, useTickingNow } from './useTickingNow'
import { ACTIVITY_LINGER_MS } from './useAgentLinkSession'

describe('useTickingNow', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => vi.useRealTimers())

  function setup(initial: number | null) {
    const source = ref<number | null>(initial)
    const scope = effectScope()
    const now = scope.run(() => useTickingNow(() => source.value, (v) => v !== null))!
    return { source, scope, now }
  }

  it('ticks every second while active', () => {
    const { now, scope } = setup(5)
    expect(now.value).toBe(1_000_000)
    vi.advanceTimersByTime(1000)
    expect(now.value).toBe(1_001_000)
    vi.advanceTimersByTime(2000)
    expect(now.value).toBe(1_003_000)
    scope.stop()
  })

  it('does not tick while inactive', () => {
    const { now, scope } = setup(null)
    vi.advanceTimersByTime(3000)
    expect(now.value).toBe(1_000_000)
    expect(vi.getTimerCount()).toBe(0)
    scope.stop()
  })

  it('stops when the source turns inactive and restarts, refreshed, when it turns active again', async () => {
    const { source, now, scope } = setup(5)
    source.value = null
    await nextTick()
    vi.advanceTimersByTime(3000)
    expect(now.value).toBe(1_000_000)
    expect(vi.getTimerCount()).toBe(0)

    source.value = 7
    await nextTick()
    expect(now.value).toBe(1_003_000)
    vi.advanceTimersByTime(1000)
    expect(now.value).toBe(1_004_000)
    scope.stop()
  })

  it('refreshes now at once when the source changes while active', async () => {
    const { source, now, scope } = setup(5)
    vi.advanceTimersByTime(500)
    expect(now.value).toBe(1_000_000)
    source.value = 6
    await nextTick()
    expect(now.value).toBe(1_000_500)
    expect(vi.getTimerCount()).toBe(1)
    scope.stop()
  })

  it('clears the interval when its scope ends (component unmount)', () => {
    const { now, scope } = setup(5)
    scope.stop()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(3000)
    expect(now.value).toBe(1_000_000)
  })
})

describe('isRecentlyActive', () => {
  it('is false with no activity', () => {
    expect(isRecentlyActive(10_000, null)).toBe(false)
    expect(isRecentlyActive(10_000, undefined)).toBe(false)
  })
  it('is true just inside the linger window and false at exactly ACTIVITY_LINGER_MS', () => {
    expect(isRecentlyActive(10_000 + ACTIVITY_LINGER_MS - 1, 10_000)).toBe(true)
    expect(isRecentlyActive(10_000 + ACTIVITY_LINGER_MS, 10_000)).toBe(false)
  })
})

describe('secondsLeft', () => {
  it('rounds a part second up', () => {
    expect(secondsLeft(0, 1)).toBe(1)
    expect(secondsLeft(0, 1000)).toBe(1)
    expect(secondsLeft(0, 1001)).toBe(2)
  })
  it('is 0 at and after the deadline', () => {
    expect(secondsLeft(5000, 5000)).toBe(0)
    expect(secondsLeft(9000, 5000)).toBe(0)
  })
})
