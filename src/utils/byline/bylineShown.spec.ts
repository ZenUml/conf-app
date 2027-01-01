import { beforeEach, describe, expect, it, vi } from 'vitest'

const getBylineHidden = vi.fn()
vi.mock('@/apis/bylineVisibility', () => ({ getBylineHidden: () => getBylineHidden() }))
const forge = vi.hoisted(() => ({ forgeContext: { accountId: 'acc-1' } as { accountId?: string } }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: forge }))
import { canPointToByline } from './bylineShown'

describe('canPointToByline', () => {
  beforeEach(() => { vi.clearAllMocks(); forge.forgeContext = { accountId: 'acc-1' } })

  it('is true on Lite only while the links are known to be shown', async () => {
    getBylineHidden.mockResolvedValueOnce(false)
    expect(await canPointToByline('lite')).toBe(true)
    getBylineHidden.mockResolvedValueOnce(true)
    expect(await canPointToByline('lite')).toBe(false)
    getBylineHidden.mockRejectedValueOnce(new Error('down'))
    expect(await canPointToByline('lite')).toBe(false)
  })

  it('does not wait for a slow answer', async () => {
    vi.useFakeTimers()
    getBylineHidden.mockReturnValueOnce(new Promise(() => {}))
    const answer = canPointToByline('lite')
    await vi.advanceTimersByTimeAsync(2000)
    expect(await answer).toBe(false)
    vi.useRealTimers()
  })

  it('asks nothing for other products and anonymous viewers', async () => {
    expect(await canPointToByline('full')).toBe(true)
    forge.forgeContext = {}
    expect(await canPointToByline('lite')).toBe(false)
    expect(getBylineHidden).not.toHaveBeenCalled()
  })
})
