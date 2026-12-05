import { beforeEach, describe, expect, it, vi } from 'vitest'

const forgeState = vi.hoisted(() => ({
  isForge: true,
  context: {
    cloudId: 'cloud-1',
    accountId: 'account-1',
    environmentType: 'STAGING',
  },
}))

const featureFlagsState = vi.hoisted(() => ({
  instances: [] as any[],
  nextValue: true,
  initializeError: undefined as Error | undefined,
  checkError: undefined as Error | undefined,
}))

vi.mock('@/model/globals/forgeGlobal', () => ({
  default: forgeState,
  getContext: vi.fn(async () => forgeState.context),
}))

vi.mock('@forge/bridge', () => ({
  FeatureFlags: vi.fn().mockImplementation(() => {
    const instance = {
      initialize: vi.fn(async () => {
        if (featureFlagsState.initializeError) throw featureFlagsState.initializeError
      }),
      checkFlag: vi.fn(() => {
        if (featureFlagsState.checkError) throw featureFlagsState.checkError
        return featureFlagsState.nextValue
      }),
      shutdown: vi.fn(),
    }
    featureFlagsState.instances.push(instance)
    return instance
  }),
}))

import {
  isAiChatEnabled,
  isAiChatRepairEnabled,
  isAiRepairEnabled,
  isArchitectureTokensEnabled,
  isInsertHintEnabled,
  isNoLicenseNoticeEnabled,
  isLocalFirstSyncEnabled,
  resetLocalFirstSyncFlagForTests,
  resetFeatureFlagsForTests,
} from './aiTitleFeatureFlag'

describe('isAiRepairEnabled', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    forgeState.isForge = true
    forgeState.context = {
      cloudId: 'cloud-1',
      accountId: 'account-1',
      environmentType: 'STAGING',
    }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    localStorage.clear()
  })

  it('checks the Forge ai-repair-enabled flag using site, account, and environment context', async () => {
    await expect(isAiRepairEnabled()).resolves.toBe(true)

    const instance = featureFlagsState.instances[0]
    expect(instance.checkFlag).toHaveBeenCalledWith('ai-repair-enabled', false)
  })

  it('reuses the initialized Forge client between checks', async () => {
    await isAiRepairEnabled()
    await isAiRepairEnabled()

    expect(featureFlagsState.instances).toHaveLength(1)
    expect(featureFlagsState.instances[0].initialize).toHaveBeenCalledTimes(1)
    expect(featureFlagsState.instances[0].checkFlag).toHaveBeenCalledTimes(2)
  })

  it('defaults to enabled in standalone local dev unless localStorage disables it', async () => {
    forgeState.isForge = false
    await expect(isAiRepairEnabled()).resolves.toBe(true)

    localStorage.setItem('mockAiRepairEnabled', 'false')
    await expect(isAiRepairEnabled()).resolves.toBe(false)
    expect(featureFlagsState.instances).toHaveLength(0)
  })
})

describe('isAiChatEnabled', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    forgeState.isForge = true
    forgeState.context = {
      cloudId: 'cloud-1',
      accountId: 'account-1',
      environmentType: 'STAGING',
    }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    localStorage.clear()
  })

  it('checks the independent Forge ai-chat-enabled flag with a false default', async () => {
    await expect(isAiChatEnabled()).resolves.toBe(true)

    const instance = featureFlagsState.instances[0]
    expect(instance.checkFlag).toHaveBeenCalledWith('ai-chat-enabled', false)
  })

  it('reuses the feature flag client across AI feature checks', async () => {
    await isAiRepairEnabled()
    await isAiChatEnabled()

    expect(featureFlagsState.instances).toHaveLength(1)
    expect(featureFlagsState.instances[0].initialize).toHaveBeenCalledTimes(1)
    expect(featureFlagsState.instances[0].checkFlag).toHaveBeenCalledTimes(2)
  })

  it('defaults to enabled in standalone local dev unless localStorage disables it', async () => {
    forgeState.isForge = false
    await expect(isAiChatEnabled()).resolves.toBe(true)

    localStorage.setItem('mockAiChatEnabled', 'false')
    await expect(isAiChatEnabled()).resolves.toBe(false)
    expect(featureFlagsState.instances).toHaveLength(0)
  })

  it('returns disabled when Forge flag initialization fails and allows a later retry', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    featureFlagsState.initializeError = new Error('temporary bridge failure')
    await expect(isAiChatEnabled()).resolves.toBe(false)

    featureFlagsState.initializeError = undefined
    await expect(isAiChatEnabled()).resolves.toBe(true)
    expect(featureFlagsState.instances).toHaveLength(2)
    expect(consoleError).toHaveBeenCalledOnce()
    consoleError.mockRestore()
  })

  it('returns disabled when the Forge flag check fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    featureFlagsState.checkError = new Error('flag service unavailable')

    await expect(isAiChatEnabled()).resolves.toBe(false)

    expect(consoleError).toHaveBeenCalledWith(
      'Failed to load AI Chat feature flag:',
      featureFlagsState.checkError,
    )
    consoleError.mockRestore()
  })
})

