import { describe, it, expect } from 'vitest'
import { createConnectMcpShownRecord, mcpButtonShownSample } from './connectMcpShown'

const DAY = 24 * 60 * 60 * 1000
const T0 = Date.UTC(2026, 9, 15, 9, 0, 0)

function memoryStorage() {
  const data = new Map<string, string>()
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => { data.set(k, v) },
  }
}

describe('createConnectMcpShownRecord', () => {
  const scope = { cloudId: 'cloud-1', accountId: 'acc-1' }

  it('reports the first showing of each UTC day only', () => {
    const storage = memoryStorage()
    let now = T0
    const record = createConnectMcpShownRecord(scope, storage, () => now)
    expect(record.recordShown()).toBe(true)
    expect(record.recordShown()).toBe(false)
    now = T0 + 10 * 60 * 60 * 1000 // 19:00 UTC, same day
    expect(createConnectMcpShownRecord(scope, storage, () => now).recordShown()).toBe(false)
    now = T0 + DAY
    expect(record.recordShown()).toBe(true)
  })

  it('keeps separate records per site and account', () => {
    const storage = memoryStorage()
    expect(createConnectMcpShownRecord(scope, storage, () => T0).recordShown()).toBe(true)
    expect(createConnectMcpShownRecord({ cloudId: 'cloud-2', accountId: 'acc-1' }, storage, () => T0).recordShown()).toBe(true)
    expect(createConnectMcpShownRecord({ cloudId: 'cloud-1', accountId: 'acc-2' }, storage, () => T0).recordShown()).toBe(true)
  })

  it('emits nothing without storage', () => {
    expect(createConnectMcpShownRecord(scope, null, () => T0).recordShown()).toBe(false)
  })

  it('emits nothing when storage throws', () => {
    const throwing = {
      getItem: () => { throw new Error('denied') },
      setItem: () => { throw new Error('denied') },
    }
    expect(createConnectMcpShownRecord(scope, throwing, () => T0).recordShown()).toBe(false)
  })
})

describe('mcpButtonShownSample (December 2026 emergency window)', () => {
  const DEC = Date.parse('2026-12-10T03:00:00Z')
  const NOV = Date.parse('2026-11-20T03:00:00Z')

  it.each(['toolbar', 'more_menu'])('keeps 10%% of %s impressions, stamped 0.1', (placement) => {
    expect(mcpButtonShownSample(placement, DEC, () => 0.05)).toEqual({ keep: true, rate: 0.1 })
    expect(mcpButtonShownSample(placement, DEC, () => 0.1)).toEqual({ keep: false, rate: 0.1 })
  })

  it.each(['fullscreen_card', 'editor_new_diagram', 'editor_tip'])('leaves the promotional entry point %s unchanged', (placement) => {
    expect(mcpButtonShownSample(placement, DEC, () => 0.99)).toEqual({ keep: true, rate: 1 })
  })

  it('is off outside December 2026', () => {
    expect(mcpButtonShownSample('toolbar', NOV, () => 0.99)).toEqual({ keep: true, rate: 1 })
    expect(mcpButtonShownSample('toolbar', Date.parse('2027-01-01T00:00:00Z'), () => 0.99)).toEqual({ keep: true, rate: 1 })
  })
})
