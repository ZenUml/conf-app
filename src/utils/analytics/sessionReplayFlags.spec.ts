import { describe, it, expect, vi, beforeEach } from 'vitest'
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

// Each test is a new iframe: its one flag read starts fresh.
beforeEach(() => resetSessionReplayFlagsForTests())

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

describe('the answer is kept for the UTC day (a repeat view with today\'s answer makes no read)', () => {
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
      createClient: async () => fakeClient({ 'diagram-comments-enabled': false }),
      getForgeContext: async () => ({ ...FORGE_CONTEXT, cloudId: 'other-site' }), storage, clock: () => DAY1,
    })
    await getSessionReplayConfig({
      createClient: async () => fakeClient({ 'diagram-comments-enabled': false }),
      getForgeContext: async () => ({ ...FORGE_CONTEXT, cloudId: 'other-site' }), storage, clock: () => DAY1,
    })
    await expect(other).resolves.toBe(false)
  })

  it('a new UTC day ignores yesterday\'s answer and reads the flag again', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    await getSessionReplayConfig({
      createClient: async () => fakeClient({ 'diagram-comments-enabled': true }),
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })

    resetSessionReplayFlagsForTests()
    const firstViewNextDay = readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => fakeClient({ 'diagram-comments-enabled': false }),
      getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY2,
    })
    // The flag was turned off overnight; the first view of the day reads it.
    await getSessionReplayConfig({
      createClient: async () => fakeClient({ 'diagram-comments-enabled': false }),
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

// Defect F (PR #1575, draw.io viewer investigation on bc2e14f61): an iframe
// with no saved answer for the day waited only for its own session-replay
// initialize, which runs on the first kept analytics event. A repeat view
// (macro_viewed repeats are sampled at 1%) usually sends none, so the macro
// had no comments until the next UTC day. The flag read must not depend on a
// sampled analytics event.
describe('the flag read does not depend on analytics', () => {
  function memoryStorage() {
    const data = new Map<string, string>()
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
  }
  const DAY1 = Date.parse('2026-12-10T08:00:00Z')
  const within = <T>(p: Promise<T>, ms = 200) =>
    Promise.race([p, new Promise<'still waiting'>(r => setTimeout(() => r('still waiting'), ms))])

  it('a view with no saved answer and no analytics initialize reads the flag itself, once, and saves it', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    const client = fakeClient({ 'diagram-comments-enabled': true })
    const createClient = vi.fn(async () => client)
    await expect(within(readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient, getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    }))).resolves.toBe(true)
    expect(client.initialize).toHaveBeenCalledTimes(1)
    expect(storage.getItem(`zenuml.flagsOfDay:${FORGE_CONTEXT.cloudId}`)).toContain('"diagram-comments-enabled":true')
  })

  it('the flag read and the session-replay initialize in one iframe share one initialize', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    const client = fakeClient({ 'diagram-comments-enabled': true, [FULL_FLAG]: true })
    const createClient = vi.fn(async () => client)
    const deps = { createClient, getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1 }
    const [answer, config] = await Promise.all([readWithSessionReplayFlags('diagram-comments-enabled', deps), getSessionReplayConfig(deps)])
    expect(answer).toBe(true)
    expect(config).toEqual({ percent: 100, source: 'targeted' })
    expect(createClient).toHaveBeenCalledTimes(1)
    expect(client.initialize).toHaveBeenCalledTimes(1)
  })

  it('a failed read turns nothing on and saves nothing; the next iframe reads again', async () => {
    const storage = memoryStorage()
    resetSessionReplayFlagsForTests()
    const broken = fakeClient({})
    broken.initialize.mockRejectedValue(new Error('bridge down'))
    // Off for now (never true); it waits for another iframe's answer, no retry.
    expect(await within(readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => broken, getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    }))).not.toBe(true)
    expect(storage.getItem(`zenuml.flagsOfDay:${FORGE_CONTEXT.cloudId}`)).toBeNull()
    resetSessionReplayFlagsForTests()
    await expect(within(readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => fakeClient({ 'diagram-comments-enabled': true }), getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    }))).resolves.toBe(true)
  })
})

// Round 7 (PR #1575, head 7a6d62a94): the live failure does not reject. With
// the flag request aborted, or answered with an empty 200 body, @forge/bridge
// initialize resolves with an empty configuration and checkFlag returns the
// default it is given. That was saved as diagram-comments-enabled:false, so
// comments stayed off for the rest of the UTC day after the network recovered.
describe('an empty flag configuration (aborted request, empty 200 body) is not an answer', () => {
  function memoryStorage() {
    const data = new Map<string, string>()
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => { data.set(k, v) } }
  }
  const DAY1 = Date.parse('2026-12-10T08:00:00Z')
  const KEY = `zenuml.flagsOfDay:${FORGE_CONTEXT.cloudId}`
  const within = <T>(p: Promise<T>, ms = 100) =>
    Promise.race([p, new Promise<'still waiting'>(r => setTimeout(() => r('still waiting'), ms))])
  /** The live failure shape: initialize resolves, the configuration holds no flags. */
  const emptyConfiguration = () => fakeClient({})

  it('saves nothing and does not turn comments on', async () => {
    const storage = memoryStorage()
    const answer = readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => emptyConfiguration(), getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })
    expect(await within(answer)).not.toBe(true)
    expect(storage.getItem(KEY)).toBeNull()
  })

  it('the next load after the network recovers reads again and turns comments on', async () => {
    const storage = memoryStorage()
    void readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => emptyConfiguration(), getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })
    await new Promise(r => setTimeout(r, 0))
    resetSessionReplayFlagsForTests() // reload
    await expect(within(readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => fakeClient({ 'diagram-comments-enabled': true }), getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    }))).resolves.toBe(true)
    expect(storage.getItem(KEY)).toContain('"diagram-comments-enabled":true')
  })

  it('a flag that really is off is saved as off', async () => {
    const storage = memoryStorage()
    await expect(within(readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => fakeClient({ 'diagram-comments-enabled': false }), getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    }))).resolves.toBe(false)
    expect(storage.getItem(KEY)).toContain('"diagram-comments-enabled":false')
  })

  // Mixed page (round 7 run 2): every macro iframe on a page reads on its own.
  // One whose read failed takes the answer another iframe saves, so all end
  // with the same answer after one successful read. No retry.
  it('an iframe whose read failed takes the answer another iframe saves for today', async () => {
    const storage = memoryStorage()
    const answer = readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => emptyConfiguration(), getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })
    expect(await within(answer)).toBe('still waiting')
    const record = JSON.stringify({ d: '2026-12-10', f: { 'diagram-comments-enabled': true } })
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: record }))
    await expect(within(answer)).resolves.toBe(true)
  })

  it('ignores another site\'s or another day\'s saved answer', async () => {
    const storage = memoryStorage()
    const answer = readWithSessionReplayFlags('diagram-comments-enabled', {
      createClient: async () => emptyConfiguration(), getForgeContext: async () => FORGE_CONTEXT, storage, clock: () => DAY1,
    })
    await new Promise(r => setTimeout(r, 0))
    window.dispatchEvent(new StorageEvent('storage', { key: 'zenuml.flagsOfDay:other-site', newValue: JSON.stringify({ d: '2026-12-10', f: { 'diagram-comments-enabled': true } }) }))
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: JSON.stringify({ d: '2026-12-09', f: { 'diagram-comments-enabled': true } }) }))
    expect(await within(answer)).toBe('still waiting')
  })
})