describe('isAiChatRepairEnabled', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    forgeState.isForge = true
    forgeState.context = {
      cloudId: 'cloud-1',
      accountId: 'account-1',
      environmentType: 'STAGING',
    }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    localStorage.clear()
  })

  it('checks the Forge ai-chat-repair-enabled flag with a false default', async () => {
    await expect(isAiChatRepairEnabled()).resolves.toBe(true)

    const instance = featureFlagsState.instances[0]
    expect(instance.checkFlag).toHaveBeenCalledWith('ai-chat-repair-enabled', false)
  })

  it('is opt-in in standalone local dev', async () => {
    forgeState.isForge = false
    await expect(isAiChatRepairEnabled()).resolves.toBe(false)

    localStorage.setItem('mockAiChatRepairEnabled', 'true')
    await expect(isAiChatRepairEnabled()).resolves.toBe(true)
    expect(featureFlagsState.instances).toHaveLength(0)
  })

  it('returns disabled when the Forge flag lookup fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    featureFlagsState.checkError = new Error('flag service unavailable')

    await expect(isAiChatRepairEnabled()).resolves.toBe(false)

    expect(consoleError).toHaveBeenCalledWith(
      'Failed to load AI Chat repair feature flag:',
      featureFlagsState.checkError,
    )
    consoleError.mockRestore()
  })
})

describe('isArchitectureTokensEnabled', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    forgeState.isForge = true
    forgeState.context = {
      cloudId: 'cloud-1',
      accountId: 'account-1',
      environmentType: 'STAGING',
    }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
  })

  it('checks the Forge architecture-tokens-enabled flag with a false default', async () => {
    await expect(isArchitectureTokensEnabled()).resolves.toBe(true)

    const instance = featureFlagsState.instances[0]
    expect(instance.checkFlag).toHaveBeenCalledWith('architecture-tokens-enabled', false)
  })
})

describe('isNoLicenseNoticeEnabled', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    forgeState.isForge = true
    forgeState.context = { cloudId: 'cloud-1', accountId: 'account-1', environmentType: 'STAGING' }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    localStorage.clear()
  })

  it('checks the Forge no-license-notice-enabled flag with a false default', async () => {
    await expect(isNoLicenseNoticeEnabled()).resolves.toBe(true)
    expect(featureFlagsState.instances[0].checkFlag).toHaveBeenCalledWith('no-license-notice-enabled', false)
  })

  it('is off when the flag lookup fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    featureFlagsState.checkError = new Error('flag service unavailable')
    await expect(isNoLicenseNoticeEnabled()).resolves.toBe(false)
    consoleError.mockRestore()
  })

  it('is off in standalone dev unless localStorage opts in', async () => {
    forgeState.isForge = false
    await expect(isNoLicenseNoticeEnabled()).resolves.toBe(false)
    localStorage.setItem('mockNoLicenseNoticeEnabled', 'true')
    await expect(isNoLicenseNoticeEnabled()).resolves.toBe(true)
    expect(featureFlagsState.instances).toHaveLength(0)
  })
})

