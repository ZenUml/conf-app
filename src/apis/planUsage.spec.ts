import { beforeEach, describe, expect, it, vi } from 'vitest'

const callRemote = vi.hoisted(() => vi.fn())
vi.mock('@/utils/requestUtil', () => ({ callRemote }))

import { getPlanUsage } from './planUsage'

describe('getPlanUsage', () => {
  beforeEach(() => { callRemote.mockReset() })

  it('reads the usage through the Forge remote call and names no site', async () => {
    callRemote.mockResolvedValue({ totalMacros: 131, macrosLimit: 100, overLimitSpaces: [], spaces: [], isStale: false })
    await expect(getPlanUsage()).resolves.toMatchObject({ totalMacros: 131, macrosLimit: 100, isStale: false })
    expect(callRemote.mock.calls).toEqual([['/api/plan-usage']])
  })

  it('passes a failed call on to the caller', async () => {
    callRemote.mockRejectedValue(new Error('HTTP 401'))
    await expect(getPlanUsage()).rejects.toThrow('HTTP 401')
  })
})
