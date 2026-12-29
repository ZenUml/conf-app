import { expect, it, vi } from 'vitest'
import EventBus from '@/EventBus'

// Both fixture files run this in one worker. Each checks that no listener is
// already there, then leaves one behind, so whichever file runs second fails
// when the per-file reset misses the bus, in either order.
export function listenersDoNotCrossFiles(): void {
  it('starts with no listener from the previous file', () => {
    const fromThisFile = vi.fn()
    const emitted = vi.fn()
    const holder = globalThis as typeof globalThis & { __eventBusProbe?: () => void }
    holder.__eventBusProbe = emitted
    EventBus.$emit('open-feedback')
    expect(emitted).not.toHaveBeenCalled()

    EventBus.$on('open-feedback', () => { holder.__eventBusProbe?.(); fromThisFile() })
  })
}
