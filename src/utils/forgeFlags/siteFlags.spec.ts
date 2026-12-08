import { describe, expect, it, vi } from 'vitest'
import { readSiteFlags, type FlagClient } from './siteFlags'

function fakeClient(flags: Record<string, boolean> = {}, { initError }: { initError?: Error } = {}) {
  const client = {
    initialize: vi.fn(async () => {
      if (initError) throw initError
    }),
    checkFlag: vi.fn((name: string, fallback = false) => flags[name] ?? fallback),
    shutdown: vi.fn(),
  } satisfies FlagClient
  return client
}

const context = { cloudId: 'cloud-1', accountId: 'account-1', environmentType: 'STAGING' }

describe('readSiteFlags', () => {
  it('initialises with the site attribute, the account identifier and the mapped environment', async () => {
    const client = fakeClient({ 'flag-a': true })

    const value = await readSiteFlags(context, (c) => c.checkFlag('flag-a', false), false, {
      createClient: async () => client,
    })

    expect(value).toBe(true)
    expect(client.initialize).toHaveBeenCalledWith(
      {
        attributes: { installContext: 'ari:cloud:confluence::site/cloud-1' },
        identifiers: { accountId: 'account-1' },
      },
      { environment: 'staging' },
    )
    expect(client.shutdown).toHaveBeenCalledTimes(1)
  })

  it('maps an unknown environment to production', async () => {
    const client = fakeClient()
    await readSiteFlags({ cloudId: 'c' }, () => true, false, { createClient: async () => client })
    expect(client.initialize).toHaveBeenCalledWith(expect.anything(), { environment: 'production' })
  })

  it.each([undefined, {}, { cloudId: '' }])('returns the fallback without a client when there is no cloudId: %j', async (ctx) => {
    const createClient = vi.fn()
    expect(await readSiteFlags(ctx, () => 'on', 'off', { createClient })).toBe('off')
    expect(createClient).not.toHaveBeenCalled()
  })

  it('returns the fallback, reports the error and still shuts the client down when initialise fails', async () => {
    const error = new Error('init failed')
    const client = fakeClient({}, { initError: error })
    const onError = vi.fn()

    expect(await readSiteFlags(context, () => 'on', 'off', { createClient: async () => client, onError })).toBe('off')
    expect(onError).toHaveBeenCalledWith(error)
    expect(client.shutdown).toHaveBeenCalledTimes(1)
  })

  it('returns the fallback when creating the client fails', async () => {
    const onError = vi.fn()
    const createClient = async (): Promise<FlagClient> => {
      throw new Error('no bridge')
    }
    expect(await readSiteFlags(context, () => 'on', 'off', { createClient, onError })).toBe('off')
    expect(onError).toHaveBeenCalledTimes(1)
  })

  it('ignores an error from shutdown', async () => {
    const client = fakeClient({ x: true })
    client.shutdown.mockImplementation(() => {
      throw new Error('shutdown failed')
    })
    expect(await readSiteFlags(context, (c) => c.checkFlag('x', false), false, { createClient: async () => client })).toBe(true)
  })
})
