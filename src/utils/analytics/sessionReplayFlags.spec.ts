import { describe, it, expect, vi } from 'vitest'
import {
  getSessionReplayConfig,
  mapEnvironment,
  FULL_FLAG,
  readWithSessionReplayFlags,
  resetSessionReplayFlagsForTests,
} from './sessionReplayFlags'

function fakeClient(flags: Record<string, boolean>) {
  return {
    initialize: vi.fn(async () => undefined),
    checkFlag: vi.fn((name: string, defaultValue = false) => flags[name] ?? defaultValue),
    shutdown: vi.fn(),
  }
}

const FORGE_CONTEXT = {
  cloudId: 'example-cloud-id',
  accountId: 'account-123',
  environmentType: 'PRODUCTION',
}

describe('mapEnvironment', () => {
  it.each([
    ['DEVELOPMENT', 'development'],
    ['STAGING', 'staging'],
    ['PRODUCTION', 'production'],
    ['weird', 'production'],
    [undefined, 'production'],
  ])('maps %s → %s', (input, expected) => {
    expect(mapEnvironment(input)).toBe(expected)
  })
})

describe('getSessionReplayConfig (Forge feature flags)', () => {
  it('initializes with installContext + lowercased environment', async () => {
    const client = fakeClient({ [FULL_FLAG]: true })
    await getSessionReplayConfig({
      createClient: async () => client,
      getForgeContext: async () => FORGE_CONTEXT,
    })
    // Custom UI context has no installContext field — the install ARI is
    // constructed from cloudId and passed as an attribute (client-SDK docs).
    expect(client.initialize).toHaveBeenCalledWith(
      {
        attributes: { installContext: 'ari:cloud:confluence::site/example-cloud-id' },
        identifiers: { accountId: 'account-123' },
      },
      { environment: 'production' },
    )
    expect(client.shutdown).toHaveBeenCalledOnce()
  })

  it('targeted install → 100%', async () => {
    const result = await getSessionReplayConfig({
      createClient: async () => fakeClient({ [FULL_FLAG]: true }),
      getForgeContext: async () => FORGE_CONTEXT,
    })
    expect(result).toEqual({ percent: 100, source: 'targeted' })
  })

  it('not targeted → off (0%)', async () => {
    const result = await getSessionReplayConfig({
      createClient: async () => fakeClient({ [FULL_FLAG]: false }),
      getForgeContext: async () => FORGE_CONTEXT,
    })
    expect(result).toEqual({ percent: 0, source: 'off' })
  })

  it('fails closed (0%) when there is no cloudId — standalone / non-Forge', async () => {
    const client = fakeClient({ [FULL_FLAG]: true })
    const result = await getSessionReplayConfig({
      createClient: async () => client,
      getForgeContext: async () => ({ accountId: 'a', environmentType: 'PRODUCTION' }),
    })
    expect(result).toEqual({ percent: 0, source: 'off' })
    // Never even constructs the client without an install to target.
    expect(client.initialize).not.toHaveBeenCalled()
  })

  it('fails closed (0%) when flag evaluation throws', async () => {
    const result = await getSessionReplayConfig({
      createClient: async () => {
        throw new Error('bridge unavailable')
      },
      getForgeContext: async () => FORGE_CONTEXT,
    })
    expect(result).toEqual({ percent: 0, source: 'off' })
  })

  it('still shuts the client down when checkFlag throws', async () => {
    const client = {
      initialize: vi.fn(async () => undefined),
      checkFlag: vi.fn(() => {
        throw new Error('boom')
      }),
      shutdown: vi.fn(),
    }
    const result = await getSessionReplayConfig({
      createClient: async () => client,
      getForgeContext: async () => FORGE_CONTEXT,
    })
    expect(result).toEqual({ percent: 0, source: 'off' })
    expect(client.shutdown).toHaveBeenCalledOnce()
  })
})

