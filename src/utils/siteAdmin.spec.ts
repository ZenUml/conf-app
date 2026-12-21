import { beforeEach, describe, expect, it, vi } from 'vitest'

const forgeRequest = vi.fn()
vi.mock('@/utils/requestUtil', () => ({ forgeRequest: (...args: unknown[]) => forgeRequest(...args) }))
vi.mock('@/model/globals/forgeGlobal', () => ({ default: { forgeContext: { accountId: 'acc-1' } } }))
import forgeGlobal from '@/model/globals/forgeGlobal'
import { _resetSiteAdminCacheForTest, isViewerSiteAdmin } from './siteAdmin'

describe('isViewerSiteAdmin', () => {
  beforeEach(() => {
    forgeRequest.mockReset()
    _resetSiteAdminCacheForTest()
    ;(forgeGlobal as any).forgeContext = { accountId: 'acc-1' }
  })

  it('is true for a member of an admin group, read as the user', async () => {
    forgeRequest.mockResolvedValue({ results: [{ name: 'confluence-users' }, { name: 'confluence-admins-example' }] })
    await expect(isViewerSiteAdmin()).resolves.toBe(true)
    expect(forgeRequest).toHaveBeenCalledWith('/wiki/rest/api/user/memberof?accountId=acc-1&start=0&limit=200')
  })

  it('is false when no group matches', async () => {
    forgeRequest.mockResolvedValue({ results: [{ name: 'confluence-users' }, { name: 'site-admins-lookalike' }] })
    await expect(isViewerSiteAdmin()).resolves.toBe(false)
  })

  it('is unknown (null) for an error envelope, a thrown request, or no signed-in user', async () => {
    forgeRequest.mockResolvedValueOnce({ errors: [{ message: 'forbidden' }] })
    await expect(isViewerSiteAdmin()).resolves.toBeNull()
    _resetSiteAdminCacheForTest()
    forgeRequest.mockRejectedValueOnce(new Error('offline'))
    await expect(isViewerSiteAdmin()).resolves.toBeNull()
    _resetSiteAdminCacheForTest()
    ;(forgeGlobal as any).forgeContext = {}
    await expect(isViewerSiteAdmin()).resolves.toBeNull()
    expect(forgeRequest).toHaveBeenCalledTimes(2)
  })

  it('asks once per account', async () => {
    forgeRequest.mockResolvedValue({ results: [{ name: 'site-admins' }] })
    await isViewerSiteAdmin()
    await isViewerSiteAdmin()
    expect(forgeRequest).toHaveBeenCalledTimes(1)
  })
})
