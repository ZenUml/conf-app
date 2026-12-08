import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const resolveInsertHintRollout = vi.hoisted(() => vi.fn())
const forgeRequest = vi.hoisted(() => vi.fn())
vi.mock('@/apis/aiTitleFeatureFlag', () => ({ resolveInsertHintRollout }))
vi.mock('@/utils/requestUtil', () => ({ forgeRequest }))
vi.mock('@/model/globals', () => ({
  default: {
    apWrapper: {
      getMacroContentTypes: () => ['forge:app:env:zenuml-content-sequence', 'forge:app:env:zenuml-content-graph'],
    },
  },
}))

import forgeGlobal from '@/model/globals/forgeGlobal'
import { getLocalState } from '@/utils/window'
import { INSERT_HINT_STATE_KEY, isInsertHintPendingNow } from './insertHint'
import { buildInsertHintCreatorCql, resolveInsertHintEligibility } from './insertHintEligibility'

const original = (forgeGlobal as any).forgeContext
const NOW = new Date('2026-12-15T00:00:00.000Z')
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000).toISOString()
const result = (createdDate: string) => ({ results: [{ content: { id: '123', history: { createdDate } } }] })

describe('resolveInsertHintEligibility', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
    resolveInsertHintRollout.mockReset()
    resolveInsertHintRollout.mockResolvedValue('site_rule')
    forgeRequest.mockReset()
    forgeRequest.mockResolvedValue({ results: [] })
    localStorage.clear()
    localStorage.setItem('mockClientDomain', 'example-tenant')
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    ;(forgeGlobal as any).forgeContext = {
      accountId: 'acct-1',
      extension: { location: 'https://example-tenant.atlassian.net/wiki/spaces/ENG/pages/edit-v2/555' },
    }
  })
  afterEach(() => {
    vi.useRealTimers()
    ;(forgeGlobal as any).forgeContext = original
    vi.unstubAllEnvs()
    localStorage.clear()
  })

  it('asks for the newest diagram of this variant created by the current user', () => {
    expect(buildInsertHintCreatorCql(['forge:a:b:zenuml-content-sequence', 'forge:a:b:zenuml-content-graph'])).toBe(
      '(type="forge:a:b:zenuml-content-sequence" or type="forge:a:b:zenuml-content-graph") and creator = currentUser() order by created desc',
    )
  })

  it('no results: eligible never_creator, in one request', async () => {
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'eligible', audience: 'never_creator', rollout: 'site_rule' })
    expect(forgeRequest).toHaveBeenCalledTimes(1)
    const url = forgeRequest.mock.calls[0][0] as string
    expect(url.startsWith('/wiki/rest/api/search?cql=')).toBe(true)
    expect(url).toContain('&limit=1')
    expect(url).toContain('&expand=content.history')
    expect(decodeURIComponent(url)).toContain('creator = currentUser() order by created desc')
  })

  it('does not search when the flag is off', async () => {
    resolveInsertHintRollout.mockResolvedValue(null)
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'flag-off' })
    expect(forgeRequest).not.toHaveBeenCalled()
  })

  it('a new install keeps its rollout on the result', async () => {
    resolveInsertHintRollout.mockResolvedValue('new_install')
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'eligible', audience: 'never_creator', rollout: 'new_install' })
  })

  it('newest diagram 31 days ago: eligible lapsed_creator', async () => {
    forgeRequest.mockResolvedValue(result(daysAgo(31)))
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'eligible', audience: 'lapsed_creator', rollout: 'site_rule' })
  })

  it('newest diagram 5 days ago: active-creator, activeUntil stored, banner no longer pending', async () => {
    const created = daysAgo(5)
    forgeRequest.mockResolvedValue(result(created))
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'active-creator' })
    const user = getLocalState(INSERT_HINT_STATE_KEY, null).users['acct-1']
    expect(user.activeUntil).toBe(new Date(Date.parse(created) + 30 * 24 * 60 * 60 * 1000).toISOString())
    expect(isInsertHintPendingNow()).toBe(false)
  })

  it('a hit without createdDate is unknown and stores nothing', async () => {
    forgeRequest.mockResolvedValue({ results: [{ content: { id: '123', history: {} } }] })
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'unknown' })
    expect(isInsertHintPendingNow()).toBe(true)
  })

  it('an unparsable createdDate is unknown', async () => {
    forgeRequest.mockResolvedValue(result('not a date'))
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'unknown' })
  })

  it('an error envelope (no results array) is unknown, not "never created"', async () => {
    forgeRequest.mockResolvedValue({ statusCode: 400, message: 'Could not parse cql' })
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'unknown' })
    expect(isInsertHintPendingNow()).toBe(true)
  })

  it('a failed search is unknown', async () => {
    forgeRequest.mockRejectedValue(new Error('network'))
    await expect(resolveInsertHintEligibility()).resolves.toEqual({ status: 'unknown' })
  })
})