describe('flags answered by the same initialize (one combined read)', () => {
  it('answers diagram-comments-enabled from the session-replay client: one initialize, no second client', async () => {
    resetSessionReplayFlagsForTests()
    const client = fakeClient({ 'diagram-comments-enabled': true })
    const answer = readWithSessionReplayFlags('diagram-comments-enabled')
    await getSessionReplayConfig({ createClient: async () => client, getForgeContext: async () => FORGE_CONTEXT })
    await expect(answer).resolves.toBe(true)
    expect(client.initialize).toHaveBeenCalledTimes(1)
    expect(client.checkFlag).toHaveBeenCalledWith('diagram-comments-enabled', false)
  })

  it('is false when the flag is off, when the evaluation fails, and without a cloudId', async () => {
    resetSessionReplayFlagsForTests()
    await getSessionReplayConfig({ createClient: async () => fakeClient({}), getForgeContext: async () => FORGE_CONTEXT })
    await expect(readWithSessionReplayFlags('diagram-comments-enabled')).resolves.toBe(false)

    resetSessionReplayFlagsForTests()
    const broken = fakeClient({})
    broken.initialize.mockRejectedValueOnce(new Error('bridge down'))
    await getSessionReplayConfig({ createClient: async () => broken, getForgeContext: async () => FORGE_CONTEXT })
    await expect(readWithSessionReplayFlags('diagram-comments-enabled')).resolves.toBe(false)

    resetSessionReplayFlagsForTests()
    await getSessionReplayConfig({ createClient: async () => fakeClient({ 'diagram-comments-enabled': true }), getForgeContext: async () => ({}) as any })
    await expect(readWithSessionReplayFlags('diagram-comments-enabled')).resolves.toBe(false)
  })
})

describe('the answer is kept for the UTC day (repeat views send no analytics, so no initialize)', () => {
  function memoryStorage() {
    const data = new Map<string, string>()
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
  }
  const DAY1 = Date.parse('2026-12-10T08:00:00Z')
  const DAY1_LATER = Date.parse('2026-12-10T23:30:00Z')
  const DAY2 = Date.parse('2026-12-11T00:10:00Z')

  it('a repeat view the same day reads the first view\'s answer without an initialize of its own', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    await getSessionReplayConfig({
      createClient: async () => fakeClient({ 'diagram-comments-enabled': true }),
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })

    resetSessionReplayFlagsForTests() // a new iframe: this view sends no kept event, so it never initializes
    await expect(readWithSessionReplayFlags('diagram-comments-enabled', {
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1_LATER,
    })).resolves.toBe(true)
  })

  it('is per site: another cloudId does not reuse the answer', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    await getSessionReplayConfig({
      createClient: async () => fakeClient({ 'diagram-comments-enabled': true }),
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })
    resetSessionReplayFlagsForTests()
    const other = readWithSessionReplayFlags('diagram-comments-enabled', {
      getForgeContext: async () => ({ ...FORGE_CONTEXT, cloudId: 'other-site' }), storage, clock: () => DAY1,
    })
    await getSessionReplayConfig({
      createClient: async () => fakeClient({}),
      getForgeContext: async () => ({ ...FORGE_CONTEXT, cloudId: 'other-site' }), storage, clock: () => DAY1,
    })
    await expect(other).resolves.toBe(false)
  })

  it('a new UTC day ignores yesterday\'s answer and waits for the first view to refresh it', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    await getSessionReplayConfig({
      createClient: async () => fakeClient({ 'diagram-comments-enabled': true }),
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })

    resetSessionReplayFlagsForTests()
    const firstViewNextDay = readWithSessionReplayFlags('diagram-comments-enabled', {
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY2,
    })
    // The flag was turned off overnight; the first view of the day reads it.
    await getSessionReplayConfig({
      createClient: async () => fakeClient({}),
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY2,
    })
    await expect(firstViewNextDay).resolves.toBe(false)

    resetSessionReplayFlagsForTests() // a repeat view later that day keeps the refreshed answer
    await expect(readWithSessionReplayFlags('diagram-comments-enabled', {
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY2,
    })).resolves.toBe(false)
  })

  it('a failed evaluation does not overwrite the day\'s answer', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    await getSessionReplayConfig({
      createClient: async () => fakeClient({ 'diagram-comments-enabled': true }),
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })
    resetSessionReplayFlagsForTests()
    const broken = fakeClient({})
    broken.initialize.mockRejectedValue(new Error('bridge down'))
    await getSessionReplayConfig({ createClient: async () => broken, getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1 })
    resetSessionReplayFlagsForTests()
    await expect(readWithSessionReplayFlags('diagram-comments-enabled', {
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1_LATER,
    })).resolves.toBe(true)
  })
})