describe('isInsertHintEnabled', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    forgeState.isForge = true
    forgeState.context = {
      cloudId: 'cloud-1',
      accountId: 'account-1',
      environmentType: 'PRODUCTION',
    }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    localStorage.clear()
  })

  it('checks the Forge insert-hint-enabled flag with a false default', async () => {
    await expect(isInsertHintEnabled()).resolves.toBe(true)
    expect(featureFlagsState.instances[0].checkFlag).toHaveBeenCalledWith('insert-hint-enabled', false)
  })

  it('is off when the flag is off', async () => {
    featureFlagsState.nextValue = false
    await expect(isInsertHintEnabled()).resolves.toBe(false)
  })

  it('fails closed when the flag client cannot initialize', async () => {
    featureFlagsState.initializeError = new Error('config download failed')
    await expect(isInsertHintEnabled()).resolves.toBe(false)
  })

  it('fails closed when the flag check throws', async () => {
    featureFlagsState.checkError = new Error('boom')
    await expect(isInsertHintEnabled()).resolves.toBe(false)
  })

  it('outside Forge is off unless the local override opts in', async () => {
    forgeState.isForge = false
    await expect(isInsertHintEnabled()).resolves.toBe(false)
    localStorage.setItem('mockInsertHintEnabled', 'true')
    await expect(isInsertHintEnabled()).resolves.toBe(true)
  })
})

// Review B2: release 3 of ADR-0013 (commit after a failed write, flagged
// macros, new background syncs) is behind 'local-first-sync-enabled'. Missing
// or failing flag = OFF (release 2). A localStorage override exists for PR
// environments and is ignored in production.
describe('isLocalFirstSyncEnabled', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    resetLocalFirstSyncFlagForTests()
    forgeState.isForge = true
    forgeState.context = { cloudId: 'cloud-1', accountId: 'account-1', environmentType: 'PRODUCTION' }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = false
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    localStorage.clear()
  })

  it('reads local-first-sync-enabled with a false default', async () => {
    await expect(isLocalFirstSyncEnabled()).resolves.toBe(false)
    expect(featureFlagsState.instances[0].checkFlag).toHaveBeenCalledWith('local-first-sync-enabled', false)
    featureFlagsState.nextValue = true
    resetFeatureFlagsForTests()
    resetLocalFirstSyncFlagForTests()
    await expect(isLocalFirstSyncEnabled()).resolves.toBe(true)
  })

  it('fails closed', async () => {
    featureFlagsState.checkError = new Error('boom')
    await expect(isLocalFirstSyncEnabled()).resolves.toBe(false)
  })

  it('ignores the local override in production', async () => {
    localStorage.setItem('zenuml.localFirstSync', 'on')
    await expect(isLocalFirstSyncEnabled()).resolves.toBe(false)
  })

  it('honours the local override outside production (PR environments)', async () => {
    forgeState.context = { cloudId: 'cloud-1', accountId: 'account-1', environmentType: 'DEVELOPMENT' }
    localStorage.setItem('zenuml.localFirstSync', 'on')
    await expect(isLocalFirstSyncEnabled()).resolves.toBe(true)
    localStorage.setItem('zenuml.localFirstSync', 'off')
    featureFlagsState.nextValue = true
    resetLocalFirstSyncFlagForTests()
    await expect(isLocalFirstSyncEnabled()).resolves.toBe(false)
  })

  it('reads OFF when the flag client does not answer in time (Publish never waits on it)', async () => {
    vi.useFakeTimers();
    try {
      featureFlagsState.initializeError = undefined;
      const { FeatureFlags } = await import('@forge/bridge');
      vi.mocked(FeatureFlags).mockImplementationOnce(() => ({ initialize: () => new Promise(() => {}), checkFlag: vi.fn(() => true), shutdown: vi.fn() }) as any);
      const p = isLocalFirstSyncEnabled();
      await vi.advanceTimersByTimeAsync(2000);
      await expect(p).resolves.toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores the override when the environment is unknown', async () => {
    forgeState.context = { cloudId: 'cloud-1', accountId: 'account-1' } as any;
    localStorage.setItem('zenuml.localFirstSync', 'on');
    await expect(isLocalFirstSyncEnabled()).resolves.toBe(false);
  });
});
