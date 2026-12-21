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

const domainFlagsState = vi.hoisted(() => ({
  value: {} as Record<string, unknown>,
  error: undefined as Error | undefined,
  calls: [] as string[][],
}))

vi.mock('@/apis/featureFlags', () => ({
  default: vi.fn(async (features: string[]) => {
    domainFlagsState.calls.push(features)
    if (domainFlagsState.error) throw domainFlagsState.error
    return domainFlagsState.value
  }),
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
  isAiRepairEnabled,
  resolveInsertHintRollout,
  isNoLicenseNoticeEnabled,
  isLocalFirstSyncEnabled,
  resetLocalFirstSyncFlagForTests,
  resetFeatureFlagsForTests,
  isDiagramCommentsEnabled,
  resolveAppPageWorkspaceSwitch,
  APP_PAGE_WORKSPACE_FLAG_TIMEOUT_MS,
} from './aiTitleFeatureFlag'
import { getSessionReplayConfig, resetSessionReplayFlagsForTests } from '@/utils/analytics/sessionReplayFlags'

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

describe('ai-chat-repair-enabled (retired)', () => {
  it('has no reader: the flag is no longer read by the app', async () => {
    const mod = await import('./aiTitleFeatureFlag')
    expect('isAiChatRepairEnabled' in mod).toBe(false)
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

describe('resolveInsertHintRollout', () => {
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
    domainFlagsState.value = {}
    domainFlagsState.error = undefined
    domainFlagsState.calls = []
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    localStorage.clear()
  })

  it('a site on the flag rules is site_rule, without asking the backend', async () => {
    await expect(resolveInsertHintRollout()).resolves.toBe('site_rule')
    expect(featureFlagsState.instances[0].checkFlag).toHaveBeenCalledWith('insert-hint-enabled', false)
    expect(domainFlagsState.calls).toEqual([])
  })

  it('a new install enabled for this product asks the flag again with insertHintAuto = new-install', async () => {
    // Both clients answer false: the attribute rule is paused, so the hint stays off.
    featureFlagsState.nextValue = false
    domainFlagsState.value = { INSERT_HINT_AUTO: ['lite'] }
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
    expect(domainFlagsState.calls).toEqual([['INSERT_HINT_AUTO']])
    expect(featureFlagsState.instances).toHaveLength(2)
    const auto = featureFlagsState.instances[1]
    expect(auto.initialize.mock.calls[0][0].attributes).toMatchObject({
      installContext: 'ari:cloud:confluence::site/cloud-1',
      accountId: 'account-1',
      insertHintAuto: 'new-install',
    })
    expect(auto.initialize.mock.calls[0][1]).toEqual({ environment: 'production' })
    expect(auto.checkFlag).toHaveBeenCalledWith('insert-hint-enabled', false)
  })

  it('is new_install when the attribute rule passes', async () => {
    domainFlagsState.value = { INSERT_HINT_AUTO: ['lite'] }
    const { FeatureFlags } = await import('@forge/bridge')
    vi.mocked(FeatureFlags).mockImplementationOnce(() => {
      const instance = { initialize: vi.fn(async () => {}), checkFlag: vi.fn(() => false), shutdown: vi.fn() }
      featureFlagsState.instances.push(instance)
      return instance as any
    })
    await expect(resolveInsertHintRollout()).resolves.toBe('new_install')
  })

  it('Full never asks the backend', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'full')
    featureFlagsState.nextValue = false
    domainFlagsState.value = { INSERT_HINT_AUTO: ['lite'] }
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
    expect(domainFlagsState.calls).toEqual([])
  })

  it('reuses the backend answer for this site for 12 hours', async () => {
    featureFlagsState.nextValue = false
    domainFlagsState.value = {}
    await resolveInsertHintRollout()
    resetFeatureFlagsForTests()
    await resolveInsertHintRollout()
    expect(domainFlagsState.calls).toHaveLength(1)
    const cached = JSON.parse(localStorage.getItem('insert_hint_auto-cloud-1')!)
    localStorage.setItem('insert_hint_auto-cloud-1', JSON.stringify({ ...cached, checkedAt: Date.now() - 13 * 60 * 60 * 1000 }))
    resetFeatureFlagsForTests()
    await resolveInsertHintRollout()
    expect(domainFlagsState.calls).toHaveLength(2)
  })

  it('does not cache a failed backend lookup', async () => {
    featureFlagsState.nextValue = false
    domainFlagsState.error = new Error('network')
    await resolveInsertHintRollout()
    expect(localStorage.getItem('insert_hint_auto-cloud-1')).toBeNull()
  })

  it('a site enabled for another product only stays off', async () => {
    featureFlagsState.nextValue = false
    domainFlagsState.value = { INSERT_HINT_AUTO: ['diagramly'] }
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
    expect(featureFlagsState.instances).toHaveLength(1)
  })

  it('a site without a record stays off', async () => {
    featureFlagsState.nextValue = false
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
    expect(featureFlagsState.instances).toHaveLength(1)
  })

  it('fails closed when the backend lookup throws', async () => {
    featureFlagsState.nextValue = false
    domainFlagsState.error = new Error('network')
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
  })

  it('fails closed when the flag client cannot initialize', async () => {
    featureFlagsState.initializeError = new Error('config download failed')
    domainFlagsState.value = { INSERT_HINT_AUTO: ['lite'] }
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
  })

  it('fails closed when the flag check throws', async () => {
    featureFlagsState.checkError = new Error('boom')
    domainFlagsState.value = { INSERT_HINT_AUTO: ['lite'] }
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
  })

  it('outside Forge is off unless the local override opts in', async () => {
    forgeState.isForge = false
    await expect(resolveInsertHintRollout()).resolves.toBeNull()
    localStorage.setItem('mockInsertHintEnabled', 'true')
    await expect(resolveInsertHintRollout()).resolves.toBe('site_rule')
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

describe('resolveAppPageWorkspaceSwitch', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    forgeState.isForge = true
    forgeState.context = { cloudId: 'cloud-1', accountId: 'account-1', environmentType: 'PRODUCTION' }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    localStorage.clear()
  })

  it('reads the Forge app-page-workspace-enabled flag with a false default', async () => {
    await expect(resolveAppPageWorkspaceSwitch()).resolves.toBe('on')
    expect(featureFlagsState.instances[0].checkFlag).toHaveBeenCalledWith('app-page-workspace-enabled', false)
    resetFeatureFlagsForTests()
    featureFlagsState.nextValue = false
    await expect(resolveAppPageWorkspaceSwitch()).resolves.toBe('off')
  })

  it('is off when the lookup fails', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    featureFlagsState.checkError = new Error('flag service unavailable')
    await expect(resolveAppPageWorkspaceSwitch()).resolves.toBe('off')
    consoleError.mockRestore()
  })

  it('is off when the flag does not answer in time', async () => {
    vi.useFakeTimers()
    const { FeatureFlags } = await import('@forge/bridge')
    vi.mocked(FeatureFlags).mockImplementationOnce(() => ({ initialize: () => new Promise(() => {}), checkFlag: vi.fn(), shutdown: vi.fn() }) as any)
    const answer = resolveAppPageWorkspaceSwitch()
    await vi.advanceTimersByTimeAsync(APP_PAGE_WORKSPACE_FLAG_TIMEOUT_MS)
    await expect(answer).resolves.toBe('off')
    vi.useRealTimers()
  })

  it('reports the localStorage override on staging only', async () => {
    featureFlagsState.nextValue = false
    localStorage.setItem('zenuml.appPageWorkspace', 'on')
    await expect(resolveAppPageWorkspaceSwitch()).resolves.toBe('off')
    forgeState.context = { ...forgeState.context, environmentType: 'STAGING' }
    await expect(resolveAppPageWorkspaceSwitch()).resolves.toBe('override_on')
    localStorage.setItem('zenuml.appPageWorkspace', 'off')
    await expect(resolveAppPageWorkspaceSwitch()).resolves.toBe('override_off')
  })
})

describe('isDiagramCommentsEnabled (no request of its own)', () => {
  beforeEach(() => {
    resetFeatureFlagsForTests()
    resetSessionReplayFlagsForTests()
    forgeState.isForge = true
    forgeState.context = { cloudId: 'cloud-1', accountId: 'account-1', environmentType: 'STAGING' }
    featureFlagsState.instances = []
    featureFlagsState.nextValue = true
    featureFlagsState.initializeError = undefined
    featureFlagsState.checkError = undefined
    vi.unstubAllEnvs()
  })

  // Defect F (PR #1575): the read no longer waits for the session-replay
  // initialize, which a repeat view (sampled analytics) may never run. It
  // starts the iframe's one flag read itself; session replay reuses it.
  it('Lite and Diagramly: one flag client shared with session replay, without waiting for analytics', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'lite')
    await expect(isDiagramCommentsEnabled()).resolves.toBe(true)
    expect(featureFlagsState.instances).toHaveLength(1)
    await getSessionReplayConfig()
    expect(featureFlagsState.instances).toHaveLength(1)
    expect(featureFlagsState.instances[0].initialize).toHaveBeenCalledTimes(1)
  })

  it('Full: reads it from the client the license notice already initialized', async () => {
    vi.stubEnv('PRODUCT_TYPE', 'full')
    await isNoLicenseNoticeEnabled()
    await expect(isDiagramCommentsEnabled()).resolves.toBe(true)
    expect(featureFlagsState.instances).toHaveLength(1)
    expect(featureFlagsState.instances[0].initialize).toHaveBeenCalledTimes(1)
  })
})
